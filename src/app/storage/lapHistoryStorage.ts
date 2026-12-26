import {
  readForRebuild,
  serializeRebuild,
  writeRebuild,
} from './rebuildArchive';
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import type { LapHistorySnapshot } from '@irdashies/types';
import { copySnapshot, MAX_HISTORY_SESSIONS } from '../eventHistory';
import logger from '../logger';
import {
  createArchiveWriter,
  isArchiveFileId,
  listArchiveFiles,
  pruneArchiveFile,
  removeArchiveFile,
  type ArchiveWriter,
} from './sessionArchiveFiles';

/**
 * Persisted lap history for one event (one SubSessionID), with one entry per
 * session: practice, qualifying, race and so on. Each entry is a
 * LapHistorySnapshot written as-is, keyed by its SessionNum.
 *
 * Cap (R6.3): LAP_HISTORY_CAPACITY crossings per car per session, and at most
 * MAX_SESSIONS_PER_FILE sessions per file. An event has
 * SessionInfo.Sessions.length sessions, far below the cap. Past the cap the
 * lowest session numbers are dropped on save.
 */
export interface PersistedLapHistory {
  schema: 2;
  sessions: Record<string, LapHistorySnapshot>;
}

/** Schema 1 held a single session. Read-only: migrated on load. */
interface LegacyPersistedLapHistory {
  schema: 1;
  history: LapHistorySnapshot;
}

const SCHEMA_VERSION = 2;
const LEGACY_SCHEMA_VERSION = 1;

export const MAX_SESSIONS_PER_FILE = MAX_HISTORY_SESSIONS;

function getStorageDir(): string {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { app } = require('electron') as typeof import('electron');
  return path.join(app.getPath('userData'), 'lap-history');
}

function getFilePath(sessionId: string, storageDir: string): string {
  return path.join(storageDir, `lap-history-${sessionId}.json`);
}

function getPathForLog(filePath: string): string {
  return path.basename(filePath);
}

function hasSessionId(sessionId: string): boolean {
  if (isArchiveFileId(sessionId)) return true;
  logger.warn(
    '[LapHistoryStorage] Ignored operation with an invalid session ID'
  );
  return false;
}

/**
 * Debounce window for the lap-history write. Longer than the project default
 * (R6.2) because the payload is the whole field's history and crossings arrive
 * roughly once a second. Worst case loss on a hard kill is a few crossings.
 */
const WRITE_DEBOUNCE_MS = 2_000;

/** Retention: the current race plus one previous race. Older files are pruned. */
const PREVIOUS_SESSIONS_KEPT = 1;

interface SessionCache {
  /**
   * Live snapshot and the session it was saved for. Serialised at write time,
   * never copied per crossing. Skipped once its buffers move to another
   * session; the runtime seals a session before that happens.
   */
  live: LapHistorySnapshot | null;
  liveSessionNum: number | null;
  /** Finished sessions, as copies that no longer change. Keyed by SessionNum. */
  sealed: Map<number, LapHistorySnapshot>;
  /** Merges the sessions already on disk. Writes wait for it. */
  loaded: Promise<void>;
  writer: ArchiveWriter;
}

const caches = new Map<string, SessionCache>();
const removals = new Map<string, Promise<void>>();
const pendingSaves = new Set<Promise<void>>();

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

const isNumberArray = (value: unknown, length: number): boolean =>
  Array.isArray(value) &&
  value.length === length &&
  value.every(isFiniteNumber);

const isLapHistorySnapshot = (value: unknown): value is LapHistorySnapshot => {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  if (!isFiniteNumber(candidate.carCount) || candidate.carCount <= 0) {
    return false;
  }
  if (!isFiniteNumber(candidate.capacity) || candidate.capacity <= 0) {
    return false;
  }
  if (candidate.sessionNum !== null && !isFiniteNumber(candidate.sessionNum)) {
    return false;
  }
  const slots = candidate.carCount * candidate.capacity;
  if (
    !isNumberArray(candidate.count, candidate.carCount) ||
    !isNumberArray(candidate.start, candidate.carCount) ||
    !isNumberArray(candidate.lap, slots) ||
    !isNumberArray(candidate.sessionTime, slots) ||
    !isNumberArray(candidate.classPosition, slots) ||
    !isNumberArray(candidate.flags, slots) ||
    (candidate.position !== undefined &&
      !isNumberArray(candidate.position, slots)) ||
    (candidate.dropped !== undefined &&
      !isNumberArray(candidate.dropped, candidate.carCount))
  ) {
    return false;
  }

  // Ring indices decide which slots are read. A bad pair repeats crossings or
  // reads another car's slots, so reject the file rather than decode it.
  return isRingIndexed(
    candidate.count as number[],
    candidate.start as number[],
    candidate.capacity
  );
};

