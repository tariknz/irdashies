import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import logger from '../logger';
import { listArchiveFiles, pruneArchiveFile } from './sessionArchiveFiles';

export interface ReplayRebuildRecord {
  subSessionId: string;
  sessionNums: number[];
  completedAt: number;
  sweepSpeed: number;
  confirmSpeed?: number;
  coverage: { sessionNum: number; lapsFound: number; lapsInResults: number }[];
}

const FILE_PREFIX = 'rebuild-';
const MAX_REBUILD_FILES = 20;

function getStorageDir(): string {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { app } = require('electron') as typeof import('electron');
  return path.join(app.getPath('userData'), 'replay-rebuilds');
}

function getFilePath(subSessionId: string, storageDir: string): string {
  return path.join(storageDir, `${FILE_PREFIX}${subSessionId}.json`);
}

const isRecord = (value: unknown): value is ReplayRebuildRecord => {
  if (!value || typeof value !== 'object') return false;
  const r = value as Record<string, unknown>;
  return (
    typeof r.subSessionId === 'string' &&
    Array.isArray(r.sessionNums) &&
    typeof r.completedAt === 'number' &&
    typeof r.sweepSpeed === 'number' &&
    (r.confirmSpeed === undefined || typeof r.confirmSpeed === 'number') &&
    Array.isArray(r.coverage)
  );
};

export async function saveRebuildRecord(
  record: ReplayRebuildRecord,
  storageDir = getStorageDir()
): Promise<void> {
  const previous = await loadRebuildRecord(record.subSessionId, storageDir);
  const coverage = new Map(
    previous?.coverage.map((item) => [item.sessionNum, item]) ?? []
  );
  for (const item of record.coverage) coverage.set(item.sessionNum, item);
  const updated: ReplayRebuildRecord = {
    ...record,
    sessionNums: [
      ...new Set([...(previous?.sessionNums ?? []), ...record.sessionNums]),
    ].sort((a, b) => a - b),
    coverage: [...coverage.values()].sort(
      (a, b) => a.sessionNum - b.sessionNum
    ),
  };
  await fsp.mkdir(storageDir, { recursive: true });

  const filePath = getFilePath(record.subSessionId, storageDir);
  const tempPath = `${filePath}.${process.pid}.tmp`;
  try {
    await fsp.writeFile(tempPath, JSON.stringify(updated), 'utf8');
    await fsp.rename(tempPath, filePath);
    logger.info(
      `[ReplayRebuilds] Saved rebuild record for ${record.subSessionId}`
    );
  } catch (err) {
    await fsp.unlink(tempPath).catch(() => undefined);
    logger.error('[ReplayRebuilds] Failed to save rebuild record:', err);
    throw err;
  }

  await pruneOldRebuildFiles(storageDir);
}

export async function loadRebuildRecord(
  subSessionId: string,
  storageDir = getStorageDir()
): Promise<ReplayRebuildRecord | null> {
  const filePath = getFilePath(subSessionId, storageDir);
  try {
    const text = await fsp.readFile(filePath, 'utf8');
    const parsed: unknown = JSON.parse(text);
    return isRecord(parsed) ? parsed : null;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      logger.warn(`[ReplayRebuilds] Failed to read rebuild record:`, err);
    }
    return null;
  }
}

async function pruneOldRebuildFiles(storageDir: string): Promise<void> {
  const files = await listArchiveFiles(
    storageDir,
    FILE_PREFIX,
    '[ReplayRebuilds]'
  );
  if (files.length <= MAX_REBUILD_FILES) return;
  const toRemove = files.slice(0, files.length - MAX_REBUILD_FILES);
  await Promise.all(
    toRemove.map((f) =>
      pruneArchiveFile(f, new Map(), new Map(), '[ReplayRebuilds]')
    )
  );
}

export function createRebuildIndex() {
  return {
    async has(subSessionId: string): Promise<boolean> {
      const record = await loadRebuildRecord(subSessionId);
      return record !== null;
    },
  };
}
