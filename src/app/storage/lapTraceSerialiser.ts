import {
  __stopBackgroundWorker,
  runInBackground,
  type BackgroundJob,
} from './backgroundWorker';

/**
 * Decimals each stored sample channel keeps. Float32 -> JSON would otherwise
 * write 0.34 as 0.3400000035762787, roughly tripling the file for noise far
 * below anything shown. Distance to 1 cm: pedal
 * application points are interpolated from it, so this bounds where exactly
 * the reference braked. Time to 0.1 ms: corner deltas are shown to 10 ms and
 * come from subtracting two of these, so the rounding stays an order of
 * magnitude below that.
 */
export const SAMPLE_PRECISION: Record<string, number> = {
  distanceM: 2,
  timeSec: 4,
  throttle: 3,
  brake: 3,
  speed: 2,
  gear: 0,
  absActive: 0,
};

/**
 * Builds the lap-trace serialiser: each Float32Array sample channel written
 * as an array of numbers rounded to its precision, anything else 3 decimals.
 *
 * Self-contained on purpose: the worker below runs it from its own source
 * text, so it may not refer to anything outside itself.
 */
const makeSerialiser =
  (precision: Record<string, number>) =>
  (value: unknown): string =>
    JSON.stringify(value, (key: string, v: unknown) => {
      if (!(v instanceof Float32Array)) return v;
      const factor = 10 ** (precision[key] ?? 3);
      const out = new Array<number>(v.length);
      for (let i = 0; i < v.length; i++) {
        out[i] = Math.round(v[i] * factor) / factor;
      }
      return out;
    });

export const serialiseLapTraceInThread = makeSerialiser(SAMPLE_PRECISION);

// Reference laps require the original Float32 values. Encode in the worker
// so the atomic writer can use the transferred bytes without copying JSON.
type ReferenceData = Record<string, object | string>;

const encodeReferenceLaps = (value: ReferenceData) => {
  // Convert the channels once per lap. A JSON replacer would also run for
  // every individual sample. Keep the source intact for in-thread fallback.
  const data = { ...value };
  for (const [key, lap] of Object.entries(value)) {
    if (typeof lap !== 'object' || !lap) continue;
    const fields: Record<string, unknown> = { ...lap };
    for (const [name, field] of Object.entries(fields)) {
      if (field instanceof Float32Array) fields[name] = Array.from(field);
    }
    data[key] = fields;
  }
  return new TextEncoder().encode(JSON.stringify(data, null, 2));
};

const traceJob: BackgroundJob<unknown, string> = {
  kind: 'lap-trace',
  source: `() => {
    const serialise = (${makeSerialiser.toString()})(${JSON.stringify(SAMPLE_PRECISION)});
    return (value) => ({ result: serialise(value) });
  }`,
  inThread: serialiseLapTraceInThread,
};

const referencesJob: BackgroundJob<ReferenceData, Uint8Array> = {
  kind: 'reference-laps',
  source: `() => {
    const encode = (${encodeReferenceLaps.toString()});
    return (value) => {
      const result = encode(value);
      return { result, transfer: [result.buffer] };
    };
  }`,
  inThread: encodeReferenceLaps,
};

export const serialiseLapTrace = (value: unknown): Promise<string> =>
  runInBackground(traceJob, value);

export const serialiseReferenceLaps = (
  value: ReferenceData
): Promise<Uint8Array> => runInBackground(referencesJob, value);

/** Stop the worker. For tests. */
export const __stopLapTraceSerialiser = __stopBackgroundWorker;