const isRingIndexed = (
  count: readonly number[],
  start: readonly number[],
  capacity: number
): boolean => {
  for (let i = 0; i < count.length; i += 1) {
    if (!Number.isInteger(count[i]) || count[i] < 0 || count[i] > capacity) {
      return false;
    }
    if (!Number.isInteger(start[i]) || start[i] < 0 || start[i] >= capacity) {
      return false;
    }
  }
  return true;
};

const isSessionKey = (key: string): boolean =>
  /^(0|[1-9][0-9]{0,3})$/.test(key);

/**
 * Validates a parsed file and migrates schema 1 to schema 2. Invalid sessions
 * are dropped with a warning (R8.3). Returns null when nothing usable is left.
 */
export function migrateLapHistoryFile(
  value: unknown,
  fileName: string,
  strict = false
): PersistedLapHistory | null {
  if (!value || typeof value !== 'object') return null;
  const candidate = value as Record<string, unknown>;

  if (candidate.schema === LEGACY_SCHEMA_VERSION) {
    const { history } = candidate as Partial<LegacyPersistedLapHistory>;
    if (
      !isLapHistorySnapshot(history) ||
      history.sessionNum === null ||
      !isSessionKey(String(history.sessionNum))
    ) {
      logger.warn(
        '[LapHistoryStorage] Dropped a schema 1 file with an invalid shape:',
        fileName
      );
      return null;
    }
    return {
      schema: SCHEMA_VERSION,
      sessions: { [String(history.sessionNum)]: history },
    };
  }

  if (
    candidate.schema !== SCHEMA_VERSION ||
    !candidate.sessions ||
    typeof candidate.sessions !== 'object' ||
    Array.isArray(candidate.sessions)
  ) {
    return null;
  }

  const sessions: Record<string, LapHistorySnapshot> = {};
  for (const [key, history] of Object.entries(candidate.sessions)) {
    if (
      isSessionKey(key) &&
      isLapHistorySnapshot(history) &&
      history.sessionNum === Number(key)
    ) {
      sessions[key] = history;
    } else {
      if (strict) return null;
      logger.warn(
        `[LapHistoryStorage] Dropped session ${key} with an invalid shape:`,
        fileName
      );
    }
  }
  return Object.keys(sessions).length > 0
    ? { schema: SCHEMA_VERSION, sessions }
    : null;
}

const hasCrossings = (snapshot: LapHistorySnapshot): boolean =>
  snapshot.count.some((count) => count > 0);

/** Builds the file body. Keeps the newest sessions when over the cap. */
export function serializeLapHistory(
  sessions: ReadonlyMap<number, LapHistorySnapshot>
): PersistedLapHistory {
  const kept = [...sessions.keys()]
    .sort((a, b) => b - a)
    .slice(0, MAX_SESSIONS_PER_FILE)
    .sort((a, b) => a - b);
  const out: Record<string, LapHistorySnapshot> = {};
  for (const sessionNum of kept) {
    const history = sessions.get(sessionNum);
    if (history) out[String(sessionNum)] = history;
  }
  return { schema: SCHEMA_VERSION, sessions: out };
}

/** The snapshot exposes its buffers read-only; writers hold the real arrays. */
const writable = (values: readonly number[]): number[] => values as number[];

function copyInto(
  target: readonly number[],
  source: readonly number[] | undefined,
  length: number
): void {
  const out = writable(target);
  out.length = length;
  for (let i = 0; i < length; i += 1) out[i] = source?.[i] ?? 0;
}

/**
 * Copies the stored crossings for the target's session into its preallocated
 * buffers, extending them in place if the archive has more car slots.
 * Per-car ring capacity must match so the stored indices stay valid.
 */
