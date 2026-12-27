import { BrowserWindow, dialog, ipcMain, type IpcMainEvent } from 'electron';
import { writeFile } from 'node:fs/promises';
import {
  LEAGUE_DRAFT_EVENT,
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
import { mainText } from '../i18n/mainLanguage';

export const LEAGUE_SETTINGS_EVENT = 'league:settings';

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
  const track = (pending: Promise<unknown>) => {
    const tracked = pending.then(
      () => undefined,
      () => undefined
    );
    pendingSaves.add(tracked);
    void tracked.then(() => pendingSaves.delete(tracked));
    return pending;
  };
  // An edit waits a moment before the settings page saves it. Main holds it
  // meanwhile, so closing the window or quitting cannot lose it.
  const drafts = new Map<number, unknown>();
  const watched = new Set<number>();
  const saveDraft = (senderId: number) => {
    if (!drafts.has(senderId)) return;
    const draft = drafts.get(senderId);
    drafts.delete(senderId);
    track(save(draft)).catch((error: unknown) =>
      logger.warn('[League] Could not save a pending league edit', error)
    );
  };
  const holdDraft = (event: IpcMainEvent, value: unknown) => {
    const sender = event.sender;
    // Bound to the profile shown now, not the one current when it is saved.
    drafts.set(
      sender.id,
      value && typeof value === 'object' && !('profileId' in value)
        ? { ...value, profileId: getCurrentProfileId() }
        : value
    );
    if (watched.has(sender.id)) return;
    watched.add(sender.id);
    sender.once('destroyed', () => {
      watched.delete(sender.id);
      saveDraft(sender.id);
    });
  };
  ipcMain.on(LEAGUE_DRAFT_EVENT, holdDraft);
  ipcMain.handle('league:save', (event, value: unknown) => {
    drafts.delete(event.sender.id);
    return track(save(value));
  });
  ipcMain.handle('league:export', async (_event, value: unknown) => {
    const league = normalizeLeague(value);
    if (!league) throw new TypeError('Invalid league');
    const { canceled, filePath } = await dialog.showSaveDialog({
      title: mainText()('dialog.exportLeague.title'),
      defaultPath: exportFileName(league.name),
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (canceled || !filePath) return false;
    await writeFile(filePath, JSON.stringify(league, null, 2), 'utf-8');
    return true;
  });
  return () => {
    for (const senderId of [...drafts.keys()]) saveDraft(senderId);
    ipcMain.removeListener(LEAGUE_DRAFT_EVENT, holdDraft);
    offDashboardUpdated();
    ipcMain.removeHandler('league:get');
    ipcMain.removeHandler('league:save');
    ipcMain.removeHandler('league:export');
    subscriptions.dispose();
  };
}
