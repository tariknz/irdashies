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

it.each(['race', 'default'])(
  'does not replay a failed profile deletion during an unrelated save (active %s)',
  async (currentProfile) => {
    vi.resetModules();
    vi.doMock('electron', () => ({ app: { getPath: () => dir } }));
    try {
      const initial = {
        profiles: { default: { id: 'default' }, race: { id: 'race' } },
        dashboards: {
          default: { widgets: [] },
          race: { widgets: [{ id: 'fuel' }] },
        },
        currentProfile,
      };
      await fs.writeFile(file, JSON.stringify(initial));
      const { deleteProfile, getCurrentProfileId } =
        await import('./dashboards');
      const { onBeforeProfileChange } = await import('./dashboardEvents');
      const before = vi.fn(() => getCurrentProfileId());
      onBeforeProfileChange(before);
      const storage = await import('./storage');
      vi.spyOn(fs, 'rename').mockRejectedValueOnce(
        Object.assign(new Error(), { code: 'ENOSPC' })
      );
      await expect(deleteProfile('race')).rejects.toMatchObject({
        code: 'ENOSPC',
      });
      expect(before).not.toHaveBeenCalled();
      expect(storage.readData('profiles')).toEqual(initial.profiles);
      expect(storage.readData('dashboards')).toEqual(initial.dashboards);
      expect(storage.readData('currentProfile')).toBe(currentProfile);
      await storage.writeDataAsync('showProfileBanner', false);
      expect(JSON.parse(await fs.readFile(file, 'utf8'))).toEqual({
        ...initial,
        showProfileBanner: false,
      });
      await Promise.all([
        deleteProfile('race'),
        storage.writeDataAsync('showProfileBanner', true),
      ]);
      expect(before.mock.results.map((r) => r.value)).toEqual(
        currentProfile === 'race' ? ['race'] : []
      );
      expect(JSON.parse(await fs.readFile(file, 'utf8'))).toEqual({
        profiles: { default: initial.profiles.default },
        dashboards: { default: initial.dashboards.default },
        currentProfile: 'default',
        showProfileBanner: true,
      });
    } finally {
      vi.doUnmock('electron');
    }
  }
);

it('drains a second queued change accepted during shutdown', async () => {
  readData('profiles', file);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const rename = fs.rename.bind(fs);
  const calls = vi
    .spyOn(fs, 'rename')
    .mockImplementationOnce(async (from, to) => {
      await gate;
      await rename(from, to);
    });
  const first = saveConfigChange(() => writeData('a', 1, file));
  await vi.waitFor(() => expect(calls).toHaveBeenCalledOnce());
  const draining = flushStorageWritesOnShutdown();
  let saved = false;
  const second = saveConfigChange(() => writeData('b', 2, file)).then(() => {
    saved = true;
  });
  release();
  await draining;
  const completed = saved;
  await Promise.all([first, second]);
  expect(completed).toBe(true);
});

it.each([
  ['race', 'practice', 'practice'],
  ['practice', 'race', 'default'],
])(
  'handles a switch from %s to %s while deleting race',
  async (initial, target, expected) => {
    vi.resetModules();
    vi.doMock('electron', () => ({ app: { getPath: () => dir } }));
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    try {
      await fs.writeFile(
        file,
        JSON.stringify({
          profiles: {
            default: { id: 'default' },
            race: { id: 'race' },
            practice: { id: 'practice' },
          },
          dashboards: {
            default: { widgets: [] },
            race: { widgets: [] },
            practice: { widgets: [] },
          },
          currentProfile: initial,
        })
      );
      const { deleteProfile, setCurrentProfile, getCurrentProfileId } =
        await import('./dashboards');
      const { onDashboardUpdated, onBeforeProfileChange } =
        await import('./dashboardEvents');
      const updated = vi.fn();
      onDashboardUpdated(updated);
      const { saveConfigChange } = await import('./configChange');
      const rename = fs.rename.bind(fs);
      const calls = vi
        .spyOn(fs, 'rename')
        .mockImplementationOnce(async (from, to) => {
          await gate;
          await rename(from, to);
        });
      const deleting = deleteProfile('race');
      await vi.waitFor(() => expect(calls).toHaveBeenCalledOnce());
      const switching = saveConfigChange(() => setCurrentProfile(target, true));
      // A placement change during the pending rename must still flush against race.
      const placement = vi.fn(() => getCurrentProfileId());
      onBeforeProfileChange(placement);
      release();
      await Promise.all([deleting, switching]);
      expect(getCurrentProfileId()).toBe(expected);
      expect(placement.mock.results.map((r) => r.value)).toEqual(
        expected === 'default' ? ['race'] : []
      );
      expect(updated).toHaveBeenCalledTimes(expected === 'default' ? 1 : 0);
      const disk = JSON.parse(await fs.readFile(file, 'utf8'));
      expect(disk.currentProfile).toBe(expected);
      expect(disk.dashboards).not.toHaveProperty('race');
    } finally {
      release();
      vi.doUnmock('electron');
    }
  }
);

it('never overwrites a configuration it could not parse', async () => {
  await fs.writeFile(file, '{unfinished');
  await expect(writeDataAsync('dashboards', {}, file)).rejects.toThrow();
  expect(await fs.readFile(file, 'utf8')).toBe('{unfinished');
});
