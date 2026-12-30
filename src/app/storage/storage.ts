import { app } from 'electron';
import fs from 'node:fs';
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { reportStorageResult } from './storageStatus';
import logger from '../logger';

const dataPath = app.getPath('userData');
const FILEPATH = path.join(dataPath, 'config.json');

type Contents = Record<string, unknown>;

// Latest known contents per file, so a stale disk snapshot never overwrites a
// newer value written by another writer. Writes are serialized per file.
const cache = new Map<string, Contents>();
// Startup can still build the default profile without overwriting unreadable data.
const readOnly = new Map<string, unknown>();
const writeQueue = new Map<string, Promise<void>>();
// writeDataAsync calls that have not finished yet, including ones still
// reading the file and so not yet in writeQueue.
const pendingAsyncWrites = new Set<Promise<void>>();

// Share one pending save per file while drag events outpace disk writes.
const queued = new Map<string, Promise<void>>();

const persist = (filePath: string): Promise<void> => {
  const pending = queued.get(filePath);
  if (pending) return pending;
  const previous = writeQueue.get(filePath) ?? Promise.resolve();
  const next = previous.then(async () => {
    queued.delete(filePath);
    const temp = filePath + '.' + process.pid + '.tmp';
    const contents = cache.get(filePath);
    const bytes = JSON.stringify(contents);
    for (let attempt = 0; ; attempt++) {
      try {
        await fsp.writeFile(temp, bytes, 'utf8');
        // A synchronous settings save already wrote a newer snapshot.
        if (cache.get(filePath) !== contents) {
          await fsp.unlink(temp).catch(() => undefined);
          return;
        }
        await fsp.rename(temp, filePath);
        if (filePath === FILEPATH) reportStorageResult('config');
        return;
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        const retryable =
          code === 'UNKNOWN' ||
          code === 'EBUSY' ||
          code === 'EACCES' ||
          code === 'EPERM';
        if (attempt >= 2 || !retryable) {
          await fsp.unlink(temp).catch(() => undefined);
          if (filePath === FILEPATH) reportStorageResult('config', error);
          throw error;
        }
        await delay(50 * (attempt + 1));
      }
    }
  });
  queued.set(filePath, next);
  const tail = next.catch(() => undefined);
  writeQueue.set(filePath, tail);
  void tail.then(() => {
    if (writeQueue.get(filePath) === tail) writeQueue.delete(filePath);
  });
  return next;
};

export const writeData = (
  key: string,
  value: unknown,
  filePath: string = FILEPATH
) => {
  const contents = {
    ...(cache.get(filePath) ?? parseData(filePath, true)),
    [key]: value,
  };
  if (readOnly.has(filePath)) {
    cache.set(filePath, contents);
    return;
  }
  fs.writeFileSync(filePath, JSON.stringify(contents));
  cache.set(filePath, contents);
  if (filePath === FILEPATH) reportStorageResult('config');
  // An async write still in flight may land after this one with older data;
  // queue a rewrite of the latest contents behind it.
  if (writeQueue.has(filePath)) {
    persist(filePath).catch((error) =>
      logger.warn('Failed to rewrite config file', error)
    );
  }
};

/**
 * Async counterpart of writeData for writes that are not on a startup path.
 * Writes to the same file are serialized and always persist the latest
 * contents, so only `key` changes.
 */
export const writeDataAsync = (
  key: string,
  value: unknown,
  filePath: string = FILEPATH
): Promise<void> => {
  const pending = writeDataAsyncInner(key, value, filePath);
  const tracked = pending.catch(() => undefined);
  pendingAsyncWrites.add(tracked);
  void tracked.then(() => pendingAsyncWrites.delete(tracked));
  return pending;
};

/**
 * Resolves once every writeDataAsync started so far has reached disk. Call on
 * shutdown so the process cannot exit while config.json is mid-write.
 */
export const flushStorageWritesOnShutdown = async (): Promise<void> => {
  while (pendingAsyncWrites.size > 0) {
    await Promise.all([...pendingAsyncWrites]);
  }
  await Promise.all([...writeQueue.values()]);
};

const writeDataAsyncInner = async (
  key: string,
  value: unknown,
  filePath: string
): Promise<void> => {
  const loaded = cache.has(filePath) ? undefined : await loadContents(filePath);
  if (readOnly.has(filePath)) throw readOnly.get(filePath);
  // Re-check after the await: another writer may have populated the cache.
  const contents = cache.get(filePath) ?? loaded ?? {};
  contents[key] = value;
  cache.set(filePath, contents);
  await persist(filePath);
};

export const readData = <T>(
  key: string,
  filePath: string = FILEPATH
): T | undefined => {
  const contents = cache.get(filePath) ?? parseData(filePath);
  return contents[key] as T;
};

export const readDataAsync = async <T>(
  key: string,
  filePath: string = FILEPATH
): Promise<T | undefined> => {
  const loaded = cache.get(filePath) ?? (await parseDataAsync(filePath));
  return (cache.get(filePath) ?? loaded)[key] as T | undefined;
};

/** A missing setting can use its default. An unreadable one must be retried. */
export const readPreference = async (key: string): Promise<unknown> => {
  const loaded = cache.get(FILEPATH) ?? (await loadContents(FILEPATH));
  return (cache.get(FILEPATH) ?? loaded)[key];
};

const toContents = (raw: unknown): Contents => {
  if (typeof raw === 'object' && raw !== null && !Array.isArray(raw)) {
    return raw as Contents;
  }
  throw new Error('Config file does not contain an object');
};

const loadContents = async (filePath: string): Promise<Contents> => {
  try {
    const data = await fsp.readFile(filePath, 'utf8');
    return toContents(JSON.parse(data.replace(/^\uFEFF/, '')));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw error;
  }
};

const parseDataAsync = async (filePath: string): Promise<Contents> => {
  try {
    return await loadContents(filePath);
  } catch (error) {
    logger.warn('Failed to read config file', error);
    logger.warn('Creating new config file');
    return {};
  }
};

const parseData = (filePath: string, forWrite = false): Contents => {
  const defaultData: Contents = {};
  try {
    const data = fs.readFileSync(filePath, 'utf8');
    const contents = toContents(JSON.parse(data.replace(/^\uFEFF/, '')));
    cache.set(filePath, contents);
    return contents;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      if (forWrite) readOnly.set(filePath, error);
      logger.warn(
        'Failed to read config file; keeping changes in memory',
        error
      );
    }
    return defaultData;
  }
};
