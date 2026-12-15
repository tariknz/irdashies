import {
  LAP_TRACE_SCHEMA_VERSION,
  type LapTraceRecord,
  type LapTraceSource,
} from '@irdashies/types';
import { app } from 'electron';
import { createHash } from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import logger from '../logger';

const dataPath = app.getPath('userData');

/** One file per stored lap, named from its key. */
const dirPath = path.join(dataPath, 'laptrace');

/**
 * Where every lap used to live, in one file read and rewritten whole. Split
 * into per-lap files on first access, then deleted once every lap has been
 * written and read back.
 */
const legacyFilePath = path.join(dataPath, 'lapTraces.json');

/** Debounce window for async writes — collapses a burst of saves into one. */
const WRITE_DEBOUNCE_MS = 250;

/**
 * Cap on stored laps (R6.3). A lap is stored at telemetry rate — roughly
 * 300 KB of JSON for a 100 s lap, ~1.5 MB for a Nordschleife lap. Each file is
 * read only when its own track and car are driven, so the cap bounds disk use
 * rather than a load. When it is exceeded, the least recently written file is
 * removed.
 */
const MAX_LAP_TRACE_FILES = 40;

const MAX_WRITE_RETRIES = 5;
const WRITE_RETRY_MS = 2000;
const SHUTDOWN_FLUSH_ATTEMPTS = 3;

/** File names past this length are shortened and made unique by a hash. */
const MAX_FILE_STEM_LENGTH = 120;

/**
 * Decimal places kept per sample array when serialising. Float32 -> JSON
 * otherwise writes 0.34 as 0.3400000035762787, roughly tripling the file for
 * noise that is far below the resolution of anything we render.
 *
 * Also the reviver's allowlist: only arrays under these names come back as
 * Float32Array, so a new sample field must be registered here or it loads as
 * a plain array.
 */
const SAMPLE_PRECISION: Record<string, number> = {
  // 1 cm along the lap. Pedal application points are interpolated from these,
  // so this is what bounds "where exactly did the reference brake".
  distanceM: 2,
  // Corner deltas are shown to 10 ms and come from subtracting two of these;
  // 0.1 ms keeps the quantisation noise an order of magnitude below that.
  timeSec: 4,
  throttle: 3,
  brake: 3,
  speed: 2,
  gear: 0,
  absActive: 0,
};

/**
 * Laps read or written this run, by file name; null for one known not to be
 * on disk, so a miss is not read again either.
 */
const cache = new Map<string, LapTraceRecord | null>();

/** File names whose cached state has not reached disk yet. */
const dirty = new Set<string>();

const unmigrated = new Map<string, { key: string; record: LapTraceRecord }>();
/** Laps the old file on disk still holds, until it is rewritten or removed. */
const inLegacyFile = new Set<string>();
const tombstones = new Set<string>();

/** The folder check and legacy migration, shared by every caller. */
let ready: Promise<void> | null = null;

let writeRetries = 0;
let legacyDirty = false;
let pruneDirty = false;
let legacyUnreadable = false;
let legacyRetry: Promise<void> | null = null;

const mutations = new Map<string, number>();
const evictions = new Map<string, number>();
const bump = (counts: Map<string, number>, name: string): void => {
  counts.set(name, (counts.get(name) ?? 0) + 1);
};

let writeTimer: NodeJS.Timeout | null = null;
let writeInFlight: Promise<void> | null = null;

const generateKey = (
  trackId: number,
  carPath: string,
  kind: LapTraceSource
): string => `${trackId}:${carPath}:${kind}`;

/**
 * A file name for a key. Anything but lowercase letters, digits, '-' and '_'
 * is written as %XX of its UTF-8 bytes, so every key maps to a distinct name
 * that is valid on Windows, including keys that differ only in letter case. A
 * very long one is cut short and given a hash of the whole key so it stays
 * distinct.
 */
