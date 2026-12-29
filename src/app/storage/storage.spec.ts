import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  flushStorageWritesOnShutdown,
  readData,
  writeDataAsync,
} from './storage';

vi.mock('electron', () => ({ app: { getPath: () => '/mock/userData' } }));
vi.mock('../logger', () => ({ default: { warn: vi.fn() } }));

let dir: string;
let file: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'irdashies-config-'));
  file = path.join(dir, 'config.json');
  await fs.writeFile(file, JSON.stringify({ profiles: ['race'] }));
});
afterEach(async () => {
  vi.restoreAllMocks();
  await flushStorageWritesOnShutdown();
  await fs.rm(dir, { recursive: true, force: true });
});

it('retries a transient Windows write failure and flushes the latest layout on shutdown', async () => {
  expect(readData('profiles', file)).toEqual(['race']);
  const rename = vi
    .spyOn(fs, 'rename')
    .mockRejectedValueOnce(Object.assign(new Error(), { code: 'UNKNOWN' }));
  const first = writeDataAsync('dashboards', { race: 1 }, file);
  expect(readData('dashboards', file)).toEqual({ race: 1 });
  const second = writeDataAsync('dashboards', { race: 2 }, file);
  await flushStorageWritesOnShutdown();
  expect(JSON.parse(await fs.readFile(file, 'utf8'))).toEqual({
    profiles: ['race'],
    dashboards: { race: 2 },
  });
  expect(rename).toHaveBeenCalledTimes(2);
  await Promise.all([first, second]);
});

it('preserves the last good file on permanent failure and accepts a later save', async () => {
  vi.spyOn(fs, 'rename').mockRejectedValueOnce(
    Object.assign(new Error(), { code: 'ENOSPC' })
  );
  await expect(
    writeDataAsync('dashboards', { race: 1 }, file)
  ).rejects.toMatchObject({ code: 'ENOSPC' });
  expect(await fs.readdir(dir)).toEqual(['config.json']);
  expect(JSON.parse(await fs.readFile(file, 'utf8'))).toEqual({
    profiles: ['race'],
  });
  await writeDataAsync('dashboards', { race: 2 }, file);
  expect(JSON.parse(await fs.readFile(file, 'utf8'))).toEqual({
    profiles: ['race'],
    dashboards: { race: 2 },
  });
});

it('never overwrites a configuration it could not parse', async () => {
  await fs.writeFile(file, '{unfinished');
  await expect(writeDataAsync('dashboards', {}, file)).rejects.toThrow();
  expect(await fs.readFile(file, 'utf8')).toBe('{unfinished');
});
