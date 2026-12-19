import { BrowserWindow, dialog, ipcMain } from 'electron';
import { writeFile } from 'node:fs/promises';
import {
  LEAGUE_FLUSH_EVENT,
  leagueSettingsForProfile,
  normalizeLeague,
  normalizeLeagueSettings,
  type LeagueSettings,
} from '@irdashies/types';
import { defineRendererSubscriptionBridge } from './defineBridge';
import {
  getLeagueLibrary,
  saveLeagueLibrary,
  clearLegacyLeagueSelection,
  peekLegacyLeagueSelection,
} from '../storage/leagueSettings';
import {
  getCurrentProfileId,
  getProfileLeague,
  saveProfileLeague,
} from '../storage/dashboards';
import { onDashboardUpdated } from '../storage/dashboardEvents';
import { setLeagueSettings } from '../league/leagueRuntime';
import logger from '../logger';

export const LEAGUE_SETTINGS_EVENT = 'league:settings';

const FLUSH_REPLY_MS = 150;

// Letters of any script are kept: \w alone would turn "España" into "Espaa".
const exportFileName = (name: string) =>
  `${name.replace(/[^\p{L}\p{N}_\- ]+/gu, '').trim() || 'league'}.json`;

const currentLeagueSettings = (): LeagueSettings => {
  const profileId = getCurrentProfileId();
  return {
    ...leagueSettingsForProfile(
      getLeagueLibrary(),
      getProfileLeague(profileId)
    ),
    profileId,
  };
};

const migrateLegacySelection = () => {
  const legacy = peekLegacyLeagueSelection();
  if (!legacy) return;
  const profileId = getCurrentProfileId();
  if (getProfileLeague(profileId)) {
    clearLegacyLeagueSelection();
    return;
  }
  saveProfileLeague(profileId, legacy)
    .then(clearLegacyLeagueSelection)
    .catch((error: unknown) =>
      logger.warn('[League] Could not move league mode to the profile', error)
    );
};

const pendingSaves = new Set<Promise<unknown>>();

export const drainLeagueSaves = async () => {
  await Promise.allSettled([...pendingSaves]);
};

export const requestLeagueFlush = async () => {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send(LEAGUE_FLUSH_EVENT);
  }
  await new Promise((resolve) => setTimeout(resolve, FLUSH_REPLY_MS));
  await drainLeagueSaves();
};

export function setupLeagueBridge() {
  migrateLegacySelection();
  const subscriptions = defineRendererSubscriptionBridge({
    name: 'league',
    isValidKey: (value: unknown): value is 'settings' => value === 'settings',
    onSubscribe: (sender) =>
      sender.send(LEAGUE_SETTINGS_EVENT, currentLeagueSettings()),
  });
  let lastSent = '';
  const apply = () => {
    const settings = currentLeagueSettings();
    setLeagueSettings(settings);
    const serialized = JSON.stringify(settings);
    if (serialized === lastSent) return settings;
    lastSent = serialized;
    for (const window of BrowserWindow.getAllWindows()) {
      if (
        !window.isDestroyed() &&
        subscriptions.registry.has(window.webContents.id, 'settings')
      ) {
        window.webContents.send(LEAGUE_SETTINGS_EVENT, settings);
      }
    }
    return settings;
  };
  apply();
  const offDashboardUpdated = onDashboardUpdated(() => apply());
  ipcMain.handle('league:get', () => currentLeagueSettings());
  const unsavedProfiles = new Set<string>();
  const save = async (value: unknown) => {
    const settings = normalizeLeagueSettings(value);
    if (!settings) throw new TypeError('Invalid league settings');
    const leagues = await saveLeagueLibrary(settings.leagues);
    const profileId = settings.profileId ?? getCurrentProfileId();
    const selection = {
      enabled: settings.enabled,
      leagueId: leagues.some((league) => league.id === settings.activeLeagueId)
        ? settings.activeLeagueId
        : null,
    };
    // Most saves edit a league only: config.json holds every dashboard, so it
    // is rewritten only when this profile's league mode or league changes.
    const stored = getProfileLeague(profileId);
    if (
      unsavedProfiles.has(profileId) ||
      !stored ||
      stored.enabled !== selection.enabled ||
      stored.leagueId !== selection.leagueId
    ) {
      try {
        await saveProfileLeague(profileId, selection);
        unsavedProfiles.delete(profileId);
      } catch (error) {
        unsavedProfiles.add(profileId);
        throw error;
      }
    }
    return apply();
  };
  ipcMain.handle('league:save', (_event, value: unknown) => {
    const pending = save(value);
    const tracked = pending.then(
      () => undefined,
      () => undefined
    );
    pendingSaves.add(tracked);
    void tracked.then(() => pendingSaves.delete(tracked));
    return pending;
  });
  ipcMain.handle('league:export', async (_event, value: unknown) => {
    const league = normalizeLeague(value);
    if (!league) throw new TypeError('Invalid league');
    const { canceled, filePath } = await dialog.showSaveDialog({
      title: 'Export League',
      defaultPath: exportFileName(league.name),
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (canceled || !filePath) return false;
    await writeFile(filePath, JSON.stringify(league, null, 2), 'utf-8');
    return true;
  });
  return () => {
    offDashboardUpdated();
    ipcMain.removeHandler('league:get');
    ipcMain.removeHandler('league:save');
    ipcMain.removeHandler('league:export');
    subscriptions.dispose();
  };
}