export function rehydrateLapHistory(
  stored: PersistedLapHistory,
  target: LapHistorySnapshot
): boolean {
  if (target.sessionNum === null) return false;
  const history = stored.sessions[String(target.sessionNum)];
  if (!history) return false;
  if (history.capacity !== target.capacity) {
    logger.warn(
      `[LapHistoryStorage] Ignored history sized ${history.carCount}x${history.capacity}; target holds ${target.carCount}x${target.capacity}`
    );
    return false;
  }
  const cars = Math.max(history.carCount, target.carCount);
  const slots = cars * target.capacity;
  copyInto(target.count, history.count, cars);
  copyInto(target.start, history.start, cars);
  copyInto(target.lap, history.lap, slots);
  copyInto(target.sessionTime, history.sessionTime, slots);
  copyInto(target.classPosition, history.classPosition, slots);
  copyInto(target.flags, history.flags, slots);
  if (target.dropped) {
    // History saved before this was recorded: a ring that has moved its
    // start on has overwritten crossings.
    copyInto(
      target.dropped,
      history.dropped ??
        history.count.map((count, carIdx) =>
          count >= history.capacity && history.start[carIdx] !== 0 ? 1 : 0
        ),
      cars
    );
  }
  if (history.position || target.position) {
    target.position ??= [];
    copyInto(target.position, history.position, slots);
  }
  target.carCount = cars;
  target.sessionNum = history.sessionNum;
  return true;
}

async function readLapHistoryFile(
  filePath: string
): Promise<PersistedLapHistory | null> {
  let raw: string;
  try {
    raw = await fsp.readFile(filePath, 'utf-8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      logger.warn(
        '[LapHistoryStorage] Failed to read lap history file:',
        getPathForLog(filePath),
        err
      );
    }
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    const migrated = migrateLapHistoryFile(parsed, getPathForLog(filePath));
    if (migrated) return migrated;
    logger.warn(
      '[LapHistoryStorage] Lap history file has an invalid shape:',
      getPathForLog(filePath)
    );
    return null;
  } catch (err) {
    logger.warn(
      '[LapHistoryStorage] Failed to parse lap history file:',
      getPathForLog(filePath),
      err
    );
    return null;
  }
}

async function serializeSession(entry: SessionCache): Promise<string | null> {
  await entry.loaded;
  const sessions = new Map(entry.sealed);
  const live = entry.live;
  if (
    live &&
    entry.liveSessionNum !== null &&
    live.sessionNum === entry.liveSessionNum &&
    hasCrossings(live)
  ) {
    sessions.set(entry.liveSessionNum, live);
  }
  if (sessions.size === 0) return null;
  // Stringify now: the live snapshot keeps mutating during the write.
  return JSON.stringify(serializeLapHistory(sessions));
}

async function ensureCache(filePath: string): Promise<SessionCache> {
  const removal = removals.get(filePath);
  if (removal) await Promise.allSettled([removal]);
  const cached = caches.get(filePath);
  if (cached) return cached;
  const entry: SessionCache = {
    live: null,
    liveSessionNum: null,
    sealed: new Map(),
    loaded: Promise.resolve(),
    writer: createArchiveWriter(
      filePath,
      WRITE_DEBOUNCE_MS,
      () => serializeSession(entry),
      '[LapHistoryStorage]'
    ),
  };
  // Sessions already in memory are newer than the file.
  entry.loaded = readLapHistoryFile(filePath).then((stored) => {
    for (const [key, history] of Object.entries(stored?.sessions ?? {})) {
      const sessionNum = Number(key);
      if (!entry.sealed.has(sessionNum)) entry.sealed.set(sessionNum, history);
    }
  });
  caches.set(filePath, entry);
  return entry;
}

/** Every stored session of an event. Pending writes land first. */
export async function loadLapHistory(
  sessionId: string,
  storageDir = getStorageDir()
): Promise<PersistedLapHistory | null> {
  if (!hasSessionId(sessionId)) return null;
  const filePath = getFilePath(sessionId, storageDir);
  const entry = caches.get(filePath);
  if (entry) await entry.writer.flush();
  return readLapHistoryFile(filePath);
}

/** One stored session of an event, or null when it was not recorded. */
export async function loadArchivedLapHistory(
  sessionId: string,
  sessionNum: number,
  storageDir = getStorageDir()
): Promise<LapHistorySnapshot | null> {
  const stored = await loadLapHistory(sessionId, storageDir);
  return stored?.sessions[String(sessionNum)] ?? null;
}

