import type { RecordedFuel } from './recordedFuel';
import {
  LAP_TRACE_SCHEMA_VERSION,
  type LapTraceRecord,
  type FuelLapData,
  type Session,
  type Telemetry,
} from '@irdashies/types';
import { channelRegistry } from '../../../src/types/channels/channel';
import type { InputTraceInput } from '@irdashies/frontend/components/Input/InputTrace/inputTraceDrawing';

// Road Atlanta, car #15. Constant fields have a single row for the entire cut.
const TICKS_PER_SECOND = 60;
const CONTROL_RATE = channelRegistry['driver-controls.snapshot'].defaultRateHz;
// Order matches the video. Durations come from each cut's 60 Hz telemetry.
export const RACE_SCENES = [
  { start: 0, id: 'traffic', widgets: [] },
  { start: 30, id: 'slowCar', widgets: [] },
  { start: 43, id: 'pitStop', widgets: ['fuel', 'pitlanehelper'] },
  { start: 93, id: 'offTrack', widgets: ['tachometer'] },
  { start: 108, id: 'incident', widgets: ['flag'] },
  { start: 123, id: 'finish', widgets: ['flag', 'fuel'] },
] as const;
export type RaceScene = (typeof RACE_SCENES)[number];
type InputRow = [number, number, number, number, number];
type Row = number[] | boolean[];
interface Clip {
  scene: RaceScene;
  end: number;
  start: number;
  session: Session;
  fields: Record<string, Row[]>;
  inputLeadIn: InputRow[];
  fuelLaps: FuelLapData[];
  lapStart: RecordedFuel['lapStart'];
}
export type Recording = Clip & { reference: LapTraceRecord };

export function decodeBytes(encoded: string) {
  const bytes = Uint8Array as typeof Uint8Array & {
    fromBase64?: (value: string) => Uint8Array<ArrayBuffer>;
  };
  if (bytes.fromBase64) return bytes.fromBase64(encoded);
  const binary = atob(encoded);
  const result = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) result[i] = binary.charCodeAt(i);
  return result;
}

interface PackedClip extends Omit<Clip, 'start' | 'end' | 'scene' | 'fields'> {
  fields: Record<string, (Row | null)[] | string>;
}

function unpackClip(
  { fields, ...clip }: PackedClip,
  start: number,
  scene: RaceScene
): Clip {
  const { session } = clip;
  const count = fields.SessionTime?.length;
  if (!session.DriverInfo || !count || typeof fields.SessionTime === 'string')
    throw new Error('Invalid recording');
  const end = start + count / TICKS_PER_SECOND;
  const decoded: Clip['fields'] = {};
  for (const [name, rows] of Object.entries(fields)) {
    // The two dense car arrays (lap fraction and estimated time) contain
    // the original SDK float32 bytes, in frame order, encoded as base64.
    if (typeof rows === 'string') {
      const bytes = decodeBytes(rows);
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
      ...clip,
      start,
      end,
      scene,
      session: {
        ...session,
        QualifyResultsInfo: { Results: qualifyingResults },
      },
      fields: decoded,
    };
  }
  return { ...clip, start, end, scene, fields: decoded };
}

// Channel-major float32 samples from two complete laps on the same tape.
function decodeLap(encoded: string): LapTraceRecord['samples'] {
  const data = new Float32Array(decodeBytes(encoded).buffer);
  const length = data.length / 7;
  if (!Number.isInteger(length) || !length)
    throw new Error('Invalid reference lap');
  const channel = (i: number) => data.subarray(i * length, (i + 1) * length);
  return {
    length,
    distanceM: channel(0),
    timeSec: channel(1),
    throttle: channel(2),
    brake: channel(3),
    speed: channel(4),
    gear: channel(5),
    absActive: channel(6),
  };
}

async function loadAsset<T>(name: string, signal: AbortSignal): Promise<T> {
  const response = await fetch('/road-atlanta/' + name + '.json.gz', {
    signal,
  });
  if (!response.ok) throw new Error('Telemetry unavailable');
  // Some static hosts serve .gz with Content-Encoding already applied.
  const bytes = new Uint8Array(await response.arrayBuffer());
  const body = new Blob([bytes]).stream();
  const json =
    bytes[0] === 0x1f
      ? body.pipeThrough(new DecompressionStream('gzip'))
      : body;
  return new Response(json).json();
}

export function sceneIndexAt(time: number) {
  return Math.max(
    0,
    RACE_SCENES.findLastIndex((scene) => scene.start <= time)
  );
}

