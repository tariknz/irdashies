import syncFs, { promises as fs } from 'node:fs';
import os from 'node:os';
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
    expect(JSON.parse(await fs.readFile(file, 'utf8')).currentProfile).toBe(
      'race'
    );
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
      await storage.flushStorageWritesOnShutdown();
      expect(getStorageStatus().diskFull).toBe(false);
    } finally {
      vi.doUnmock('electron');
    }
  }
);

it.each(['EBUSY', 'EPERM'])(
  'retries a locked config after %s without losing profiles',
  async (code) => {
    const lock = Object.assign(new Error(), { code });
    vi.spyOn(syncFs, 'readFileSync').mockImplementationOnce(() => {
      throw lock;
    });
    expect(() => writeData('banner', true, file)).toThrow(lock);
    vi.spyOn(fs, 'readFile').mockRejectedValueOnce(lock);
    await expect(writeDataAsync('banner', true, file)).rejects.toThrow(lock);
    if (code === 'EBUSY') writeData('banner', true, file);
    else await writeDataAsync('banner', true, file);
    expect(JSON.parse(await fs.readFile(file, 'utf8'))).toEqual({
      profiles: ['race'],
      banner: true,
    });
  }
);

it('uses defaults during a startup lock and reads the real profile after release', async () => {
  vi.resetModules();
  vi.doMock('electron', () => ({ app: { getPath: () => dir } }));
  try {
    const { getOrCreateDefaultDashboard, getCurrentProfileId } =
      await import('./dashboards');
    const { defaultDashboard } = await import('@irdashies/types');
    await fs.writeFile(file, JSON.stringify({ currentProfile: 'race' }));
    const read = vi.spyOn(syncFs, 'readFileSync').mockImplementation(() => {
      throw Object.assign(new Error(), { code: 'EBUSY' });
    });
    expect(getOrCreateDefaultDashboard()).toBe(defaultDashboard);
    read.mockRestore();
    expect(getCurrentProfileId()).toBe('race');
  } finally {
    vi.doUnmock('electron');
  }
});

it('isolates a failed rename from a pending dashboard save', async () => {
  vi.resetModules();
  vi.doMock('electron', () => ({ app: { getPath: () => dir } }));
  try {
    const profiles = { race: { id: 'race', name: 'Original' } };
    await fs.writeFile(file, JSON.stringify({ profiles }));
    const storage = await import('./storage');
    const { renameProfile } = await import('./dashboards');
    storage.readData('profiles');
    const save = storage.writeDataAsync('dashboards', { race: {} });
    vi.spyOn(syncFs, 'writeFileSync').mockImplementationOnce(() => {
      throw Object.assign(new Error('full'), { code: 'ENOSPC' });
    });
    expect(() => renameProfile('race', 'Rejected')).toThrow('full');
    await save;
    expect(JSON.parse(await fs.readFile(file, 'utf8')).profiles).toEqual(
      profiles
    );
  } finally {
    vi.doUnmock('electron');
  }
});

it('never overwrites a configuration it could not parse', async () => {
  await fs.writeFile(file, '{unfinished');
  await expect(writeDataAsync('dashboards', {}, file)).rejects.toThrow();
  expect(() => writeData('currentProfile', 'default', file)).toThrow();
  await expect(writeDataAsync('dashboards', {}, file)).rejects.toThrow();
  expect(await fs.readFile(file, 'utf8')).toBe('{unfinished');
});