const fileNameOf = (key: string): string => {
  let stem = '';
  for (const byte of Buffer.from(key, 'utf8')) {
    const char = String.fromCharCode(byte);
    stem += /[a-z0-9_-]/.test(char)
      ? char
      : `%${byte.toString(16).toUpperCase().padStart(2, '0')}`;
  }
  if (stem.length > MAX_FILE_STEM_LENGTH) {
    const hash = createHash('sha1').update(key).digest('hex').slice(0, 12);
    stem = `${stem.slice(0, MAX_FILE_STEM_LENGTH - 13)}~${hash}`;
  }
  return `${stem}.json`;
};

const filePathOf = (fileName: string): string => path.join(dirPath, fileName);

const quantise = (arr: Float32Array, decimals: number): number[] => {
  const factor = 10 ** decimals;
  const out = new Array<number>(arr.length);
  for (let i = 0; i < arr.length; i++) {
    out[i] = Math.round(arr[i] * factor) / factor;
  }
  return out;
};

/** JSON replacer: Float32Array sample arrays -> quantised number arrays. */
const replacer = (key: string, value: unknown): unknown => {
  if (value instanceof Float32Array) {
    return quantise(value, SAMPLE_PRECISION[key] ?? 3);
  }
  return value;
};

/** JSON reviver: sample arrays -> Float32Array. */
const reviver = (key: string, value: unknown): unknown => {
  if (key in SAMPLE_PRECISION && Array.isArray(value)) {
    return new Float32Array(value as number[]);
  }
  return value;
};

const hasSamples = (value: unknown): boolean => {
  if (!value || typeof value !== 'object') return false;
  const samples = value as Record<string, unknown>;
  const length = samples.length;
  if (typeof length !== 'number' || !Number.isInteger(length) || length < 2) {
    return false;
  }
  return Object.keys(SAMPLE_PRECISION).every((field) => {
    const array = samples[field];
    return array instanceof Float32Array && array.length === length;
  });
};

const isCurrentRecord = (value: unknown): value is LapTraceRecord => {
  if (!value || typeof value !== 'object') return false;
  const record = value as Partial<LapTraceRecord>;
  return (
    record.schemaVersion === LAP_TRACE_SCHEMA_VERSION &&
    typeof record.lapTimeSec === 'number' &&
    Number.isFinite(record.lapTimeSec) &&
    !!record.source &&
    typeof record.source === 'object' &&
    typeof record.source.kind === 'string' &&
    hasSamples(record.samples)
  );
};

const TOMBSTONE = JSON.stringify({ deletedLapTrace: true });

const isTombstone = (value: unknown): boolean =>
  !!value &&
  typeof value === 'object' &&
  (value as { deletedLapTrace?: unknown }).deletedLapTrace === true;

export class LapTraceReadError extends Error {}

const isRecordMap = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

