import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { League, ProfileLeague } from '@irdashies/types';

const state = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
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
  takeLegacyLeagueSelection: () => {
    const legacy = state.legacy;
    state.legacy = undefined;
    return legacy;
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

import { setupLeagueBridge } from './leagueBridge';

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
    const saved = await state.handlers.get('league:save')?.(
      {},
      {
        enabled: true,
        activeLeagueId: 'sprint',
        leagues: [league('cup'), league('sprint'), league('new')],
      }
    );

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
      state.handlers.get('league:save')?.({}, 'nope')
    ).rejects.toThrow('Invalid league settings');
  });

  it('leaves the profile unwritten when only a league is edited', async () => {
    setupLeagueBridge();
    await state.handlers.get('league:save')?.(
      {},
      {
        enabled: true,
        activeLeagueId: 'cup',
        leagues: [league('cup'), league('sprint')],
        profileId: 'a',
      }
    );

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
    const saved = await state.handlers.get('league:save')?.(
      {},
      {
        enabled: false,
        activeLeagueId: 'sprint',
        leagues: [league('cup'), league('sprint')],
        profileId: 'a',
      }
    );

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

  it('moves an older league mode into a profile that has none', () => {
    state.currentProfile = 'c';
    state.legacy = { enabled: true, leagueId: 'sprint' };
    setupLeagueBridge();
    expect(state.saveProfileLeague).toHaveBeenCalledWith('c', {
      enabled: true,
      leagueId: 'sprint',
    });
  });

  it('keeps the league a profile already has over an older league mode', () => {
    state.legacy = { enabled: false, leagueId: 'sprint' };
    setupLeagueBridge();
    expect(state.saveProfileLeague).not.toHaveBeenCalled();
  });
});