/** Session numbers stored for an event, lowest first. */
export async function listArchivedLapHistorySessions(
  sessionId: string,
  storageDir = getStorageDir()
): Promise<number[]> {
  const stored = await loadLapHistory(sessionId, storageDir);
  return Object.keys(stored?.sessions ?? {})
    .map(Number)
    .sort((a, b) => a - b);
}

async function saveLapHistoryInternal(
  sessionId: string,
  snapshot: LapHistorySnapshot,
  storageDir: string,
  seal: boolean
): Promise<void> {
  if (!hasSessionId(sessionId)) return;
  const sessionNum = snapshot.sessionNum;
  if (sessionNum === null) return;
  // Copy before any await: the caller resets these buffers straight after.
  const sealed = seal ? copySnapshot(snapshot) : null;
  const filePath = getFilePath(sessionId, storageDir);
  const entry = await ensureCache(filePath);
  if (sealed) {
    entry.sealed.set(sessionNum, sealed);
    if (entry.liveSessionNum === sessionNum) {
      entry.live = null;
      entry.liveSessionNum = null;
    }
  } else {
    entry.live = snapshot;
    entry.liveSessionNum = sessionNum;
  }
  entry.writer.schedule();
}

const trackSave = (operation: Promise<void>): Promise<void> => {
  pendingSaves.add(operation);
  return operation.finally(() => pendingSaves.delete(operation));
};

/**
 * Debounced save of the session being recorded, under its SessionNum. The
 * snapshot is serialised when the write fires, not here.
 */
export function saveLapHistory(
  sessionId: string,
  snapshot: LapHistorySnapshot,
  storageDir = getStorageDir()
): Promise<void> {
  return trackSave(
    saveLapHistoryInternal(sessionId, snapshot, storageDir, false)
  );
}

/**
 * Copies a session's crossings now, before the processor reuses its buffers
 * for the next session or a disconnect. Written with the next debounced save.
 */
export function sealLapHistorySession(
  sessionId: string,
  snapshot: LapHistorySnapshot,
  storageDir = getStorageDir()
): Promise<void> {
  return trackSave(
    saveLapHistoryInternal(sessionId, snapshot, storageDir, true)
  );
}

export async function clearLapHistory(
  sessionId: string,
  storageDir = getStorageDir()
): Promise<void> {
  if (!hasSessionId(sessionId)) return;
  const filePath = getFilePath(sessionId, storageDir);

  await removeArchiveFile(filePath, caches, removals);
}

export function listSessionFiles(
  storageDir = getStorageDir()
): Promise<string[]> {
  return listArchiveFiles(storageDir, 'lap-history-', '[LapHistoryStorage]');
}

/**
 * Keeps the current race plus one previous race and deletes the rest. The
 * current session is never a prune candidate, so this is safe to call before
 * its first write has landed.
 */
export async function pruneOldSessions(
  currentSessionId: string,
  storageDir = getStorageDir()
): Promise<void> {
  if (!hasSessionId(currentSessionId)) return;
  const currentFilePath = getFilePath(currentSessionId, storageDir);
  const files = (await listSessionFiles(storageDir)).filter(
    (f) => f !== currentFilePath
  );
  const toDelete = files.slice(
    0,
    Math.max(0, files.length - PREVIOUS_SESSIONS_KEPT)
  );
  for (const filePath of toDelete) {
    await pruneArchiveFile(filePath, caches, removals, '[LapHistoryStorage]');
  }
}

/**
 * Waits for saves and older writes before persisting the final snapshots.
 * The caller must postpone Electron shutdown until this promise resolves.
 */
export async function flushLapHistoryOnShutdown(): Promise<void> {
  while (pendingSaves.size > 0) {
    await Promise.all([...pendingSaves]);
  }
  await Promise.all(
    [...caches.values()].map((entry) => {
      if (entry.live) entry.writer.schedule();
      return entry.writer.flush();
    })
  );
  await Promise.allSettled(removals.values());
}

/**
 * Test-only: forces any scheduled/in-flight write to complete so specs can
 * assert on-disk state without depending on the real debounce delay.
 */
export async function __awaitPendingWrite(): Promise<void> {
  await Promise.all([...caches.values()].map((entry) => entry.writer.flush()));
}