const isMissing = (error: unknown): boolean =>
  (error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT';

/** Write through a temporary file, so a crash never leaves half a lap. */
const writeAtomically = async (file: string, data: string): Promise<void> => {
  const temporary = `${file}.tmp`;
  try {
    await fsp.writeFile(temporary, data);
    await fsp.rename(temporary, file);
  } catch (error) {
    await fsp.unlink(temporary).catch(() => undefined);
    throw error;
  }
};

/**
 * Read one lap's file. No record when there is none, or it cannot be parsed,
 * or it is from another schema version; `failed` when the disk could not be
 * read at all.
 */
const readLapFile = async (
  fileName: string
): Promise<{
  record: LapTraceRecord | null;
  failed: boolean;
  deleted?: boolean;
}> => {
  let text: string;
  try {
    text = await fsp.readFile(filePathOf(fileName), 'utf8');
  } catch (error) {
    if (isMissing(error)) return { record: null, failed: false };
    logger.warn(`[Main] Could not read lap trace ${fileName}:`, error);
    return { record: null, failed: true };
  }
  try {
    const record = JSON.parse(text, reviver) as unknown;
    if (isCurrentRecord(record)) return { record, failed: false };
    if (isTombstone(record)) {
      return { record: null, failed: false, deleted: true };
    }
    logger.info(`[Main] Ignoring lap trace ${fileName} from an older schema`);
  } catch (error) {
    logger.warn(`[Main] Lap trace ${fileName} is not valid JSON:`, error);
  }
  return { record: null, failed: false };
};

/** A lap's record, or null when there is none or it cannot be used (R6.4). */
const readRecord = async (fileName: string): Promise<LapTraceRecord | null> =>
  (await readLapFile(fileName)).record;

const keepAge = async (file: string, record: LapTraceRecord): Promise<void> => {
  if (!Number.isFinite(record.recordedAt) || record.recordedAt <= 0) return;
  const at = new Date(record.recordedAt);
  await fsp.utimes(file, at, at).catch((error: unknown) => {
    logger.warn(`[Main] Could not date lap trace ${file}:`, error);
  });
};

const rewriteLegacyFile = async (): Promise<void> => {
  const kept = [...unmigrated.keys()];
  if (kept.length === 0) {
    await fsp.unlink(legacyFilePath).catch((error: unknown) => {
      if (!isMissing(error)) throw error;
    });
  } else {
    const remaining: Record<string, LapTraceRecord> = {};
    for (const { key, record } of unmigrated.values()) remaining[key] = record;
    await writeAtomically(legacyFilePath, JSON.stringify(remaining, replacer));
  }
  inLegacyFile.clear();
  for (const name of kept) inLegacyFile.add(name);
};

/**
 * Split the single legacy file into one file per lap, then delete it.
 *
 * The original is removed only once every lap it held is on disk in its own
 * file and has been read back. Anything short of that leaves it in place to
 * try again on the next start, and its laps are served from memory meanwhile.
 * A lap whose own file is already valid is not written again, so a save made
 * after a failed attempt is never overwritten by the older copy; an invalid
 * one is replaced. An original that cannot be parsed at all is kept and
 * logged, never deleted.
 */
const migrateLegacyFile = async (): Promise<void> => {
  let data: string;
  try {
    data = await fsp.readFile(legacyFilePath, 'utf8');
  } catch (error) {
    legacyUnreadable = !isMissing(error);
    if (legacyUnreadable) {
      logger.warn('[Main] Could not read the old lap trace file:', error);
    }
    return;
  }
  legacyUnreadable = false;
  if (pruneDirty) scheduleWrite();

  let parsed: unknown;
  try {
    parsed = JSON.parse(data, reviver);
  } catch (error) {
    logger.error(
      '[Main] The old lap trace file could not be parsed; it is kept as it is:',
      error
    );
    return;
  }
  if (!isRecordMap(parsed)) {
    logger.error(
      '[Main] The old lap trace file does not hold a set of laps; it is kept as it is'
    );
    return;
  }

  const entries = Object.entries(parsed);
  const current = entries.filter((entry): entry is [string, LapTraceRecord] =>
    isCurrentRecord(entry[1])
  );
  if (current.length !== entries.length) {
    logger.info(
      `[Main] Discarded ${entries.length - current.length} lap trace(s) from an older schema`
    );
  }
  inLegacyFile.clear();
  for (const [key, record] of current) {
    unmigrated.set(fileNameOf(key), { key, record });
    inLegacyFile.add(fileNameOf(key));
  }

  const cleared = new Set<string>();
  let migrated = 0;
  try {
    for (const [key, record] of current) {
      const name = fileNameOf(key);
      const existing = await readLapFile(name);
      if (existing.record) continue;
      if (existing.failed) {
        throw new Error(`Lap trace ${key} could not be read`);
      }
      if (existing.deleted) {
        cleared.add(name);
        unmigrated.delete(name);
        tombstones.add(name);
        legacyDirty = true;
        continue;
      }
      const file = filePathOf(name);
      await writeAtomically(file, JSON.stringify(record, replacer));
      await keepAge(file, record);
      migrated += 1;
    }
    for (const [key] of current) {
      const name = fileNameOf(key);
      if (cleared.has(name)) continue;
      if (!(await readRecord(name))) {
        throw new Error(`Lap trace ${key} did not read back`);
      }
    }
  } catch (error) {
    logger.error(
      '[Main] Lap trace migration did not complete; the old file is kept and the migration runs again on the next start:',
      error
    );
    if (migrated > 0 || cleared.size > 0) {
      if (migrated > 0) pruneDirty = true;
      scheduleWrite();
    }
    return;
  }
  if (migrated > 0 || cleared.size > 0) {
    if (migrated > 0) pruneDirty = true;
    scheduleWrite();
  }

  try {
    await fsp.unlink(legacyFilePath);
    unmigrated.clear();
    inLegacyFile.clear();
    logger.info(
      `[Main] Moved ${current.length} lap trace(s) to their own files and removed the old file`
    );
  } catch (error) {
    logger.warn('[Main] Could not remove the old lap trace file:', error);
  }
};

const ensureReady = async (): Promise<void> => {
  ready ??= (async () => {
    await fsp.mkdir(dirPath, { recursive: true });
    await migrateLegacyFile();
  })().catch((error: unknown) => {
    ready = null;
    logger.error('[Main] Could not create the lap trace folder:', error);
    throw error;
  });
  await ready;
  if (legacyUnreadable && !legacyRetry) {
    legacyRetry = enqueueWrite(() => migrateLegacyFile()).finally(() => {
      legacyRetry = null;
    });
  }
  if (legacyRetry) await legacyRetry;
};

/**
 * Keep at most MAX_LAP_TRACE_FILES, removing the least recently written. A lap
 * saved or cleared while this waited on the disk is left alone.
 */
const pruneToCap = async (): Promise<void> => {
  const names = (await fsp.readdir(dirPath)).filter((name) =>
    name.endsWith('.json')
  );
  if (names.length <= MAX_LAP_TRACE_FILES) return;
  const dated = await Promise.all(
    names.map(async (name) => ({
      name,
      version: mutations.get(name) ?? 0,
      at: (await fsp.stat(filePathOf(name))).mtimeMs,
    }))
  );
  dated.sort((a, b) => a.at - b.at);
  const unchanged = (name: string, version: number) =>
    !dirty.has(name) && (mutations.get(name) ?? 0) === version;
  for (const { name, version } of dated.slice(
    0,
    names.length - MAX_LAP_TRACE_FILES
  )) {
    if (tombstones.has(name) || !unchanged(name, version)) continue;
    await fsp.unlink(filePathOf(name));
    if (!unchanged(name, version)) continue;
    cache.delete(name);
    bump(evictions, name);
    if (unmigrated.delete(name)) legacyDirty = true;
    logger.warn(
      `[Main] Lap trace cap (${MAX_LAP_TRACE_FILES}) reached; pruned ${name}`
    );
  }
};

/**
 * Write every changed lap, or delete it when it was cleared. A lap that fails
 * stays pending and is retried a few times, then on the next save or at
 * shutdown.
 */
const flushAsync = async (): Promise<void> => {
  const names = [...dirty];
  dirty.clear();
  let written = 0;
  const failed: string[] = [];
  for (const name of names) {
    if (!cache.has(name)) continue;
    const record = cache.get(name);
    try {
      if (record) {
        await writeAtomically(
          filePathOf(name),
          JSON.stringify(record, replacer)
        );
        written += 1;
      } else if (inLegacyFile.has(name) || tombstones.has(name)) {
        await writeAtomically(filePathOf(name), TOMBSTONE);
        tombstones.add(name);
      } else {
        await fsp.unlink(filePathOf(name)).catch((error: unknown) => {
          if (!isMissing(error)) throw error;
        });
        tombstones.delete(name);
      }
      if (unmigrated.delete(name)) legacyDirty = true;
    } catch (error) {
      logger.error(`[Main] Failed to write lap trace ${name}:`, error);
      failed.push(name);
    }
  }
  for (const name of failed) dirty.add(name);
  if (written > 0) {
    logger.info(`[Main] Lap traces written to disk (${written} file(s))`);
  }
  let pruneFailed = false;
  if ((written > 0 || pruneDirty) && legacyUnreadable) {
    pruneDirty = true;
  } else if (written > 0 || pruneDirty) {
    try {
      await pruneToCap();
      pruneDirty = false;
    } catch (error) {
      pruneDirty = true;
      pruneFailed = true;
      logger.warn('[Main] Could not prune lap traces:', error);
    }
  }
  let legacyFailed = false;
  if (legacyDirty) {
    try {
      await rewriteLegacyFile();
      legacyDirty = false;
    } catch (error) {
      legacyFailed = true;
      logger.error('[Main] Could not update the old lap trace file:', error);
    }
  }
  if (!legacyDirty && !legacyUnreadable) await removeTombstones();
  if (failed.length > 0 || legacyFailed || pruneFailed) {
    writeRetries += 1;
    if (writeRetries <= MAX_WRITE_RETRIES) {
      scheduleWrite(WRITE_RETRY_MS * writeRetries);
    }
  } else {
    writeRetries = 0;
  }
};

/**
 * Remove the markers of cleared laps once the old file no longer holds them,
 * leaving any lap saved again since.
 */
async function removeTombstones(): Promise<void> {
  for (const name of [...tombstones]) {
    if (dirty.has(name) || inLegacyFile.has(name)) continue;
    if (cache.has(name) && cache.get(name) !== null) {
      tombstones.delete(name);
      continue;
    }
    try {
      await fsp.unlink(filePathOf(name));
      tombstones.delete(name);
    } catch (error) {
      if (isMissing(error)) tombstones.delete(name);
      else
        logger.warn(`[Main] Could not remove lap trace marker ${name}:`, error);
    }
  }
}

function enqueueWrite(task: () => Promise<void>): Promise<void> {
  const previous = writeInFlight ?? Promise.resolve();
  const tracked = previous
    .catch(() => undefined)
    .then(task)
    .finally(() => {
      if (writeInFlight === tracked) {
        writeInFlight = null;
      }
    });
  writeInFlight = tracked;
  return tracked;
}

const enqueueFlush = (): void => {
  void enqueueWrite(flushAsync).catch(() => undefined);
};

/**
 * Drain the debounced and in-flight writes without blocking the event loop.
 *
 * The queue is what makes this safe: a write that bypassed it could run
 * alongside one already in progress, and whichever finished last would decide
 * a file's contents. Cancelling the debounce and queueing behind the current
 * write means the last write to run carries the latest state.
 */
const flushPendingWrites = async (): Promise<void> => {
  if (writeTimer) {
    clearTimeout(writeTimer);
    writeTimer = null;
    enqueueFlush();
  }
  while (writeInFlight) {
    await writeInFlight;
  }
};

const pruneCanRun = (): boolean => pruneDirty && !legacyUnreadable;

const hasPendingWork = (): boolean =>
  writeTimer !== null || dirty.size > 0 || legacyDirty || pruneCanRun();

const flushOnShutdown = async (): Promise<void> => {
  for (let attempt = 0; attempt < SHUTDOWN_FLUSH_ATTEMPTS; attempt += 1) {
    if (hasPendingWork()) {
      if (writeTimer) clearTimeout(writeTimer);
      writeTimer = null;
      enqueueFlush();
    }
    while (writeInFlight) {
      await writeInFlight;
    }
    if (dirty.size === 0 && !legacyDirty && !pruneCanRun()) return;
  }
  if (writeTimer) clearTimeout(writeTimer);
  writeTimer = null;
  logger.error(
    `[Main] ${dirty.size} lap trace(s) could not be written before quitting`
  );
};

function scheduleWrite(delayMs = WRITE_DEBOUNCE_MS): void {
  if (writeTimer) {
    clearTimeout(writeTimer);
  }
  writeTimer = setTimeout(() => {
    writeTimer = null;
    enqueueFlush();
  }, delayMs);
}

/**
 * Read a stored lap trace. Returns null rather than throwing when nothing is
 * stored or the file is unreadable (R6.4).
 */
export const getLapTrace = async (
  trackId: number,
  carPath: string,
  kind: LapTraceSource
): Promise<LapTraceRecord | null> => {
  try {
    await ensureReady();
  } catch (error) {
    throw new LapTraceReadError(
      `Lap trace storage is not ready: ${String(error)}`
    );
  }
  const name = fileNameOf(generateKey(trackId, carPath, kind));
  if (cache.has(name)) return cache.get(name) ?? null;
  const evicted = evictions.get(name) ?? 0;
  const read = await readLapFile(name);
  if ((evictions.get(name) ?? 0) !== evicted) return cache.get(name) ?? null;
  // A save or clear that landed while this read was in flight wins.
  if (cache.has(name)) return cache.get(name) ?? null;
  if (read.failed)
    throw new LapTraceReadError(`Lap trace ${name} could not be read`);
  const record = read.deleted
    ? null
    : (read.record ?? unmigrated.get(name)?.record ?? null);
  if (!record && !read.deleted && legacyUnreadable) {
    throw new LapTraceReadError(
      `Lap trace ${name} may still be in the old file, which could not be read`
    );
  }
  cache.set(name, record);
  return cache.get(name) ?? null;
};

/**
 * Store a lap trace. Visible to reads at once; the disk write is debounced.
 */
export const saveLapTrace = async (
  trackId: number,
  carPath: string,
  kind: LapTraceSource,
  record: LapTraceRecord
): Promise<void> => {
  await ensureReady();
  const name = fileNameOf(generateKey(trackId, carPath, kind));
  cache.set(name, record);
  bump(mutations, name);
  dirty.add(name);
  scheduleWrite();
};

/** Remove a stored lap trace, if present. */
export const clearLapTrace = async (
  trackId: number,
  carPath: string,
  kind: LapTraceSource
): Promise<void> => {
  await ensureReady();
  const name = fileNameOf(generateKey(trackId, carPath, kind));
  if (legacyUnreadable) {
    throw new Error(
      'The old lap trace file could not be read, so the lap is not cleared'
    );
  }
  cache.set(name, null);
  bump(mutations, name);
  dirty.add(name);
  scheduleWrite();
};

/**
 * Flush any pending write asynchronously — called on app shutdown. The
 * before-quit coordinator awaits this within its deadline, so the last save
 * survives without a synchronous write racing the queue.
 */
export const flushLapTracesOnShutdown = flushOnShutdown;

/** Testing helper: await any in-flight write. */
export const __awaitPendingLapTraceWrite = async (): Promise<void> => {
  await flushPendingWrites();
};

/** Testing helper: the file name a key is stored under. */
export const __lapTraceFileName = (
  trackId: number,
  carPath: string,
  kind: LapTraceSource
): string => fileNameOf(generateKey(trackId, carPath, kind));

/** Testing helper: reset module-level state so each spec starts clean. */
export const __resetLapTracesForTests = (): void => {
  cache.clear();
  dirty.clear();
  unmigrated.clear();
  inLegacyFile.clear();
  tombstones.clear();
  mutations.clear();
  evictions.clear();
  ready = null;
  writeRetries = 0;
  legacyDirty = false;
  pruneDirty = false;
  legacyUnreadable = false;
  legacyRetry = null;
  if (writeTimer) {
    clearTimeout(writeTimer);
    writeTimer = null;
  }
  writeInFlight = null;
};
