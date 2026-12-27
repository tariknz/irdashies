import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let folder: string;
vi.mock('electron', () => ({ app: { getPath: () => folder } }));
vi.mock('../logger', () => ({ default: { warn: vi.fn() } }));

beforeEach(async () => {
  vi.resetModules();
  vi.stubEnv('IRDASHIES_SHARE_PIT_TIMINGS', undefined);
  folder = await mkdtemp(join(tmpdir(), 'pit-consent-'));
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(folder, { recursive: true, force: true });
});

it.each(['{', '[]', 'null'])(
  'retries unreadable preferences (%s) without assuming consent',
  async (text) => {
    const { getPitTimingSharing } = await import('./analytics');
    const file = join(folder, 'config.json');
    expect(await getPitTimingSharing()).toBe(true);
    await writeFile(file, text);
    await expect(getPitTimingSharing()).rejects.toThrow();
    await writeFile(file, JSON.stringify({ sharePitTimings: false }));
    expect(await getPitTimingSharing()).toBe(false);
  }
);
