import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import logger from '../logger';
import {
  readForRebuild,
  serializeRebuild,
  writeRebuild,
} from './rebuildArchive';

export interface ReplayRebuildRecord {
  subSessionId: string;
  sessionNums: number[];
  completedAt: number;
  sweepSpeed: number;
  confirmSpeed?: number;
  coverage: { sessionNum: number; lapsFound: number; lapsInResults: number }[];
}

const FILE_PREFIX = 'rebuild-';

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
    r.sessionNums.every(Number.isSafeInteger) &&
    typeof r.completedAt === 'number' &&
    typeof r.sweepSpeed === 'number' &&
    (r.confirmSpeed === undefined || typeof r.confirmSpeed === 'number') &&
    Array.isArray(r.coverage) &&
    r.coverage.every(
      (item) =>
        item &&
        Number.isSafeInteger(item.sessionNum) &&
        Number.isFinite(item.lapsFound) &&
        Number.isFinite(item.lapsInResults)
    )
  );
};

export async function saveRebuildRecord(
  record: ReplayRebuildRecord,
  storageDir = getStorageDir()
): Promise<void> {
  const file = getFilePath(record.subSessionId, storageDir);
  await serializeRebuild(file, async () => {
    const previous = await readForRebuild(file);
    if (
      previous !== undefined &&
      (!isRecord(previous) || previous.subSessionId !== record.subSessionId)
    )
      throw new Error('Invalid rebuild record');
    const coverage = new Map(
      previous?.coverage.map((item) => [item.sessionNum, item]) ?? []
    );
    for (const item of record.coverage) {
      const old = coverage.get(item.sessionNum);
      coverage.set(item.sessionNum, {
        ...item,
        lapsFound: Math.max(item.lapsFound, old?.lapsFound ?? 0),
        lapsInResults: Math.max(item.lapsInResults, old?.lapsInResults ?? 0),
      });
    }
    const updated: ReplayRebuildRecord = {
      ...record,
      sessionNums: [
        ...new Set([...(previous?.sessionNums ?? []), ...record.sessionNums]),
      ].sort((a, b) => a - b),
      coverage: [...coverage.values()].sort(
        (a, b) => a.sessionNum - b.sessionNum
      ),
    };
    await writeRebuild(file, updated);
  });
}

export async function loadRebuildRecord(
  subSessionId: string,
  storageDir = getStorageDir()
): Promise<ReplayRebuildRecord | null> {
  const filePath = getFilePath(subSessionId, storageDir);
  try {
    const text = await fsp.readFile(filePath, 'utf8');
    const parsed: unknown = JSON.parse(text);
    return isRecord(parsed) && parsed.subSessionId === subSessionId
      ? parsed
      : null;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      logger.warn(`[ReplayRebuilds] Failed to read rebuild record:`, err);
    }
    return null;
  }
}

export function createRebuildIndex() {
  return {
    async has(subSessionId: string): Promise<boolean> {
      const record = await loadRebuildRecord(subSessionId);
      return record !== null;
    },
  };
}
