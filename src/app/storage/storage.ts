import { app } from 'electron';
import fs from 'node:fs';
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import logger from '../logger';
import { queueConfigChange } from './configChange';
import { reportStorageResult, storageErrorCode } from './storageStatus';

const dataPath = app.getPath('userData');
const FILEPATH = path.join(dataPath, 'config.json');

type Contents = Record<string, unknown>;

// Latest known contents per file, so a stale disk snapshot never overwrites a
// newer value written by another writer. Writes are serialized per file.
const cache = new Map<string, Contents>();
const damaged = new Map<string, Buffer>();
// Reuse the serialized snapshot for rollback and overlapping transactions.
const committed = new Map<string, string>();
const owners = new Map<string, Map<string, Promise<void>>>();

function restoreKeys(filePath: string, keys: string[]) {
  const current = cache.get(filePath);
  if (!current || !keys.length) return;
  const saved = JSON.parse(committed.get(filePath) ?? '{}') as Contents;
  for (const key of keys) {
    if (Object.hasOwn(saved, key)) current[key] = saved[key];
    else Reflect.deleteProperty(current, key);
  }
}

// A transaction closes the preceding batch. Remember its edits in case a
// later request changes the same keys before that batch starts writing.
const sealed = new WeakMap<Promise<void>, Contents>();

function snapshot(filePath: string, batch: Promise<void>): Contents {
  const current = cache.get(filePath) ?? {};
  const pending = owners.get(filePath);
  if (
    !pending ||
    !Array.from(pending.values()).some((owner) => owner !== batch)
  )
    return current;
  const saved = JSON.parse(committed.get(filePath) ?? '{}') as Contents;
  return { ...saved, ...sealed.get(batch) };
}

const writeQueue = new Map<string, Promise<void>>();
// Dragging a widget can outpace disk writes. Share one pending snapshot per
// file until serialization starts, then allow one more behind the active write.
const queuedSnapshots = new Map<string, Promise<void>>();
// writeDataAsync calls that have not finished yet, including ones still
// reading the file and so not yet in writeQueue.
const pendingAsyncWrites = new Set<Promise<void>>();

type ConfigChange = (contents: Readonly<Contents>) => Contents;

// Destructive changes get their own queue slot. Stage them on a copy and
// reapply to the latest cache only after rename, preserving concurrent edits.
export const commitConfigChange = (
  change: ConfigChange,
  beforePublish?: () => void
) => persist(FILEPATH, change, beforePublish);

const persist = (
  filePath: string,
  change?: ConfigChange,
  beforePublish?: () => void
): Promise<void> => {
  const queued = queuedSnapshots.get(filePath);
  if (queued && !change) return queued;
  const previous = writeQueue.get(filePath) ?? Promise.resolve();
  const next = previous
    .catch(() => undefined)
    .then(async () => {
      if (queuedSnapshots.get(filePath) === next)
        queuedSnapshots.delete(filePath);
      if (!cache.has(filePath)) {
        const loaded = await loadContents(filePath);
        if (!cache.has(filePath)) cache.set(filePath, loaded);
      }
      const temp = filePath + '.' + process.pid + '.tmp';
      const current = snapshot(filePath, next);
      const bytes = JSON.stringify(change ? change(current) : current);
      const original = damaged.get(filePath);
      let backedUp = false;
      for (let attempt = 0; ; attempt++) {
        try {
          await fsp.writeFile(temp, bytes, 'utf8');
          if (original) {
            if (!backedUp) {
              await fsp.writeFile(
                filePath + '.' + randomUUID() + '.bak',
                original,
                { flag: 'wx' }
              );
              backedUp = true;
            }
            if (!(await fsp.readFile(filePath)).equals(original))
              throw new Error('Damaged configuration changed during recovery');
          }
          await fsp.rename(temp, filePath);
          damaged.delete(filePath);
          committed.set(filePath, bytes);
          break;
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
      if (change) {
        // Disk has committed. Flush placement callbacks against the outgoing
        // profile before publishing the new cache, outside the retry loop.
        try {
          beforePublish?.();
        } catch (error) {
          logger.error('Config transition listener failed', {
            code: storageErrorCode(error),
          });
        }
        cache.set(filePath, change(cache.get(filePath) ?? {}));
      }
      if (filePath === FILEPATH) reportStorageResult('config');
    });
  if (change) {
    if (queued) {
      const current = cache.get(filePath) ?? {};
      const edits: Contents = {};
      for (const [key, owner] of owners.get(filePath) ?? []) {
        if (owner === queued) edits[key] = current[key];
      }
      sealed.set(queued, structuredClone(edits));
    }
    queuedSnapshots.delete(filePath);
  } else queuedSnapshots.set(filePath, next);
  const settle = (failed: boolean) => {
    const pending = owners.get(filePath);
    if (!pending) return;
    const rejected: string[] = [];
    for (const [key, owner] of pending) {
      if (owner !== next) continue;
      pending.delete(key);
      if (failed) rejected.push(key);
    }
    if (!pending.size) owners.delete(filePath);
    restoreKeys(filePath, rejected);
  };
  const tail = next.then(
    () => settle(false),
    () => settle(true)
  );
  writeQueue.set(filePath, tail);
  void tail.then(() => {
    if (writeQueue.get(filePath) === tail) writeQueue.delete(filePath);
  });
  return next;
};

function persistKey(filePath: string, key: string) {
  const next = persist(filePath);
  let pending = owners.get(filePath);
  if (!pending) owners.set(filePath, (pending = new Map()));
  pending.set(key, next);
  return next;
}

export const writeData = (
  key: string,
  value: unknown,
  filePath: string = FILEPATH
) => {
  const contents = cache.get(filePath) ?? parseData(filePath, true);
  contents[key] = value;
  cache.set(filePath, contents);
  if (queueConfigChange(() => persistKey(filePath, key))) return;
  void persistKey(filePath, key).catch((error) =>
    logger.error('Failed to persist settings', {
      code: storageErrorCode(error),
    })
  );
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
  while (pendingAsyncWrites.size || writeQueue.size) {
    await Promise.all([...pendingAsyncWrites, ...writeQueue.values()]);
  }
};

const writeDataAsyncInner = async (
  key: string,
  value: unknown,
  filePath: string
): Promise<void> => {
  const loaded = cache.has(filePath) ? undefined : await loadContents(filePath);
  // Re-check after the await: another writer may have populated the cache.
  const contents = cache.get(filePath) ?? loaded ?? {};
  contents[key] = value;
  cache.set(filePath, contents);
  await persistKey(filePath, key);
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
    const contents = toContents(JSON.parse(data.replace(/^\uFEFF/, '')));
    if (!cache.has(filePath))
      committed.set(filePath, data.replace(/^\uFEFF/, ''));
    return contents;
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
  let bytes: Buffer;
  try {
    bytes = fs.readFileSync(filePath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    if (forWrite) throw error;
    logger.warn('Failed to read config file', {
      code: storageErrorCode(error),
    });
    return {};
  }
  try {
    const text = bytes.toString('utf8').replace(/^\uFEFF/, '');
    const contents = toContents(JSON.parse(text));
    committed.set(filePath, text);
    cache.set(filePath, contents);
    return contents;
  } catch {
    if (forWrite) damaged.set(filePath, bytes);
    return {};
  }
};
