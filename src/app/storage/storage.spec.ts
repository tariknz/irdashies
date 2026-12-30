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
      await storage.flushStorageWritesOnShutdown();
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

it('backs up the exact damaged bytes before an idle settings save', async () => {
  const bytes = Buffer.from('{unfinished');
  await fs.writeFile(file, bytes);
  readData('profiles', file);
  writeData('banner', true, file);
  await flushStorageWritesOnShutdown();
  const backup = (await fs.readdir(dir)).find((name) => name.endsWith('.bak'));
  expect(backup).toBeDefined();
  expect(await fs.readFile(path.join(dir, backup ?? ''))).toEqual(bytes);
  expect(JSON.parse(await fs.readFile(file, 'utf8'))).toEqual({ banner: true });
});

it('leaves damaged config intact when the backup fails', async () => {
  await fs.writeFile(file, '{damaged');
  const realWrite = fs.writeFile;
  vi.spyOn(fs, 'writeFile')
    .mockImplementationOnce(realWrite)
    .mockRejectedValueOnce(Object.assign(new Error(), { code: 'ENOSPC' }));
  await expect(
    saveConfigChange(() => writeData('banner', true, file))
  ).rejects.toMatchObject({ code: 'ENOSPC' });
  expect(await fs.readFile(file, 'utf8')).toBe('{damaged');
  expect(readData('banner', file)).toBeUndefined();
});

it('preserves the destination if the idle write fails after truncation', async () => {
  const realWrite = fs.writeFile;
  vi.spyOn(fs, 'writeFile').mockImplementationOnce(async (target) => {
    await realWrite(target, '{');
    throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
  });
  writeData('banner', true, file);
  await flushStorageWritesOnShutdown();
  expect(await fs.readdir(dir)).toEqual(['config.json']);
  expect(JSON.parse(await fs.readFile(file, 'utf8'))).toEqual({
    profiles: ['race'],
  });
  expect(readData('banner', file)).toBeUndefined();
});

it.each([true, false])(
  'rolls back a rejected binding without losing later edits (same key %s)',
  async (same) => {
    writeData('keybindings', 'old', file);
    await flushStorageWritesOnShutdown();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const calls = vi.spyOn(fs, 'rename').mockImplementationOnce(async () => {
      await gate;
      throw Object.assign(new Error(), { code: 'ENOSPC' });
    });
    const first = saveConfigChange(() =>
      writeData('keybindings', 'rejected', file)
    );
    await vi.waitFor(() => expect(calls).toHaveBeenCalledOnce());
    const second = writeDataAsync(same ? 'keybindings' : 'other', 'new', file);
    release();
    await expect(first).rejects.toMatchObject({ code: 'ENOSPC' });
    await second;
    expect(readData('keybindings', file)).toBe(same ? 'new' : 'old');
    await writeDataAsync('banner', true, file);
    expect(JSON.parse(await fs.readFile(file, 'utf8')).keybindings).toBe(
      same ? 'new' : 'old'
    );
  }
);

it('excludes later settings from snapshots ahead of their queue slot', async () => {
  vi.resetModules();
  vi.doMock('electron', () => ({ app: { getPath: () => dir } }));
  try {
    const storage = await import('./storage');
    storage.readData('profiles');
    const realRename = fs.rename;
    vi.spyOn(fs, 'rename')
      .mockImplementationOnce(realRename)
      .mockImplementationOnce(realRename)
      .mockRejectedValueOnce(Object.assign(new Error(), { code: 'ENOSPC' }));
    const first = storage.writeDataAsync('banner', true);
    const transition = storage.commitConfigChange((contents) => ({
      ...contents,
      currentProfile: 'race',
    }));
    const last = storage.writeDataAsync('banner', false);
    await expect(last).rejects.toMatchObject({ code: 'ENOSPC' });
    await Promise.all([first, transition]);
    expect(storage.readData('banner')).toBe(true);
    expect(JSON.parse(await fs.readFile(file, 'utf8'))).toEqual({
      profiles: ['race'],
      banner: true,
      currentProfile: 'race',
    });
  } finally {
    vi.doUnmock('electron');
  }
});