/** Test-only: resets module state between specs. */
export function __resetForTests(): void {
  for (const entry of caches.values()) {
    void entry.writer.pause();
  }
  caches.clear();
  removals.clear();
  pendingSaves.clear();
}

// Rebuilds fill holes in a car's ring. Never feed them through the live
// append path, which overwrites the oldest crossing when the ring is full.
function addCrossings(saved: LapHistorySnapshot, scan: LapHistorySnapshot) {
  if (saved.capacity !== scan.capacity || saved.carCount !== scan.carCount)
    throw new Error('Incompatible lap history layout');
  const result = copySnapshot(saved);
  if (saved.dropped || scan.dropped)
    result.dropped = saved.count.map(
      (count, car) =>
        saved.dropped?.[car] ??
        (count >= saved.capacity && saved.start[car] !== 0 ? 1 : 0)
    );
  const { capacity } = saved;
  let changed = false;
  for (let car = 0; car < saved.carCount; car++) {
    if (scan.dropped?.[car] && result.dropped && !result.dropped[car]) {
      writable(result.dropped)[car] = 1;
      changed = true;
    }
    if (!scan.count[car]) continue;
    const slots = (source: LapHistorySnapshot) =>
      Array.from({ length: source.count[car] }, (_, i) => ({
        source,
        index: car * capacity + ((source.start[car] + i) % capacity),
      }));
    const crossings = slots(saved);
    const laps = new Set(crossings.map(({ index }) => saved.lap[index]));
    for (const slot of slots(scan)) {
      const lap = scan.lap[slot.index];
      if (laps.has(lap)) continue;
      laps.add(lap);
      crossings.push(slot);
    }
    if (crossings.length === saved.count[car]) continue;
    if (crossings.length > capacity) throw new Error('Lap history full');
    changed = true;
    if (scan.position && !result.position)
      result.position = new Array<number>(saved.lap.length).fill(0);
    crossings.sort(
      (a, b) => a.source.sessionTime[a.index] - b.source.sessionTime[b.index]
    );
    writable(result.count)[car] = crossings.length;
    crossings.forEach(({ source, index }, i) => {
      const target = car * capacity + ((saved.start[car] + i) % capacity);
      for (const field of [
        'lap',
        'sessionTime',
        'classPosition',
        'flags',
        'position',
      ] as const) {
        const values = result[field];
        if (values) writable(values)[target] = source[field]?.[index] ?? 0;
      }
    });
  }
  return changed ? result : saved;
}

export async function mergeLapHistory(
  sessionId: string,
  scan: LapHistorySnapshot,
  storageDir = getStorageDir()
) {
  if (
    !isArchiveFileId(sessionId) ||
    !isLapHistorySnapshot(scan) ||
    scan.sessionNum === null ||
    !isSessionKey(String(scan.sessionNum))
  )
    throw new Error('Invalid rebuild lap history');
  if (!hasCrossings(scan)) return;
  const num = scan.sessionNum;
  const file = getFilePath(sessionId, storageDir);
  await serializeRebuild(file, async () => {
    const entry = await ensureCache(file);
    await entry.loaded;
    await entry.writer.flush();
    await entry.writer.pause();
    try {
      if (entry.live || entry.writer.isDirty())
        throw new Error('Lap history still being recorded');
      const raw = await readForRebuild(file);
      const stored: PersistedLapHistory | null =
        raw === undefined
          ? { schema: 2, sessions: {} }
          : migrateLapHistoryFile(raw, path.basename(file), true);
      if (!stored) throw new Error('Invalid lap archive');
      if (entry.writer.isDirty())
        throw new Error('Lap history changed during rebuild');
      const priorSeal = entry.sealed.get(num);
      const saved = stored.sessions[num];
      const merged = saved ? addCrossings(saved, scan) : copySnapshot(scan);
      if (merged === saved) return;
      stored.sessions[num] = merged;
      if (Object.keys(stored.sessions).length > MAX_SESSIONS_PER_FILE)
        throw new Error('Lap session archive full');
      await writeRebuild(file, stored);
      // A live seal can arrive while the atomic rename is pending. Keep
      // its values and add only missing crossings to its queued write.
      const latest = entry.sealed.get(num);
      entry.sealed.set(
        num,
        latest && latest !== priorSeal ? addCrossings(latest, merged) : merged
      );
    } finally {
      entry.writer.resume();
    }
  });
}