async function loadClip(
  index: number,
  signal: AbortSignal,
  best: Promise<LapTraceRecord['samples']>
): Promise<Recording> {
  const scene = RACE_SCENES[index];
  const [packed, samples] = await Promise.all([
    loadAsset<PackedClip>('clip-' + index, signal),
    best,
  ]);
  signal.throwIfAborted();
  const clip = unpackClip(packed, scene.start, scene);
  if (clip.end !== (RACE_SCENES[index + 1]?.start ?? 137))
    throw new Error('Invalid clip duration');
  const { DriverInfo, WeekendInfo } = clip.session;
  const car = DriverInfo.Drivers.find(
    (d) => d.CarIdx === DriverInfo.DriverCarIdx
  );
  if (!car) throw new Error('Missing player car');
  // The early clip precedes the faster personal best set on lap 12.
  const lapTimeSec = Number(clip.fields.LapBestLapTime[0][0]);
  if (Math.abs(samples.timeSec[samples.length - 1] - lapTimeSec) >= 0.05)
    throw new Error('Missing reference lap');
  const reference: LapTraceRecord = {
    schemaVersion: LAP_TRACE_SCHEMA_VERSION,
    // eslint-disable-next-line architecture/translated-ui-text -- the widget words it by the kind of lap
    source: { kind: 'best', label: 'Personal Best', importedAt: 0 },
    trackId: WeekendInfo.TrackID,
    trackConfigName: WeekendInfo.TrackConfigName ?? '',
    carPath: car.CarPath,
    trackLengthM: parseFloat(WeekendInfo.TrackLength) * 1000,
    lapTimeSec,
    samples,
    recordedAt: 0,
  };
  return { ...clip, reference };
}

// Keep the two small personal bests shared, but retain at most the current
// scene and its immediate successor. Abort obsolete requests on rapid seeks.
export function createRecordingCache() {
  const lifetime = new AbortController();
  const laps = new Map<number, Promise<LapTraceRecord['samples']>>();
  const clips = new Map<
    number,
    {
      controller: AbortController;
      result: Promise<Recording>;
      ready?: Recording;
    }
  >();
  function load(index: number) {
    const existing = clips.get(index);
    if (existing) return existing.result;
    const controller = new AbortController();
    const lap = index === 3 ? 0 : 1;
    let reference = laps.get(lap);
    if (!reference) {
      reference = loadAsset<string>('lap-' + lap, lifetime.signal)
        .then(decodeLap)
        .catch((error) => {
          laps.delete(lap);
          throw error;
        });
      laps.set(lap, reference);
    }
    const result = loadClip(index, controller.signal, reference)
      .then((clip) => {
        const entry = clips.get(index);
        if (entry?.controller === controller) entry.ready = clip;
        return clip;
      })
      .catch((error) => {
        if (clips.get(index)?.controller === controller) clips.delete(index);
        throw error;
      });
    clips.set(index, { controller, result });
    return result;
  }
  return {
    peek(index: number) {
      return clips.get(index)?.ready;
    },
    select(index: number) {
      for (const [key, entry] of clips) {
        if (key !== index) {
          entry.controller.abort();
          clips.delete(key);
        }
      }
      return load(index);
    },
    prefetch(index: number) {
      if (clips.has(index))
        void load((index + 1) % RACE_SCENES.length).catch(() => {
          /* Retry when selected. */
        });
    },
    dispose() {
      lifetime.abort();
      for (const entry of clips.values()) entry.controller.abort();
      clips.clear();
      laps.clear();
    },
  };
}

export function createRaceSource(clip: Recording) {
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
  let target = 0;
  let refreshPending = false;
  const emit = (tick: number) => {
    for (const { field, rows } of fields) field.value = rows[tick] ?? rows[0];
    for (const listener of listeners) listener(frame);
  };
  const value = (name: string, index: number) => {
    const rows = clip.fields[name];
    return rows?.[index]?.[0] ?? rows?.[0]?.[0] ?? 0;
  };
  return {
    initialFuel: { laps: clip.fuelLaps, lapStart: clip.lapStart },
    reference: clip.reference,
    // Late subscribers (including lazily loaded widgets) need a sample even
    // when the video is paused. Coalesce subscriptions from one React commit.
    refresh() {
      if (refreshPending) return;
      refreshPending = true;
      const tick = last;
      queueMicrotask(() => {
        refreshPending = false;
        if (last === tick && listeners.size) emit(target);
      });
    },
    getInputHistory(limit: number): InputTraceInput[] {
      const leadIn = clip.inputLeadIn;
      const samples: InputTraceInput[] = [];
      const available = Math.floor(
        ((target + leadIn.length) * CONTROL_RATE) / TICKS_PER_SECOND
      );
      for (let offset = Math.min(available, limit); offset > 0; offset--) {
        const i =
          target - Math.round((offset * TICKS_PER_SECOND) / CONTROL_RATE);
        if (i < 0) {
          const [throttle, brake, clutch, steer, abs] =
            leadIn[leadIn.length + i];
          samples.push({
            throttle,
            brake,
            clutch: 1 - clutch,
            steer,
            brakeAbsActive: !!abs,
          });
        } else {
          samples.push({
            throttle: Number(value('Throttle', i)),
            brake: Number(value('Brake', i)),
            clutch: 1 - Number(value('Clutch', i)),
            steer: Number(value('SteeringWheelAngle', i)),
            brakeAbsActive: !!value('BrakeABSactive', i),
          });
        }
      }
      return samples;
    },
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
      target = Math.min(
        Math.max(0, Math.floor(seconds * TICKS_PER_SECOND)),
        clip.fields.SessionTime.length - 1
      );
      if (!listeners.size) return;
      // Bound catch-up work after a late animation frame. Warm up speed
      // estimates on a fresh start without playing the whole clip on seek.
      last = Math.max(last, target - 12);
      while (last < target) {
        last++;
        emit(last);
      }
    },
  };
}
