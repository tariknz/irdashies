import { Worker } from 'node:worker_threads';
import logger from '../logger';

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

const WORKER_SOURCE = `
const { parentPort } = require('node:worker_threads');
const serialise = (${makeSerialiser.toString()})(${JSON.stringify(SAMPLE_PRECISION)});
const encodeReferences = (${encodeReferenceLaps.toString()});
parentPort.on('message', ({ id, value, kind }) => {
  try {
    if (kind === 'references') {
      const bytes = encodeReferences(value);
      parentPort.postMessage({ id, bytes }, [bytes.buffer]);
    } else {
      parentPort.postMessage({ id, json: serialise(value) });
    }
  } catch (error) {
    parentPort.postMessage({ id, error: String((error && error.message) || error) });
  }
});
`;

type Pending = (
  | { kind: 'trace'; value: unknown; resolve: (json: string) => void }
  | {
      kind: 'references';
      value: ReferenceData;
      resolve: (bytes: Uint8Array) => void;
    }
) & {
  reject: (error: Error) => void;
};

/** Serialise in this thread, settling the job either way. */
const settleInThread = (job: Pending) => {
  try {
    if (job.kind === 'references') job.resolve(encodeReferenceLaps(job.value));
    else job.resolve(serialiseLapTraceInThread(job.value));
  } catch (error) {
    job.reject(error instanceof Error ? error : new Error(String(error)));
  }
};

let worker: Worker | null = null;
let workerFailed = false;
let nextId = 0;
const pending = new Map<number, Pending>();

/** Settle everything still waiting on the worker in this thread instead. */
const failOver = (reason: unknown) => {
  if (!workerFailed) {
    logger.warn(
      '[LapTraceSerialiser] Worker unavailable; serialising in the main thread',
      reason
    );
  }
  workerFailed = true;
  worker = null;
  for (const [id, job] of pending) {
    pending.delete(id);
    settleInThread(job);
  }
};

const startWorker = (): Worker | null => {
  if (worker || workerFailed) return worker;
  try {
    const started = new Worker(WORKER_SOURCE, { eval: true });
    started.on(
      'message',
      (message: {
        id: number;
        json?: string;
        bytes?: Uint8Array;
        error?: string;
      }) => {
        const job = pending.get(message.id);
        if (!job) return;
        pending.delete(message.id);
        // The same conversion failed in the worker: the value cannot be
        // written, so the save fails rather than trying again here.
        if (job.kind === 'references' && message.bytes)
          job.resolve(message.bytes);
        else if (job.kind === 'trace' && typeof message.json === 'string')
          job.resolve(message.json);
        else job.reject(new Error(message.error ?? 'Lap data not serialised'));
      }
    );
    started.on('error', failOver);
    started.on('exit', (code) => {
      if (worker === started) failOver(`exited with code ${code}`);
    });
    // After the listeners: adding a 'message' listener refs the worker again.
    started.unref();
    worker = started;
  } catch (error) {
    failOver(error);
  }
  return worker;
};

const submit = (job: Pending) => {
  const target = startWorker();
  if (!target) return settleInThread(job);
  const id = nextId++;
  pending.set(id, job);
  try {
    target.postMessage({ id, kind: job.kind, value: job.value });
  } catch {
    // A structured clone failure only affects this job.
    pending.delete(id);
    settleInThread(job);
  }
};

export const serialiseLapTrace = (value: unknown): Promise<string> =>
  new Promise((resolve, reject) =>
    submit({ kind: 'trace', value, resolve, reject })
  );

export const serialiseReferenceLaps = (
  value: ReferenceData
): Promise<Uint8Array> =>
  new Promise((resolve, reject) =>
    submit({ kind: 'references', value, resolve, reject })
  );

/** Stop the worker. For tests. */
export const __stopLapTraceSerialiser = async (): Promise<void> => {
  const running = worker;
  worker = null;
  workerFailed = false;
  if (running) await running.terminate();
};
