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

const WORKER_SOURCE = `
const { parentPort } = require('node:worker_threads');
const serialise = (${makeSerialiser.toString()})(${JSON.stringify(SAMPLE_PRECISION)});
parentPort.on('message', ({ id, value }) => {
  try {
    parentPort.postMessage({ id, json: serialise(value) });
  } catch (error) {
    parentPort.postMessage({ id, error: String((error && error.message) || error) });
  }
});
`;

interface Pending {
  resolve: (json: string) => void;
  reject: (error: Error) => void;
  value: unknown;
}

/** Serialise in this thread, settling the job either way. */
const settleInThread = (job: Pending) => {
  try {
    job.resolve(serialiseLapTraceInThread(job.value));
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
      (message: { id: number; json?: string; error?: string }) => {
        const job = pending.get(message.id);
        if (!job) return;
        pending.delete(message.id);
        // The same conversion failed in the worker: the value cannot be
        // written, so the save fails rather than trying again here.
        if (typeof message.json === 'string') job.resolve(message.json);
        else job.reject(new Error(message.error ?? 'Lap trace not serialised'));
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

/**
 * Serialise a lap trace off the main thread. Converting tens of thousands of
 * floats to text takes ~20 ms, which would otherwise block the main process
 * at every new best lap. Falls back to this thread if the worker cannot run.
 * Rejects if the value cannot be converted to JSON.
 */
export const serialiseLapTrace = (value: unknown): Promise<string> => {
  const target = startWorker();
  if (!target) return Promise.resolve(serialiseLapTraceInThread(value));
  return new Promise<string>((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject, value });
    try {
      target.postMessage({ id, value });
    } catch (error) {
      failOver(error);
    }
  });
};

/** Stop the worker. For tests. */
export const __stopLapTraceSerialiser = async (): Promise<void> => {
  const running = worker;
  worker = null;
  workerFailed = false;
  if (running) await running.terminate();
};
