import { Worker } from 'node:worker_threads';
import logger from '../logger';

/**
 * The one worker thread storage code shares, for work that would otherwise
 * hold up the telemetry loop. Started by the first job, and it never keeps
 * the app open.
 */

/** What a handler gives back, and the buffers to hand over uncopied. */
export interface BackgroundResult<Result> {
  result: Result;
  transfer?: ArrayBufferLike[];
}

export interface BackgroundJob<Value, Result> {
  readonly kind: string;
  /**
   * Source text of `(load) => (value) => BackgroundResult`, sync or async,
   * where `load` is Node's `require`. The worker runs it from this text, so
   * it may not refer to anything outside itself.
   */
  readonly source: string;
  /** Does the job in this thread when the worker cannot. Without it, it fails. */
  readonly inThread?: (value: Value) => Result;
}

const WORKER_SOURCE = `
const { parentPort } = require('node:worker_threads');
const handlers = new Map();
parentPort.on('message', async ({ id, kind, source, value }) => {
  try {
    if (source) handlers.set(kind, new Function('load', 'return (' + source + ')(load)')(require));
    const { result, transfer } = await handlers.get(kind)(value);
    parentPort.postMessage({ id, result }, transfer);
  } catch (error) {
    parentPort.postMessage({ id, error: String((error && error.message) || error) });
  }
});
`;

interface Pending {
  inThread?: () => unknown;
  resolve: (result: unknown) => void;
  reject: (error: Error) => void;
}

const asError = (error: unknown): Error =>
  error instanceof Error ? error : new Error(String(error));

/** Finish a job without the worker, settling it either way. */
const settleInThread = (job: Pending) => {
  if (!job.inThread) {
    job.reject(new Error('Background worker unavailable'));
    return;
  }
  try {
    job.resolve(job.inThread());
  } catch (error) {
    job.reject(asError(error));
  }
};

let worker: Worker | null = null;
let workerFailed = false;
let nextId = 0;
const pending = new Map<number, Pending>();
/** The kinds the running worker already has the source of. */
const sentKinds = new Set<string>();

/** Settle everything still waiting on the worker without it. */
const failOver = (reason: unknown) => {
  if (!workerFailed) {
    logger.warn('[BackgroundWorker] Worker unavailable', reason);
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
    sentKinds.clear();
    started.on(
      'message',
      (message: { id: number; result?: unknown; error?: string }) => {
        const job = pending.get(message.id);
        if (!job) return;
        pending.delete(message.id);
        // The job itself failed, so doing it again here would fail too.
        if (message.error === undefined) job.resolve(message.result);
        else job.reject(new Error(message.error));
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

/** Runs a job on the shared worker. */
export const runInBackground = <Value, Result>(
  { kind, source, inThread }: BackgroundJob<Value, Result>,
  value: Value
): Promise<Result> =>
  new Promise((resolve, reject) => {
    const job: Pending = {
      inThread: inThread && (() => inThread(value)),
      resolve: resolve as (result: unknown) => void,
      reject,
    };
    const target = startWorker();
    if (!target) {
      settleInThread(job);
      return;
    }
    const id = nextId++;
    pending.set(id, job);
    try {
      target.postMessage({
        id,
        kind,
        source: sentKinds.has(kind) ? undefined : source,
        value,
      });
      sentKinds.add(kind);
    } catch {
      // A structured clone failure only affects this job.
      pending.delete(id);
      settleInThread(job);
    }
  });

/** Stop the worker. For tests. */
export const __stopBackgroundWorker = async (): Promise<void> => {
  const running = worker;
  worker = null;
  workerFailed = false;
  if (running) await running.terminate();
};
