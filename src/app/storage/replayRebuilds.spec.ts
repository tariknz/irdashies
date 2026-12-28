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
  coverage: [{ sessionNum, lapsFound, lapsInResults: lapsFound }],
});

describe('replayRebuilds', () => {
  it('replaces previous coverage even when the new capture is shorter', async () => {
    await saveRebuildRecord(record(0, 8), storageDir);
    await saveRebuildRecord(record(1, 1), storageDir);
    expect(await loadRebuildRecord('123', storageDir)).toEqual(record(1, 1));
  });
});

it('does not report coverage for a different event under the requested filename', async () => {
  await fsp.writeFile(
    path.join(storageDir, 'rebuild-123.json'),
    JSON.stringify({ ...record(0, 5), subSessionId: '456' })
  );
  expect(await loadRebuildRecord('123', storageDir)).toBeNull();
});

it.each(['0', '-1', '01', '9007199254740992', 'a/b', 'a\\b'])(
  'rejects invalid event ID %s without changing valid coverage',
  async (subSessionId): Promise<void> => {
    const original = record(0, 8);
    await saveRebuildRecord(original, storageDir);
    await expect(
      saveRebuildRecord({ ...record(1, 2), subSessionId }, storageDir)
    ).rejects.toThrow('Invalid rebuild event ID');
    expect(await loadRebuildRecord(subSessionId, storageDir)).toBeNull();
    expect(await fsp.readdir(storageDir)).toEqual(['rebuild-123.json']);
    expect(await loadRebuildRecord('123', storageDir)).toEqual(original);
  }
);
