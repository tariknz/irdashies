import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { League, ProfileLeague } from '@irdashies/types';

const state = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  listeners: new Map<string, (...args: unknown[]) => unknown>(),
  destroyed: new Map<number, () => void>(),
  dashboardListeners: new Set<() => void>(),
  send: vi.fn(),
  currentProfile: 'a',
  profiles: new Map<string, ProfileLeague | undefined>(),
  leagues: [] as League[],
  legacy: undefined as ProfileLeague | undefined,
  setLeagueSettings: vi.fn(),
  saveLeagueLibrary: vi.fn(),
  saveProfileLeague: vi.fn(),
}));

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, handler: (...args: unknown[]) => unknown) =>
      state.handlers.set(channel, handler),
    removeHandler: (channel: string) => state.handlers.delete(channel),
    on: (channel: string, listener: (...args: unknown[]) => unknown) =>
      state.listeners.set(channel, listener),
    removeListener: (channel: string) => state.listeners.delete(channel),
  },
  BrowserWindow: {
    getAllWindows: () => [
      { isDestroyed: () => false, webContents: { id: 1, send: state.send } },
    ],
  },
  dialog: { showSaveDialog: vi.fn() },
}));

vi.mock('./defineBridge', () => ({
  defineRendererSubscriptionBridge: () => ({
    registry: { has: () => true },
    dispose: vi.fn(),
  }),
}));

vi.mock('../storage/leagueSettings', () => ({
  getLeagueLibrary: () => state.leagues,
  saveLeagueLibrary: state.saveLeagueLibrary,
  peekLegacyLeagueSelection: () => state.legacy,
  clearLegacyLeagueSelection: () => {
    state.legacy = undefined;
  },
}));

vi.mock('../storage/dashboards', () => ({
  getCurrentProfileId: () => state.currentProfile,
  getProfileLeague: (id: string) => state.profiles.get(id),
  saveProfileLeague: state.saveProfileLeague,
}));

vi.mock('../storage/dashboardEvents', () => ({
  onDashboardUpdated: (listener: () => void) => {
    state.dashboardListeners.add(listener);
    return () => state.dashboardListeners.delete(listener);
  },
}));

vi.mock('../league/leagueRuntime', () => ({
  setLeagueSettings: state.setLeagueSettings,
}));

vi.mock('../logger', () => ({ default: { warn: vi.fn() } }));

import { drainLeagueSaves, setupLeagueBridge } from './leagueBridge';

const fromWindow = (id = 1) => ({
  sender: {
    id,
    once: (_event: string, listener: () => void) =>
      state.destroyed.set(id, listener),
  },
});

const league = (id: string): League => ({
  id,
  name: id,
  classes: [],
  rules: [],
  ignoreRules: [],
  fallback: 'sim',
});