it('keeps a later rejected rename out of the sealed profile map', async () => {
  vi.resetModules();
  vi.doMock('electron', () => ({ app: { getPath: () => dir } }));
  try {
    await fs.writeFile(
      file,
      JSON.stringify({ profiles: { race: { id: 'race', name: 'Initial' } } })
    );
    const storage = await import('./storage');
    const { renameProfile } = await import('./dashboards');
    const { saveConfigChange: save } = await import('./configChange');
    const realRename = fs.rename;
    vi.spyOn(fs, 'rename')
      .mockImplementationOnce(realRename)
      .mockImplementationOnce(realRename)
      .mockRejectedValueOnce(Object.assign(new Error(), { code: 'ENOSPC' }));
    const first = save(() => renameProfile('race', 'First'));
    const transition = storage.commitConfigChange((contents) => ({
      ...contents,
      currentProfile: 'race',
    }));
    const last = save(() => renameProfile('race', 'Rejected'));
    await expect(last).rejects.toMatchObject({ code: 'ENOSPC' });
    await Promise.all([first, transition]);
    expect(JSON.parse(await fs.readFile(file, 'utf8')).profiles.race.name).toBe(
      'First'
    );
  } finally {
    vi.doUnmock('electron');
  }
});

it('never publishes a failed reset or replays it during a later save', async () => {
  vi.resetModules();
  vi.doMock('electron', () => ({ app: { getPath: () => dir } }));
  try {
    const race = { widgets: [{ id: 'custom' }] };
    await fs.writeFile(
      file,
      JSON.stringify({
        currentProfile: 'race',
        profiles: { race: { id: 'race' } },
        dashboards: { race },
      })
    );
    const { resetDashboard, getDashboard } = await import('./dashboards');
    const { onDashboardUpdated } = await import('./dashboardEvents');
    const { writeDataAsync } = await import('./storage');
    const notify = vi.fn();
    onDashboardUpdated(notify);
    vi.spyOn(fs, 'rename').mockRejectedValueOnce(
      Object.assign(new Error(), { code: 'ENOSPC' })
    );
    await expect(resetDashboard(true, 'race')).rejects.toMatchObject({
      code: 'ENOSPC',
    });
    expect(notify).not.toHaveBeenCalled();
    expect(getDashboard('race')).toEqual(race);
    await writeDataAsync('banner', true);
    expect(JSON.parse(await fs.readFile(file, 'utf8')).dashboards.race).toEqual(
      race
    );
  } finally {
    vi.doUnmock('electron');
  }
});

it.each([true, false])(
  'publishes a reset after an earlier dashboard save rolls back (full %s)',
  async (full) => {
    vi.resetModules();
    vi.doMock('electron', () => ({ app: { getPath: () => dir } }));
    try {
      const race = { widgets: [{ id: 'original', scale: 75 }] };
      await fs.writeFile(
        file,
        JSON.stringify({
          currentProfile: 'race',
          profiles: { race: { id: 'race' } },
          dashboards: { race },
        })
      );
      const { resetDashboard, getDashboard } = await import('./dashboards');
      const { onDashboardUpdated, onDashboardsSaved } =
        await import('./dashboardEvents');
      const { writeDataAsync } = await import('./storage');
      const { defaultDashboard } = await import('@irdashies/types');
      const updated = vi.fn();
      const saved = vi.fn();
      onDashboardUpdated(updated);
      onDashboardsSaved(saved);
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const rename = vi.spyOn(fs, 'rename').mockImplementationOnce(async () => {
        await gate;
        throw Object.assign(new Error(), { code: 'ENOSPC' });
      });
      const previous = writeDataAsync('dashboards', {
        race: { widgets: [{ id: 'rejected', scale: 80 }] },
      });
      await vi.waitFor(() => expect(rename).toHaveBeenCalled());
      const reset = resetDashboard(full, 'race');
      release();
      await expect(previous).rejects.toMatchObject({ code: 'ENOSPC' });
      const result = await reset;
      if (full) expect(result).toEqual(defaultDashboard);
      else
        expect(result.widgets).toMatchObject([{ id: 'original', scale: 100 }]);
      expect(getDashboard('race')).toEqual(result);
      expect(saved).toHaveBeenCalledOnce();
      expect(updated).toHaveBeenCalledExactlyOnceWith(result, undefined);
      await writeDataAsync('banner', true);
      expect(
        JSON.parse(await fs.readFile(file, 'utf8')).dashboards.race
      ).toEqual(JSON.parse(JSON.stringify(result)));
    } finally {
      vi.doUnmock('electron');
    }
  }
);

