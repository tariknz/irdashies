import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import logger from '../logger';
import { isArchivableSubSessionId } from '../eventHistory';
import {
  serializeRebuild,
  stageRebuild,
  type RebuildBatch,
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

export function getRebuildDirectory(): string {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { app } = require('electron') as typeof import('electron');
  return path.join(app.getPath('userData'), 'replay-rebuilds', 'captures');
}

function getFilePath(subSessionId: string, storageDir: string): string | null {
  if (
    typeof subSessionId !== 'string' ||
    !isArchivableSubSessionId(subSessionId)
  )
    return null;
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
  storageDir = getRebuildDirectory(),
  batch?: RebuildBatch
): Promise<void> {
  const file = getFilePath(record.subSessionId, storageDir);
  if (file === null) throw new Error('Invalid rebuild event ID');
  await stageRebuild(batch, (target) =>
    serializeRebuild(
      file,
      async () => {
        target.stage(file, JSON.stringify(record));
      },
      target
    )
  );
}

export async function loadRebuildRecord(
  subSessionId: string,
  storageDir = getRebuildDirectory()
): Promise<ReplayRebuildRecord | null> {
  const filePath = getFilePath(subSessionId, storageDir);
  if (filePath === null) return null;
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
    async has(subSessionId: string): Promise<number[]> {
      const record = await loadRebuildRecord(subSessionId);
      return record?.sessionNums ?? [];
    },
  };
}
