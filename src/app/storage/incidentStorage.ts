import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import {
  IncidentType,
  isSameIncident,
  type Incident,
} from '../../types/raceControl';
import { MAX_INCIDENTS_PER_SESSION } from '../eventHistory';
import logger from '../logger';
import {
  readForRebuild,
  serializeRebuild,
  writeRebuild,
} from './rebuildArchive';
import {
  createArchiveWriter,
  isArchiveFileId,
  listArchiveFiles,
  pruneArchiveFile,
  removeArchiveFile,
  type ArchiveWriter,
} from './sessionArchiveFiles';

function getStorageDir(): string {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { app } = require('electron') as typeof import('electron');
  return path.join(app.getPath('userData'), 'incidents');
}

function getFilePath(sessionId: string, storageDir: string): string {
  return path.join(storageDir, `incidents-${sessionId}.json`);
}

function getPathForLog(filePath: string): string {
  return path.basename(filePath);
}

function hasSessionId(sessionId: string): boolean {
  if (isArchiveFileId(sessionId)) return true;
  logger.warn('[IncidentStorage] Ignored operation with an invalid session ID');
  return false;
}

/**
 * Debounce window for the session-incidents write. A burst of incidents
 * (e.g. a multi-car pileup) collapses into a single write.
 */
const WRITE_DEBOUNCE_MS = 250;
interface SessionCache {
  incidents: Incident[];
  loaded: Promise<void>;
  writer: ArchiveWriter;
}

const caches = new Map<string, SessionCache>();
const removals = new Map<string, Promise<void>>();
const pendingAppends = new Set<Promise<void>>();
const beforeRemoval = new Set<(sessionId: string) => void>();

export function onIncidentArchiveRemoval(
  listener: (sessionId: string) => void
) {
  beforeRemoval.add(listener);
  return () => beforeRemoval.delete(listener);
}

function stopRebuild(sessionId: string) {
  for (const listener of beforeRemoval) listener(sessionId);
}

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

const isIncident = (value: unknown): value is Incident => {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.id === 'string' &&
    isFiniteNumber(candidate.carIdx) &&
    typeof candidate.driverName === 'string' &&
    typeof candidate.carNumber === 'string' &&
    typeof candidate.teamName === 'string' &&
    isFiniteNumber(candidate.sessionNum) &&
    isFiniteNumber(candidate.sessionTime) &&
    isFiniteNumber(candidate.lapNum) &&
    isFiniteNumber(candidate.replayFrameNum) &&
    Object.values(IncidentType).includes(candidate.type as IncidentType) &&
    isFiniteNumber(candidate.lapDistPct) &&
    isFiniteNumber(candidate.timestamp)
  );
};

async function readIncidentsFile(filePath: string): Promise<Incident[]> {
  let raw: string;
  try {
    raw = await fsp.readFile(filePath, 'utf-8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      logger.warn(
        '[IncidentStorage] Failed to read incident file:',
        getPathForLog(filePath),
        err
      );
    }
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.every(isIncident)) return parsed;
    logger.warn(
      '[IncidentStorage] Incident file has an invalid shape:',
      getPathForLog(filePath)
    );
    return [];
  } catch (err) {
    logger.warn(
      '[IncidentStorage] Failed to parse incident file:',
      getPathForLog(filePath),
      err
    );
    return [];
  }
}

async function ensureCache(filePath: string): Promise<SessionCache> {
  const removal = removals.get(filePath);
  if (removal) await Promise.allSettled([removal]);
  const cached = caches.get(filePath);
  if (cached) {
    await cached.loaded;
    return cached;
  }
  const entry: SessionCache = {
    incidents: [],
    loaded: readIncidentsFile(filePath).then((incidents) => {
      entry.incidents = incidents.slice(-MAX_INCIDENTS_PER_SESSION);
    }),
    writer: createArchiveWriter(
      filePath,
      WRITE_DEBOUNCE_MS,
      () => JSON.stringify(entry.incidents),
      '[IncidentStorage]'
    ),
  };
  caches.set(filePath, entry);
  await entry.loaded;
  return entry;
}

export async function loadIncidents(
  sessionId: string,
  storageDir = getStorageDir()
): Promise<Incident[]> {
  if (!hasSessionId(sessionId)) return [];
  const filePath = getFilePath(sessionId, storageDir);
  const entry = await ensureCache(filePath);
  return [...entry.incidents];
}