it('keeps an edit made while a reset is committing', async () => {
  vi.resetModules();
  vi.doMock('electron', () => ({ app: { getPath: () => dir } }));
  try {
    await fs.writeFile(
      file,
      JSON.stringify({
        currentProfile: 'race',
        profiles: { race: { id: 'race' } },
        dashboards: { race: { widgets: [{ id: 'custom' }] } },
      })
    );
    const { resetDashboard, getDashboard } = await import('./dashboards');
    const { writeDataAsync } = await import('./storage');
    let resume!: () => void;
    const gate = new Promise<void>((resolve) => {
      resume = resolve;
    });
    const realRename = fs.rename;
    const rename = vi
      .spyOn(fs, 'rename')
      .mockImplementationOnce(async (a, b) => {
        await gate;
        await realRename(a, b);
      });
    const reset = resetDashboard(true, 'race');
    await vi.waitFor(() => expect(rename).toHaveBeenCalled());
    const race = { widgets: [{ id: 'newer' }] };
    const edit = writeDataAsync('dashboards', { race });
    resume();
    await expect(reset).resolves.toEqual(race);
    await edit;
    expect(getDashboard('race')).toEqual(race);
    expect(JSON.parse(await fs.readFile(file, 'utf8')).dashboards.race).toEqual(
      race
    );
  } finally {
    vi.doUnmock('electron');
  }
});

it('keeps the old profile and emits nothing if switching fails', async () => {
  vi.resetModules();
  vi.doMock('electron', () => ({ app: { getPath: () => dir } }));
  try {
    await fs.writeFile(
      file,
      JSON.stringify({
        profiles: { default: { id: 'default' }, race: { id: 'race' } },
        currentProfile: 'default',
      })
    );
    const { setCurrentProfile, getCurrentProfileId } =
      await import('./dashboards');
    const { onDashboardUpdated, onBeforeProfileChange } =
      await import('./dashboardEvents');
    const storage = await import('./storage');
    const notify = vi.fn();
    onDashboardUpdated(notify);
    onBeforeProfileChange(notify);
    vi.spyOn(fs, 'rename').mockRejectedValueOnce(
      Object.assign(new Error(), { code: 'ENOSPC' })
    );
    await expect(setCurrentProfile('race')).rejects.toMatchObject({
      code: 'ENOSPC',
    });
    expect(notify).not.toHaveBeenCalled();
    expect(getCurrentProfileId()).toBe('default');
    await storage.writeDataAsync('banner', true);
    expect(JSON.parse(await fs.readFile(file, 'utf8')).currentProfile).toBe(
      'default'
    );
  } finally {
    vi.doUnmock('electron');
  }
});

it('never overwrites a configuration it could not parse', async () => {
  await fs.writeFile(file, '{unfinished');
  await expect(writeDataAsync('dashboards', {}, file)).rejects.toThrow();
  expect(await fs.readFile(file, 'utf8')).toBe('{unfinished');
});
