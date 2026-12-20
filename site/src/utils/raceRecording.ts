import type { Session, Telemetry } from '@irdashies/types';

// Road Atlanta, car #15. The 60 Hz samples start at race session times
// 1694.25 and 1862.25. Constant fields have a single row for the entire cut.
const TICKS_PER_SECOND = 60;
export const INCIDENT_START = 30;
export const RACE_DURATION = 43;
type Row = number[] | boolean[];
interface Clip {
  session: Session;
  fields: Record<string, Row[]>;
}
export type Recording = [Clip, Clip];

interface PackedClip {
  session: Session;
  fields: Record<string, (Row | null)[] | string>;
}

function unpackClip({ session, fields }: PackedClip, seconds: number): Clip {
  const count = seconds * TICKS_PER_SECOND;
  const decoded: Clip['fields'] = {};
  for (const [name, rows] of Object.entries(fields)) {
    // The two dense car arrays (lap fraction and estimated time) contain
    // the original SDK float32 bytes, in frame order, encoded as base64.
    if (typeof rows === 'string') {
      const bytes = Uint8Array.from(atob(rows), (c) => c.charCodeAt(0));
      const values = new Float32Array(bytes.buffer);
      const width = values.length / count;
      if (!Number.isInteger(width) || width === 0)
        throw new Error('Invalid car array');
      decoded[name] = Array.from({ length: count }, (_, i) =>
        Array.from(values.subarray(i * width, (i + 1) * width))
      );
      continue;
    }
    if (!rows[0] || (rows.length !== 1 && rows.length !== count)) {
      throw new Error('Invalid telemetry column');
    }
    // A null entry repeats the previous immutable row.
    let previous = rows[0];
    decoded[name] = rows.map((row) => {
      if (row) previous = row;
      return previous;
    });
  }
  if (!session.DriverInfo || decoded.SessionTime?.length !== count)
    throw new Error('Invalid recording');
  // The recording contains the qualifying session's results but omits the
  // separate qualifying results block that the standings widget reads.
  const qualifyingResults = session.SessionInfo.Sessions.find(
    ({ SessionType }) => SessionType === 'Lone Qualify'
  )?.ResultsPositions;
  if (
    !session.QualifyResultsInfo?.Results?.length &&
    qualifyingResults?.length
  ) {
    return {
      session: {
        ...session,
        QualifyResultsInfo: { Results: qualifyingResults },
      },
      fields: decoded,
    };
  }
  return { session, fields: decoded };
}

export async function loadRecording(signal: AbortSignal): Promise<Recording> {
  const response = await fetch('/road-atlanta.json.gz', { signal });
  if (!response.ok) throw new Error('Telemetry unavailable');
  // Some static hosts serve .gz with Content-Encoding already applied.
  const bytes = new Uint8Array(await response.arrayBuffer());
  const body = new Blob([bytes]).stream();
  const json =
    bytes[0] === 0x1f
      ? body.pipeThrough(new DecompressionStream('gzip'))
      : body;
  const [traffic, incident]: PackedClip[] = await new Response(json).json();
  return [
    unpackClip(traffic, INCIDENT_START),
    unpackClip(incident, RACE_DURATION - INCIDENT_START),
  ];
}

export function createRaceSource(clip: Clip) {
  const listeners = new Set<(frame: Telemetry) => void>();
  const fields = Object.entries(clip.fields).map(([name, rows]) => ({
    name,
    rows,
    field: { value: rows[0] },
  }));
  // Processors consume a frame synchronously. Reuse the envelope and point
  // each field at an immutable row, keeping the original sample precision.
  const frame = Object.fromEntries(
    fields.map(({ name, field }) => [name, field])
  ) as unknown as Telemetry;
  let last = -1;
  return {
    onSessionData(callback: (session: Session) => void) {
      callback(clip.session);
      return undefined;
    },
    onRunningState(callback: (running: boolean) => void) {
      callback(true);
      return undefined;
    },
    onTelemetry(callback: (frame: Telemetry) => void) {
      listeners.add(callback);
      return () => listeners.delete(callback);
    },
    stop() {
      listeners.clear();
      last = -1;
    },
    advance(seconds: number) {
      if (!listeners.size) return;
      const target = Math.min(
        Math.floor(seconds * TICKS_PER_SECOND),
        clip.fields.SessionTime.length - 1
      );
      // Bound catch-up work after a late animation frame. Warm up speed
      // estimates on a fresh start without playing the whole clip on seek.
      last = Math.max(last, target - 12);
      while (last < target) {
        last++;
        for (const { field, rows } of fields)
          field.value = rows[last] ?? rows[0];
        for (const listener of listeners) listener(frame);
      }
    },
  };
}
