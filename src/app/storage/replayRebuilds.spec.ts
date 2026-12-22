import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fsp from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  loadRebuildRecord,
  saveRebuildRecord,
  type ReplayRebuildRecord,
} from './replayRebuilds';

let storageDir: string;

beforeEach(async () => {
  storageDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'irdashies-rebuild-'));
});

afterEach(async () => {
  await fsp.rm(storageDir, { recursive: true, force: true });
});

const record = (
  sessionNum: number,
  lapsFound: number
): ReplayRebuildRecord => ({
  subSessionId: '123',
  sessionNums: [sessionNum],
  completedAt: sessionNum + lapsFound,
  sweepSpeed: 16,
  confirmSpeed: 2,
  coverage: [{ sessionNum, lapsFound, lapsInResults: lapsFound }],
});

describe('replayRebuilds', () => {
  it('updates scanned sessions while retaining coverage from earlier scans', async () => {
    await saveRebuildRecord(record(0, 3), storageDir);
    await saveRebuildRecord(record(0, 5), storageDir);
    await saveRebuildRecord(record(1, 2), storageDir);

    expect(await loadRebuildRecord('123', storageDir)).toMatchObject({
      sessionNums: [0, 1],
      coverage: [
        { sessionNum: 0, lapsFound: 5, lapsInResults: 5 },
        { sessionNum: 1, lapsFound: 2, lapsInResults: 2 },
      ],
    });
  });
});