describe('setupLeagueBridge', () => {
  beforeEach(() => {
    state.handlers.clear();
    state.listeners.clear();
    state.destroyed.clear();
    state.dashboardListeners.clear();
    state.send.mockReset();
    state.setLeagueSettings.mockReset();
    state.currentProfile = 'a';
    state.leagues = [league('cup'), league('sprint')];
    state.profiles = new Map([
      ['a', { enabled: true, leagueId: 'cup' }],
      ['b', { enabled: true, leagueId: 'sprint' }],
      ['c', undefined],
    ]);
    state.legacy = undefined;
    state.saveLeagueLibrary.mockReset().mockImplementation(async (leagues) => {
      state.leagues = leagues;
      return leagues;
    });
    state.saveProfileLeague
      .mockReset()
      .mockImplementation(async (id: string, value: ProfileLeague) => {
        state.profiles.set(id, value);
      });
  });

  it("applies the current profile's league and follows a profile switch", () => {
    const dispose = setupLeagueBridge();
    expect(state.setLeagueSettings).toHaveBeenLastCalledWith(
      expect.objectContaining({ enabled: true, activeLeagueId: 'cup' })
    );

    state.currentProfile = 'b';
    state.dashboardListeners.forEach((listener) => listener());
    expect(state.setLeagueSettings).toHaveBeenLastCalledWith(
      expect.objectContaining({ enabled: true, activeLeagueId: 'sprint' })
    );
    expect(state.send).toHaveBeenLastCalledWith(
      'league:settings',
      expect.objectContaining({ activeLeagueId: 'sprint' })
    );

    state.currentProfile = 'c';
    state.dashboardListeners.forEach((listener) => listener());
    expect(state.setLeagueSettings).toHaveBeenLastCalledWith(
      expect.objectContaining({ enabled: false, activeLeagueId: 'cup' })
    );

    const sends = state.send.mock.calls.length;
    state.dashboardListeners.forEach((listener) => listener());
    expect(state.send).toHaveBeenCalledTimes(sends);
    dispose();
  });

  it('saves the leagues for every profile and the league mode for the current one', async () => {
    setupLeagueBridge();
    state.currentProfile = 'c';
    const saved = await state.handlers.get('league:save')?.(fromWindow(), {
      enabled: true,
      activeLeagueId: 'sprint',
      leagues: [league('cup'), league('sprint'), league('new')],
    });

    expect(state.saveLeagueLibrary).toHaveBeenCalledWith([
      league('cup'),
      league('sprint'),
      league('new'),
    ]);
    expect(state.saveProfileLeague).toHaveBeenCalledWith('c', {
      enabled: true,
      leagueId: 'sprint',
    });
    expect(state.profiles.get('a')).toEqual({ enabled: true, leagueId: 'cup' });
    expect(saved).toMatchObject({ enabled: true, activeLeagueId: 'sprint' });
    await expect(
      state.handlers.get('league:save')?.(fromWindow(), 'nope')
    ).rejects.toThrow('Invalid league settings');
  });

  it('leaves the profile unwritten when only a league is edited', async () => {
    setupLeagueBridge();
    await state.handlers.get('league:save')?.(fromWindow(), {
      enabled: true,
      activeLeagueId: 'cup',
      leagues: [league('cup'), league('sprint')],
      profileId: 'a',
    });

    expect(state.saveLeagueLibrary).toHaveBeenCalledOnce();
    expect(state.saveProfileLeague).not.toHaveBeenCalled();
  });

  it('tells the page which profile its settings belong to', async () => {
    setupLeagueBridge();
    state.currentProfile = 'b';
    expect(await state.handlers.get('league:get')?.({})).toMatchObject({
      activeLeagueId: 'sprint',
      profileId: 'b',
    });
  });

  it('saves league mode to the profile the edit was made in after a switch', async () => {
    setupLeagueBridge();
    state.currentProfile = 'b';
    const saved = await state.handlers.get('league:save')?.(fromWindow(), {
      enabled: false,
      activeLeagueId: 'sprint',
      leagues: [league('cup'), league('sprint')],
      profileId: 'a',
    });

    expect(state.saveProfileLeague).toHaveBeenCalledWith('a', {
      enabled: false,
      leagueId: 'sprint',
    });
    expect(state.profiles.get('b')).toEqual({
      enabled: true,
      leagueId: 'sprint',
    });
    expect(saved).toMatchObject({ enabled: true, profileId: 'b' });
  });

  it('moves an older league mode into a profile that has none', async () => {
    state.currentProfile = 'c';
    state.legacy = { enabled: true, leagueId: 'sprint' };
    setupLeagueBridge();
    expect(state.saveProfileLeague).toHaveBeenCalledWith('c', {
      enabled: true,
      leagueId: 'sprint',
    });
    await vi.waitFor(() => expect(state.legacy).toBeUndefined());
  });

  it('keeps an older league mode when moving it into the profile fails', async () => {
    state.currentProfile = 'c';
    state.legacy = { enabled: true, leagueId: 'sprint' };
    state.saveProfileLeague.mockRejectedValueOnce(new Error('disk full'));
    setupLeagueBridge();
    await Promise.resolve();
    await Promise.resolve();
    expect(state.legacy).toEqual({ enabled: true, leagueId: 'sprint' });
  });

  it('writes a profile selection again after a failed write', async () => {
    setupLeagueBridge();
    const value = {
      enabled: false,
      activeLeagueId: 'cup',
      leagues: [league('cup'), league('sprint')],
      profileId: 'a',
    };
    state.saveProfileLeague.mockImplementationOnce(
      async (id: string, selection: ProfileLeague) => {
        state.profiles.set(id, selection);
        throw new Error('disk full');
      }
    );
    await expect(
      state.handlers.get('league:save')?.(fromWindow(), value)
    ).rejects.toThrow('disk full');
    await state.handlers.get('league:save')?.(fromWindow(), value);
    expect(state.saveProfileLeague).toHaveBeenCalledTimes(2);
    await state.handlers.get('league:save')?.(fromWindow(), value);
    expect(state.saveProfileLeague).toHaveBeenCalledTimes(2);
  });

  it('saves an edit held for a window that closes before saving it', async () => {
    setupLeagueBridge();
    const value = {
      enabled: true,
      activeLeagueId: 'cup',
      leagues: [{ ...league('cup'), name: 'Held' }],
    };
    state.listeners.get('league:draft')?.(fromWindow(), value);
    expect(state.saveLeagueLibrary).not.toHaveBeenCalled();
    state.destroyed.get(1)?.();
    await drainLeagueSaves();
    expect(state.saveLeagueLibrary).toHaveBeenCalledWith(value.leagues);
  });

  it('saves held edits when the bridge is disposed, before shutdown drains', async () => {
    const dispose = setupLeagueBridge();
    const value = { enabled: true, activeLeagueId: 'cup', leagues: [] };
    state.listeners.get('league:draft')?.(fromWindow(2), value);
    dispose();
    await drainLeagueSaves();
    expect(state.saveLeagueLibrary).toHaveBeenCalledTimes(1);
    expect(state.listeners.has('league:draft')).toBe(false);
  });

  it('saves a held edit to the profile shown when it was handed over', async () => {
    const dispose = setupLeagueBridge();
    state.listeners.get('league:draft')?.(fromWindow(), {
      enabled: false,
      activeLeagueId: 'cup',
      leagues: [league('cup')],
    });
    state.currentProfile = 'b';
    dispose();
    await drainLeagueSaves();
    expect(state.saveProfileLeague).toHaveBeenCalledWith('a', {
      enabled: false,
      leagueId: 'cup',
    });
  });

  it('forgets a held edit once its window saves', async () => {
    const dispose = setupLeagueBridge();
    const value = { enabled: true, activeLeagueId: 'cup', leagues: [] };
    state.listeners.get('league:draft')?.(fromWindow(), value);
    await state.handlers.get('league:save')?.(fromWindow(), value);
    state.destroyed.get(1)?.();
    dispose();
    await drainLeagueSaves();
    expect(state.saveLeagueLibrary).toHaveBeenCalledTimes(1);
  });

  it('lets shutdown wait for a save in progress', async () => {
    setupLeagueBridge();
    let finish: () => void = () => undefined;
    state.saveLeagueLibrary.mockImplementationOnce(
      (leagues: League[]) =>
        new Promise((resolve) => {
          finish = () => resolve(leagues);
        })
    );
    const saving = state.handlers.get('league:save')?.(fromWindow(), {
      enabled: true,
      activeLeagueId: 'cup',
      leagues: [league('cup')],
    });
    let drained = false;
    const draining = drainLeagueSaves().then(() => {
      drained = true;
    });
    await Promise.resolve();
    expect(drained).toBe(false);
    finish();
    await saving;
    await draining;
    expect(drained).toBe(true);
  });

  it('keeps the league a profile already has over an older league mode', () => {
    state.legacy = { enabled: false, leagueId: 'sprint' };
    setupLeagueBridge();
    expect(state.saveProfileLeague).not.toHaveBeenCalled();
  });
});