export async function listArchivedIncidentSessions(
  sessionId: string,
  storageDir = getStorageDir()
): Promise<number[]> {
  if (!hasSessionId(sessionId)) return [];
  const filePath = getFilePath(sessionId, storageDir);
  const entry = caches.get(filePath);
  if (entry) await entry.loaded;
  const incidents = entry?.incidents ?? (await readIncidentsFile(filePath));
  return [...new Set(incidents.map((incident) => incident.sessionNum))].sort(
    (a, b) => a - b
  );
}

async function appendIncidentInternal(
  sessionId: string,
  incident: Incident,
  storageDir = getStorageDir()
): Promise<void> {
  if (!hasSessionId(sessionId)) return;
  const filePath = getFilePath(sessionId, storageDir);
  const entry = await ensureCache(filePath);
  entry.incidents.push(incident);
  if (entry.incidents.length > MAX_INCIDENTS_PER_SESSION) {
    entry.incidents.splice(
      0,
      entry.incidents.length - MAX_INCIDENTS_PER_SESSION
    );
  }
  entry.writer.schedule();
}

export function appendIncident(
  sessionId: string,
  incident: Incident,
  storageDir = getStorageDir()
): Promise<void> {
  // Queue live appends behind an in-flight merge for the same archive.
  const operation = serializeRebuild(getFilePath(sessionId, storageDir), () =>
    appendIncidentInternal(sessionId, incident, storageDir)
  );
  pendingAppends.add(operation);
  return operation.finally(() => pendingAppends.delete(operation));
}

export async function mergeIncidents(
  sessionId: string,
  incidents: readonly Incident[],
  storageDir = getStorageDir()
): Promise<void> {
  if (!hasSessionId(sessionId)) return;
  const filePath = getFilePath(sessionId, storageDir);
  await serializeRebuild(filePath, async () => {
    const entry = await ensureCache(filePath);
    await entry.writer.pause();
    try {
      const disk = await readForRebuild(filePath);
      if (
        disk !== undefined &&
        (!Array.isArray(disk) || !disk.every(isIncident))
      )
        throw new Error('Invalid incident archive');
      const merged: Incident[] = disk ?? [];
      const ids = new Set(merged.map((item) => item.id));
      // Include live appends that have not reached the debounced writer.
      const pending = entry.incidents.filter((item) => !ids.has(item.id));
      if (merged.length + pending.length > MAX_INCIDENTS_PER_SESSION)
        throw new Error('Incident archive full');
      merged.push(...pending);
      const count = merged.length;
      for (const incident of incidents) {
        if (!merged.some((existing) => isSameIncident(existing, incident))) {
          if (merged.length >= MAX_INCIDENTS_PER_SESSION)
            throw new Error('Incident archive full');
          merged.push(incident);
        }
      }
      if (count === merged.length && !pending.length) return;
      await writeRebuild(filePath, merged);
      entry.incidents = merged;
    } catch (error) {
      logger.error('[IncidentStorage] Failed to merge incidents:', error);
      throw new Error('Failed to persist merged incidents', { cause: error });
    } finally {
      entry.writer.resume();
    }
  });
}

export async function clearIncidents(
  sessionId: string,
  storageDir = getStorageDir()
): Promise<void> {
  if (!hasSessionId(sessionId)) return;
  const filePath = getFilePath(sessionId, storageDir);

  stopRebuild(sessionId);
  await removeArchiveFile(filePath, caches, removals);
}

export function listSessionFiles(
  storageDir = getStorageDir()
): Promise<string[]> {
  return listArchiveFiles(storageDir, 'incidents-', '[IncidentStorage]');
}

export async function pruneOldSessions(
  retention: 'all' | 5 | 10 | 20,
  storageDir = getStorageDir()
): Promise<void> {
  if (retention === 'all') return;
  const files = await listSessionFiles(storageDir);
  const toDelete = files.slice(0, Math.max(0, files.length - retention));
  await Promise.all(
    toDelete.map((filePath) => {
      stopRebuild(path.basename(filePath, '.json').slice('incidents-'.length));
      return pruneArchiveFile(filePath, caches, removals, '[IncidentStorage]');
    })
  );
}

/**
 * Waits for appends and older writes before persisting the final snapshots.
 * The caller must postpone Electron shutdown until this promise resolves.
 */
export async function flushIncidentsOnShutdown(): Promise<void> {
  while (pendingAppends.size > 0) {
    await Promise.all([...pendingAppends]);
  }
  await Promise.all([...caches.values()].map((entry) => entry.writer.flush()));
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
  pendingAppends.clear();
}
