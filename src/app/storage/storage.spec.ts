import { promises as fs } from 'node:fs';
import os from 'node:os';
import { saveConfigChange } from './configChange';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  flushStorageWritesOnShutdown,
  readData,
  writeDataAsync,
  writeData,
} from './storage';

vi.mock('electron', () => ({ app: { getPath: () => '/mock/userData' } }));
vi.mock('../logger', () => ({ default: { warn: vi.fn(), error: vi.fn() } }));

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

it('propagates failure to a settings request queued behind a dashboard rename', async () => {
  const rename = fs.rename.bind(fs);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const calls = vi
    .spyOn(fs, 'rename')
    .mockImplementationOnce(async (from, to) => {
      await gate;
      await rename(from, to);
    })
    .mockRejectedValueOnce(Object.assign(new Error(), { code: 'ENOSPC' }));
  const dashboard = writeDataAsync('dashboards', { race: 1 }, file);
  await vi.waitFor(() => expect(calls).toHaveBeenCalledOnce());
  const shortcut = saveConfigChange(() =>
    writeData('keybindings', { key: 'F8' }, file)
  );
  release();
  await dashboard;
  await expect(shortcut).rejects.toMatchObject({ code: 'ENOSPC' });
  expect(JSON.parse(await fs.readFile(file, 'utf8'))).not.toHaveProperty(
    'keybindings'
  );
});

it('orders a profile change behind a paused dashboard rename', async () => {
  const rename = fs.rename.bind(fs);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const calls = vi
    .spyOn(fs, 'rename')
    .mockImplementationOnce(async (from, to) => {
      await gate;
      await rename(from, to);
    });
  const pending = writeDataAsync('dashboards', { race: 1 }, file);
  await vi.waitFor(() => expect(calls).toHaveBeenCalledOnce());
  try {
    writeData('currentProfile', 'race', file);
    expect(readData('currentProfile', file)).toBe('race');
    expect(JSON.parse(await fs.readFile(file, 'utf8'))).toEqual({
      profiles: ['race'],
    });
  } finally {
    release();
  }
  await pending;
  await flushStorageWritesOnShutdown();
  expect(JSON.parse(await fs.readFile(file, 'utf8'))).toEqual({
    profiles: ['race'],
    dashboards: { race: 1 },
    currentProfile: 'race',
  });
});

it.each(['direct', 'queued'])(
  'clears config disk-full status after a successful %s preference write',
  async (mode) => {
    vi.resetModules();
    vi.doMock('electron', () => ({ app: { getPath: () => dir } }));
    try {
      const storage = await import('./storage');
      const { getStorageStatus } = await import('./storageStatus');
      vi.spyOn(fs, 'rename').mockRejectedValueOnce(
        Object.assign(new Error(), { code: 'ENOSPC' })
      );
      await expect(storage.writeDataAsync('dashboards', {})).rejects.toThrow();
      await storage.flushStorageWritesOnShutdown();
      expect(getStorageStatus().diskFull).toBe(true);
      if (mode === 'direct') storage.writeData('banner', false);
      else await storage.writeDataAsync('banner', false);
      expect(getStorageStatus().diskFull).toBe(false);
    } finally {
      vi.doUnmock('electron');
    }
  }
);

it('never overwrites a configuration it could not parse', async () => {
  await fs.writeFile(file, '{unfinished');
  await expect(writeDataAsync('dashboards', {}, file)).rejects.toThrow();
  expect(await fs.readFile(file, 'utf8')).toBe('{unfinished');
});
