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

/** The folder check and legacy migration, run once and shared by every caller. */
let ready: Promise<void> | null = null;

let writeTimer: NodeJS.Timeout | null = null;
let writeInFlight: Promise<void> | null = null;

const generateKey = (
  trackId: number,
  carPath: string,
  kind: LapTraceSource
): string => `${trackId}:${carPath}:${kind}`;

/**
 * A file name for a key. Anything but letters, digits, '-' and '_' is written
 * as %XX of its UTF-8 bytes, so every key maps to a distinct name that is
 * valid on Windows. A very long one is cut short and given a hash of the whole
 * key so it stays distinct.
 */
const fileNameOf = (key: string): string => {
  let stem = '';
  for (const byte of Buffer.from(key, 'utf8')) {
    const char = String.fromCharCode(byte);
    stem += /[A-Za-z0-9_-]/.test(char)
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

const isCurrentRecord = (value: unknown): value is LapTraceRecord =>
  !!value &&
  typeof value === 'object' &&
  (value as LapTraceRecord).schemaVersion === LAP_TRACE_SCHEMA_VERSION;

const isMissing = (error: unknown): boolean =>
  (error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT';

/** Write through a temporary file, so a crash never leaves half a lap. */
const writeAtomically = async (file: string, data: string): Promise<void> => {
  const temporary = `${file}.tmp`;
  await fsp.writeFile(temporary, data);
  await fsp.rename(temporary, file);
};

/**
 * Split the single legacy file into one file per lap, then delete it.
 *
 * The original is removed only once every lap it held is on disk in its own
 * file and has been read back. Anything short of that leaves it in place to
 * try again on the next start; a lap whose own file already exists is not
 * written again, so a save made after a failed attempt is never overwritten
 * by the older copy. An original that cannot be parsed at all is kept and
 * logged, never deleted.
 */
const migrateLegacyFile = async (): Promise<void> => {
  let data: string;
  try {
    data = await fsp.readFile(legacyFilePath, 'utf8');
  } catch (error) {
    if (!isMissing(error)) {
      logger.warn('[Main] Could not read the old lap trace file:', error);
    }
    return;
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(data, reviver) as Record<string, unknown>;
  } catch (error) {
    logger.error(
      '[Main] The old lap trace file could not be parsed; it is kept as it is:',
      error
    );
    return;
  }

  const entries = Object.entries(parsed);
  const current = entries.filter(([, record]) => isCurrentRecord(record));
  if (current.length !== entries.length) {
    logger.info(
      `[Main] Discarded ${entries.length - current.length} lap trace(s) from an older schema`
    );
  }

  try {
    for (const [key, record] of current) {
      const file = filePathOf(fileNameOf(key));
      try {
        await fsp.access(file);
        continue;
      } catch {
        // Not written yet: write it below.
      }
      await writeAtomically(file, JSON.stringify(record, replacer));
    }
    for (const [key] of current) {
      const text = await fsp.readFile(filePathOf(fileNameOf(key)), 'utf8');
      if (!isCurrentRecord(JSON.parse(text, reviver))) {
        throw new Error(`Lap trace ${key} did not read back`);
      }
    }
  } catch (error) {
    logger.error(
      '[Main] Lap trace migration did not complete; the old file is kept and the migration runs again on the next start:',
      error
    );
    return;
  }

  try {
    await fsp.unlink(legacyFilePath);
    logger.info(
      `[Main] Moved ${current.length} lap trace(s) to their own files and removed the old file`
    );
  } catch (error) {
    logger.warn('[Main] Could not remove the old lap trace file:', error);
  }
};

const ensureReady = (): Promise<void> => {
  ready ??= (async () => {
    try {
      await fsp.mkdir(dirPath, { recursive: true });
    } catch (error) {
      logger.error('[Main] Could not create the lap trace folder:', error);
      return;
    }
    await migrateLegacyFile();
  })();
  return ready;
};

/**
 * Read one lap's file. Null when there is none, or it cannot be read or
 * parsed, or it is from another schema version (R6.4).
 */
const readRecord = async (fileName: string): Promise<LapTraceRecord | null> => {
  try {
    const text = await fsp.readFile(filePathOf(fileName), 'utf8');
    const record = JSON.parse(text, reviver) as unknown;
    if (isCurrentRecord(record)) return record;
    logger.info(`[Main] Ignoring lap trace ${fileName} from an older schema`);
    return null;
  } catch (error) {
    if (!isMissing(error)) {
      logger.warn(`[Main] Could not read lap trace ${fileName}:`, error);
    }
    return null;
  }
};

/** Keep at most MAX_LAP_TRACE_FILES, removing the least recently written. */
const pruneToCap = async (): Promise<void> => {
  const names = (await fsp.readdir(dirPath)).filter((name) =>
    name.endsWith('.json')
  );
  if (names.length <= MAX_LAP_TRACE_FILES) return;
  const dated = await Promise.all(
    names.map(async (name) => ({
      name,
      at: (await fsp.stat(filePathOf(name))).mtimeMs,
    }))
  );
  dated.sort((a, b) => a.at - b.at);
  for (const { name } of dated.slice(0, names.length - MAX_LAP_TRACE_FILES)) {
    await fsp.unlink(filePathOf(name));
    cache.delete(name);
    logger.warn(
      `[Main] Lap trace cap (${MAX_LAP_TRACE_FILES}) reached; pruned ${name}`
    );
  }
};

/** Write every changed lap, or delete it when it was cleared. */
const flushAsync = async (): Promise<void> => {
  const names = [...dirty];
  dirty.clear();
  let wrote = false;
  for (const name of names) {
    const record = cache.get(name);
    try {
      if (record) {
        await writeAtomically(
          filePathOf(name),
          JSON.stringify(record, replacer)
        );
        wrote = true;
      } else {
        await fsp.unlink(filePathOf(name)).catch((error: unknown) => {
          if (!isMissing(error)) throw error;
        });
      }
    } catch (error) {
      logger.error(`[Main] Failed to write lap trace ${name}:`, error);
    }
  }
  if (names.length > 0) {
    logger.info(`[Main] Lap traces written to disk (${names.length} file(s))`);
  }
  if (!wrote) return;
  try {
    await pruneToCap();
  } catch (error) {
    logger.warn('[Main] Could not prune lap traces:', error);
  }
};

const enqueueFlush = (): void => {
  const previous = writeInFlight ?? Promise.resolve();
  const tracked = previous
    .catch(() => undefined)
    .then(() => flushAsync())
    .finally(() => {
      if (writeInFlight === tracked) {
        writeInFlight = null;
      }
    });
  writeInFlight = tracked;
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

const scheduleWrite = (): void => {
  if (writeTimer) {
    clearTimeout(writeTimer);
  }
  writeTimer = setTimeout(() => {
    writeTimer = null;
    enqueueFlush();
  }, WRITE_DEBOUNCE_MS);
};

/**
 * Read a stored lap trace. Returns null rather than throwing when nothing is
 * stored or the file is unreadable (R6.4).
 */
export const getLapTrace = async (
  trackId: number,
  carPath: string,
  kind: LapTraceSource
): Promise<LapTraceRecord | null> => {
  await ensureReady();
  const name = fileNameOf(generateKey(trackId, carPath, kind));
  if (cache.has(name)) return cache.get(name) ?? null;
  const record = await readRecord(name);
  // A save or clear that landed while this read was in flight wins.
  if (!cache.has(name)) cache.set(name, record);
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
  cache.set(name, null);
  dirty.add(name);
  scheduleWrite();
};

/**
 * Flush any pending write asynchronously — called on app shutdown. The
 * before-quit coordinator awaits this within its deadline, so the last save
 * survives without a synchronous write racing the queue.
 */
export const flushLapTracesOnShutdown = flushPendingWrites;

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
  ready = null;
  if (writeTimer) {
    clearTimeout(writeTimer);
    writeTimer = null;
  }
  writeInFlight = null;
};
