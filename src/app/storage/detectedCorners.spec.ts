import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DetectedCornersRecord } from '@irdashies/types';

const userData = vi.hoisted(() => ({ path: '' }));
vi.mock('electron', () => ({ app: { getPath: () => userData.path } }));
vi.mock('../logger', () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import {
  __resetDetectedCornersForTests as restart,
  flushDetectedCornersOnShutdown,
  getDetectedCorners,
  saveDetectedCorners,
} from './detectedCorners';

const record = (brakeM: number): DetectedCornersRecord => ({
  schemaVersion: 1,
  trackConfigName: 'Full',
  trackLengthM: 4000,
  laps: 3,
  corners: [{ brakeM, slowestM: brakeM + 90, laps: 3 }],
});
const file = () => path.join(userData.path, 'detectedCorners.json');

describe('detected corners storage', () => {
  beforeEach(async () => {
    userData.path = await fs.mkdtemp(path.join(tmpdir(), 'irdashies-corners-'));
    restart();
  });

  afterEach(async () => {
    await flushDetectedCornersOnShutdown();
    await fs.rm(userData.path, { recursive: true, force: true });
  });

  it('keeps one list per track and car across a restart', async () => {
    void saveDetectedCorners(1, 'gt3', record(100));
    void saveDetectedCorners(1, 'gt4', record(200));
    void saveDetectedCorners(2, 'gt3', record(300));
    await flushDetectedCornersOnShutdown();
    restart();

    expect(await getDetectedCorners(1, 'gt3')).toEqual(record(100));
    expect(await getDetectedCorners(1, 'gt4')).toEqual(record(200));
    expect(await getDetectedCorners(2, 'gt3')).toEqual(record(300));
    expect(await getDetectedCorners(2, 'gt4')).toBeNull();
  });

  it('starts empty from a file it cannot parse, and saves over it', async () => {
    await fs.writeFile(file(), '{ not json');
    expect(await getDetectedCorners(1, 'gt3')).toBeNull();

    await saveDetectedCorners(1, 'gt3', record(100));
    restart();
    expect(await getDetectedCorners(1, 'gt3')).toEqual(record(100));
  });

  it('never saves over a file it could not read, and reads it later', async () => {
    // A folder in its place fails to read as a locked file does.
    await fs.mkdir(file());
    const early = saveDetectedCorners(2, 'gt3', record(300));
    await expect(early).rejects.toThrow();
    await expect(getDetectedCorners(1, 'gt3')).rejects.toThrow();

    await fs.rmdir(file());
    await fs.writeFile(file(), JSON.stringify({ '1:gt3': record(100) }));
    expect(await getDetectedCorners(1, 'gt3')).toEqual(record(100));
    await saveDetectedCorners(2, 'gt3', record(300));
    restart();
    expect(await getDetectedCorners(1, 'gt3')).toEqual(record(100));
  });

  it('skips a damaged list and keeps the others', async () => {
    await fs.writeFile(
      file(),
      JSON.stringify({ '1:gt3': { corners: 'x' }, '2:gt3': record(300) })
    );
    expect(await getDetectedCorners(1, 'gt3')).toBeNull();
    expect(await getDetectedCorners(2, 'gt3')).toEqual(record(300));
  });

  it('drops the least recently saved list past the cap', async () => {
    await fs.writeFile(
      file(),
      JSON.stringify(
        Object.fromEntries(
          Array.from({ length: 200 }, (_, i) => [`${i + 1}:gt3`, record(i)])
        )
      )
    );
    await saveDetectedCorners(1, 'gt3', record(7));
    await saveDetectedCorners(500, 'gt3', record(8));

    expect(await getDetectedCorners(1, 'gt3')).toEqual(record(7));
    expect(await getDetectedCorners(2, 'gt3')).toBeNull();
    expect(await getDetectedCorners(3, 'gt3')).not.toBeNull();
  });
});
