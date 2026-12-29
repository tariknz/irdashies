import { saveConfigChange } from '../../storage/configChange';
import type {
  DashboardBridge,
  DashboardLayout,
  DashboardProfile,
  DriverTagSettings,
  SaveDashboardOptions,
  DashboardUpdateListener,
} from '@irdashies/types';
import { app, ipcMain } from 'electron';
import { onDashboardUpdated } from '../../storage/dashboardEvents';
import {
  getDriverTagSettings,
  normalizeDriverTagSettings,
  saveDriverTagSettings,
} from '../../storage/driverTagSettings';
import {
  getDashboard,
  saveDashboard,
  resetDashboard,
  saveGarageCoverImage,
  getGarageCoverImageAsDataUrl,
  savePlayerIconImage,
  getPlayerIconImageAsDataUrl,
  listDashboards,
  listProfiles,
  createProfile,
  cloneProfile,
  deleteProfile,
  renameProfile,
  getCurrentProfileId,
  setCurrentProfile,
  getProfile,
  updateProfileTheme,
  getOrCreateDefaultDashboardForProfile,
  withDashboardDefaults,
} from '../../storage/dashboards';
import { writeDataAsync } from '../../storage/storage';
import { storageErrorCode } from '../../storage/storageStatus';
import {
  getWheelImageAsDataUrl,
  saveWheelImage,
} from '../../storage/wheelImages';
import { OverlayManager } from '../../overlayManager';
import { loadSimWidgetSupport } from '../../storage/simWidgetSupport';
import {
  getPitTimingSharing,
  setPitTimingSharing,
  getAnalyticsOptOut as getAnalyticsOptOutStorage,
  setAnalyticsOptOut as setAnalyticsOptOutStorage,
} from '../../storage/analytics';
import {
  getCycleProfiles as getCycleProfilesStorage,
  setCycleProfiles as setCycleProfilesStorage,
  getShowProfileBanner as getShowProfileBannerStorage,
  setShowProfileBanner as setShowProfileBannerStorage,
  getSessionProfileMap as getSessionProfileMapStorage,
  setSessionProfileMap as setSessionProfileMapStorage,
} from '../../storage/appSettings';
import {
  SESSION_PROFILE_KEYS,
  SPOTTING_TRIGGER_KEY,
  type ProfileTriggerKey,
  type SessionProfileMap,
} from '@irdashies/types';
import { Analytics } from '../../analytics';
import logger from '../../logger';
import { mainText } from '../../i18n/mainLanguage';

const PROFILE_TRIGGER_KEYS: ProfileTriggerKey[] = [
  ...SESSION_PROFILE_KEYS,
  SPOTTING_TRIGGER_KEY,
];

/**
 * The mapping arrives over IPC, so it is rebuilt from an allowlist of keys
 * rather than trusted. Unknown keys and non-string profile ids are dropped;
 * an empty string is kept as-is because that is how the UI says "no profile".
 */
const sanitiseSessionProfileMap = (input: unknown): SessionProfileMap => {
  const map: SessionProfileMap = {};
  if (!input || typeof input !== 'object') return map;
  const source = input as Record<string, unknown>;
  for (const key of PROFILE_TRIGGER_KEYS) {
    const value = source[key];
    if (typeof value === 'string') map[key] = value;
  }
  return map;
};

/** Checks the export envelope before withDashboardDefaults repairs its widgets. */
const isDashboardExport = (value: unknown): value is DashboardLayout =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  'widgets' in value &&
  Array.isArray(value.widgets);

/**
 * Injects global driver tag settings into a dashboard layout before broadcasting.
 * Overlays read from generalSettings.driverTagSettings, so merging here keeps them
 * compatible without requiring any changes to overlay components.
 */
const mergeDriverTagsIntoLayout = (
  dashboard: DashboardLayout,
  tagSettings: DriverTagSettings | undefined
): DashboardLayout => {
  if (!tagSettings) return dashboard;
  return {
    ...dashboard,
    generalSettings: {
      ...dashboard.generalSettings,
      driverTagSettings: tagSettings,
    },
  };
};

const getEditableDriverTagSettings = () =>
  getDriverTagSettings() ??
  normalizeDriverTagSettings(
    getDashboard(getCurrentProfileId())?.generalSettings?.driverTagSettings
  );

const dashboardUpdateCallbacks = new Set<DashboardUpdateListener>();
const demoModeCallbacks = new Set<(isDemoMode: boolean) => void>();

// Renderer saves are fire-and-forget. Keep the latest layout in the cache
// while the serialized storage queue handles retries and shutdown flushing.
function queueDashboardSave(key: string, value: unknown) {
  void writeDataAsync(key, value).catch((error) => {
    logger.error('Failed to persist dashboard settings', {
      code: storageErrorCode(error),
    });
  });
}

/** Main dashboard bridge instance exposed to component server. */
export const dashboardBridge: DashboardBridge = {
  onEditModeToggled: () => {
    // Not used by component server, but required by interface
    return undefined;
  },
  dashboardUpdated: (callback: DashboardUpdateListener) => {
    dashboardUpdateCallbacks.add(callback);
    return () => dashboardUpdateCallbacks.delete(callback);
  },
  reloadDashboard: () => {
    // Not used by component server
  },
  saveDashboard: (
    dashboard: DashboardLayout,
    options?: SaveDashboardOptions
  ) => {
    const targetProfileId = options?.profileId || getCurrentProfileId();
    const saveId = readSaveId(options);
    saveDashboard(targetProfileId, dashboard, saveId, queueDashboardSave);
    const savedDashboard =
      getDashboard(targetProfileId) ?? withDashboardDefaults(dashboard);
    if (dashboardUpdateCallbacks.size > 0) {
      dashboardUpdateCallbacks.forEach((callback) => {
        try {
          callback(savedDashboard, targetProfileId, saveId);
        } catch (err) {
          logger.error('Error in dashboard update callback:', err);
        }
      });
    }
  },
  resetDashboard: async (resetEverything: boolean) => {
    const currentProfileId = getCurrentProfileId();
    return saveConfigChange(() =>
      resetDashboard(resetEverything, currentProfileId)
    );
  },
  toggleLockOverlays: async () => {
    return false;
  },
  getAppVersion: async () => {
    return '1.0.0';
  },
  onDemoModeChanged: (callback: (isDemoMode: boolean) => void) => {
    demoModeCallbacks.add(callback);
    return () => demoModeCallbacks.delete(callback);
  },
  getCurrentDashboard: () => {
    const currentProfileId = getCurrentProfileId();
    const dashboard = getDashboard(currentProfileId);
    if (!dashboard) return dashboard;
    return mergeDriverTagsIntoLayout(
      withDashboardDefaults(dashboard),
      getDriverTagSettings()
    );
  },
  getDashboardForProfile: async (profileId: string) => {
    const profile = getProfile(profileId);
    if (!profile) {
      logger.info('[dashboardBridge] Profile not found:', profileId);
      return null;
    }

    const dashboard = getOrCreateDefaultDashboardForProfile(profileId);

    return mergeDriverTagsIntoLayout(dashboard, getDriverTagSettings());
  },
  toggleDemoMode: () => {
    return;
  },
  getAnalyticsOptOut: async () => {
    return getAnalyticsOptOutStorage();
  },
  setAnalyticsOptOut: async (optOut: boolean) => {
    await saveConfigChange(() => setAnalyticsOptOutStorage(optOut));
  },
  listProfiles: async () => {
    return listProfiles();
  },
  createProfile: async (name: string) => {
    return saveConfigChange(() => createProfile(name));
  },
  cloneProfile: async (profileId: string) => {
    return saveConfigChange(() => cloneProfile(profileId));
  },
  deleteProfile: async (profileId: string) => {
    await saveConfigChange(() => deleteProfile(profileId));
  },
  renameProfile: async (profileId: string, newName: string) => {
    await saveConfigChange(() => renameProfile(profileId, newName));
  },
  switchProfile: async (profileId: string) => {
    await saveConfigChange(() => setCurrentProfile(profileId));
  },
  getCurrentProfile: async () => {
    const currentProfileId = getCurrentProfileId();
    return getProfile(currentProfileId);
  },
  updateProfileTheme: async (
    profileId: string,
    themeSettings: DashboardProfile['themeSettings']
  ) => {
    await saveConfigChange(() => updateProfileTheme(profileId, themeSettings));
  },
  stop: () => {
    return;
  },
  saveGarageCoverImage: (buffer: Uint8Array) => {
    return saveGarageCoverImage(buffer);
  },
  getGarageCoverImageAsDataUrl: (imagePath: string) => {
    return getGarageCoverImageAsDataUrl(imagePath);
  },
  savePlayerIconImage: (buffer: Uint8Array) => {
    return savePlayerIconImage(buffer);
  },
  getPlayerIconImageAsDataUrl: (imagePath: string) => {
    return getPlayerIconImageAsDataUrl(imagePath);
  },
  saveWheelImage,
  getWheelImageAsDataUrl,
  exportDashboardToFile: async () => false,
  importDashboardFromFile: async () => null,
  openLogFolder: async () => undefined,
  exportLogFile: async () => false,
  setAutoStart: async (enabled: boolean) => {
    app.setLoginItemSettings({
      openAtLogin: enabled,
    });
  },
  getDriverTagSettings: async () => {
    return getEditableDriverTagSettings();
  },
  saveDriverTagSettings: async (settings: DriverTagSettings) => {
    await saveDriverTagSettings(settings);
  },
  openWidgetSettings: async () => {
    // Not used by component server
  },
};

function readSaveId(options?: SaveDashboardOptions): string | undefined {
  const value = options?.saveId;
  return typeof value === 'string' && value.length <= 100 ? value : undefined;
}

export async function publishDashboardUpdates(
  overlayManager: OverlayManager,
  analytics: Analytics,
  dashboardTransform: (dashboard: DashboardLayout) => DashboardLayout = (
    dashboard
  ) => dashboard
) {
  let lastProfileId = getCurrentProfileId();
  let hideTimer: ReturnType<typeof setTimeout> | undefined;
  let settleTimer: ReturnType<typeof setTimeout> | undefined;

  const applyDashboard = (
    merged: DashboardLayout,
    profileId: string,
    saveId?: string
  ) => {
    overlayManager.closeOrCreateWindows(merged);
    overlayManager.publishMessage(
      'dashboardUpdated',
      merged,
      profileId,
      saveId
    );
    dashboardUpdateCallbacks.forEach((callback) => {
      try {
        callback(merged, profileId, saveId);
      } catch (err) {
        logger.error('Error in dashboard update callback:', err);
      }
    });
  };

  onDashboardUpdated((dashboard, saveId) => {
    const merged = dashboardTransform(
      mergeDriverTagsIntoLayout(dashboard, getDriverTagSettings())
    );
    const profileId = getCurrentProfileId();

    if (profileId === lastProfileId) {
      applyDashboard(merged, profileId, saveId);
      return;
    }

    // Profile switch: the overlay windows resize to the new layout, which is
    // visible if it happens on screen. So hide the widgets, resize while
    // hidden, then reveal and show the name. The renderer just toggles
    // visibility on command; main sequences the timing.
    clearTimeout(hideTimer);
    clearTimeout(settleTimer);
    lastProfileId = profileId;
    // Autostart lives in the dashboard, so it differs between profiles. Re-apply
    // it here or the Windows Run entry keeps reflecting the profile the app
    // started on, while the settings screen shows the one now in use.
    overlayManager.setupAutoStart();
    const name = getProfile(profileId)?.name ?? '';
    // Banner is cosmetic; the hide/reveal still runs to mask the resize.
    const showBanner = getShowProfileBannerStorage();
    const HIDE_MS = 120; // let the renderer hide before we resize
    const SETTLE_MS = 80; // let the new layout settle before revealing
    overlayManager.publishProfileTransition({ hidden: true, name });
    hideTimer = setTimeout(() => {
      applyDashboard(merged, profileId, saveId);
      settleTimer = setTimeout(() => {
        overlayManager.publishProfileTransition({
          hidden: false,
          name,
          showBanner,
        });
      }, SETTLE_MS);
    }, HIDE_MS);
  });
  ipcMain.on(
    'saveDashboard',
    (_, savedDashboard: DashboardLayout, options?: SaveDashboardOptions) => {
      const currentProfileId = getCurrentProfileId();
      if (
        options?.profileId !== undefined &&
        options.profileId !== currentProfileId
      ) {
        return;
      }

      // Advanced settings can replace a dashboard with JSON from an older export.
      if (options?.forceReload && !isDashboardExport(savedDashboard)) {
        logger.warn('[saveDashboard] Imported JSON is not a dashboard export');
        return;
      }
      const dashboard = options?.forceReload
        ? withDashboardDefaults(savedDashboard)
        : savedDashboard;
      const saveId = readSaveId(options);
      // For layout-only changes (drag/resize), skip the window refresh
      if (options?.skipWindowRefresh) {
        // Save without emitting event to avoid window recreation
        const existingDashboards = listDashboards();
        existingDashboards[currentProfileId] = dashboard;
        queueDashboardSave('dashboards', existingDashboards);
        // Create windows for any new displays the widget may have been dragged to
        overlayManager.ensureDisplayWindows(dashboard);
        overlayManager.publishMessage(
          'dashboardUpdated',
          dashboard,
          currentProfileId,
          saveId
        );
        return;
      }

      saveDashboard(currentProfileId, dashboard, saveId, queueDashboardSave);
      if (options?.forceReload) {
        overlayManager.forceRefreshOverlays(dashboard);
      }
    }
  );
  ipcMain.on('reloadDashboard', (event) => {
    if (event.sender.isDestroyed()) return;
    const currentProfileId = getCurrentProfileId();
    const dashboard = getDashboard(currentProfileId);
    if (!dashboard) return;
    const merged = dashboardTransform(
      mergeDriverTagsIntoLayout(dashboard, getDriverTagSettings())
    );
    overlayManager.closeOrCreateWindows(merged);
    if (event.sender.isDestroyed()) return;
    overlayManager.sendOverlayState(event.sender);
    event.sender.send('dashboardUpdated', merged, currentProfileId);
  });

  ipcMain.handle('resetDashboard', async (_, resetEverything: boolean) => {
    const profileId = getCurrentProfileId();
    const result = await dashboardBridge.resetDashboard(resetEverything);
    // A profile switch or newer layout can overtake the disk write.
    if (profileId === getCurrentProfileId()) {
      overlayManager.forceRefreshOverlays(getDashboard(profileId) ?? result);
    }
    return result;
  });

  ipcMain.handle('toggleLockOverlays', () => {
    return overlayManager.toggleLockOverlays();
  });

  ipcMain.handle('openWidgetSettings', (_, widgetType: string) => {
    overlayManager.focusSettingsWindow(widgetType);
  });

  ipcMain.handle('getAppVersion', () => {
    return overlayManager.getVersion();
  });

  ipcMain.handle('saveGarageCoverImage', async (_, buffer: number[]) => {
    try {
      const uint8Array = new Uint8Array(buffer);
      return await saveGarageCoverImage(uint8Array);
    } catch (err) {
      logger.error('[Bridge] Error saving garage cover image:', err);
      throw err;
    }
  });

  ipcMain.handle(
    'getGarageCoverImageAsDataUrl',
    async (_, imagePath: string) => {
      try {
        return await getGarageCoverImageAsDataUrl(imagePath);
      } catch (err) {
        logger.error('Error loading garage cover image as data URL:', err);
        throw err;
      }
    }
  );

  ipcMain.handle('savePlayerIconImage', async (_, buffer: number[]) => {
    try {
      const uint8Array = new Uint8Array(buffer);
      return await savePlayerIconImage(uint8Array);
    } catch (err) {
      logger.error('[Bridge] Error saving player icon image:', err);
      throw err;
    }
  });
  ipcMain.handle('saveWheelImage', (_, bytes: unknown) =>
    saveWheelImage(bytes)
  );
  ipcMain.handle('getWheelImageAsDataUrl', (_, filename: unknown) =>
    getWheelImageAsDataUrl(filename)
  );

  ipcMain.handle(
    'getPlayerIconImageAsDataUrl',
    async (_, imagePath: string) => {
      try {
        return await getPlayerIconImageAsDataUrl(imagePath);
      } catch (err) {
        logger.error('Error loading player icon image as data URL:', err);
        throw err;
      }
    }
  );
  ipcMain.handle('getSimWidgetSupport', () => loadSimWidgetSupport());

  ipcMain.handle(
    'getPitTimingSharing',
    ({ sender }) =>
      overlayManager.isSettingsWebContents(sender) && getPitTimingSharing()
  );
  ipcMain.handle('setPitTimingSharing', ({ sender }, enabled: unknown) => {
    if (!overlayManager.isSettingsWebContents(sender))
      throw new Error('Only Settings can change pit timing sharing');
    return setPitTimingSharing(enabled);
  });

  ipcMain.handle('getAnalyticsOptOut', () => {
    return getAnalyticsOptOutStorage();
  });

  ipcMain.handle('setAnalyticsOptOut', async (_, optOut: boolean) => {
    await dashboardBridge.setAnalyticsOptOut(optOut);
    analytics.capture({
      event: 'analytics_opt_out_changed',
      properties: {
        opt_out: optOut,
      },
    });
  });

  ipcMain.handle('getCycleProfiles', () => getCycleProfilesStorage());

  ipcMain.handle('setCycleProfiles', (_, enabled: boolean) =>
    saveConfigChange(() => setCycleProfilesStorage(enabled))
  );

  ipcMain.handle('getSessionProfileMap', () => getSessionProfileMapStorage());

  ipcMain.handle('setSessionProfileMap', (_, map: unknown) =>
    saveConfigChange(() =>
      setSessionProfileMapStorage(sanitiseSessionProfileMap(map))
    )
  );

  ipcMain.handle('getShowProfileBanner', () => getShowProfileBannerStorage());

  ipcMain.handle('setShowProfileBanner', (_, enabled: boolean) =>
    saveConfigChange(() => setShowProfileBannerStorage(enabled))
  );

  ipcMain.handle('listProfiles', () => {
    return listProfiles();
  });

  ipcMain.handle('createProfile', (_, name: string) => {
    return dashboardBridge.createProfile(name);
  });

  ipcMain.handle('cloneProfile', (_, profileId: string) => {
    return dashboardBridge.cloneProfile(profileId);
  });

  ipcMain.handle('deleteProfile', (_, profileId: string) => {
    return dashboardBridge.deleteProfile(profileId);
  });

  ipcMain.handle('renameProfile', (_, profileId: string, newName: string) => {
    return dashboardBridge.renameProfile(profileId, newName);
  });

  ipcMain.handle('switchProfile', (_, profileId: string) => {
    // setCurrentProfile emits dashboardUpdated → publishDashboardUpdates
    // live-updates overlays (closeOrCreateWindows + publishMessage). No
    // destroy/recreate, so the switch is near-instant.
    return dashboardBridge.switchProfile(profileId);
  });

  ipcMain.handle('getCurrentProfile', () => {
    const currentProfileId = getCurrentProfileId();
    return getProfile(currentProfileId);
  });

  ipcMain.handle('getDashboardForProfile', (_, profileId: string) =>
    dashboardBridge.getDashboardForProfile(profileId)
  );

  ipcMain.handle(
    'updateProfileTheme',
    async (
      _,
      profileId: string,
      themeSettings: DashboardProfile['themeSettings']
    ) => {
      await dashboardBridge.updateProfileTheme(profileId, themeSettings);

      const currentProfileId = getCurrentProfileId();
      if (profileId === currentProfileId) {
        const dashboard = getDashboard(profileId);
        if (dashboard) {
          overlayManager.forceRefreshOverlays(dashboard);
        }
      }
    }
  );

  ipcMain.handle(
    'exportDashboardToFile',
    async (_, dashboard: DashboardLayout) => {
      const { dialog } = await import('electron');
      const { canceled, filePath } = await dialog.showSaveDialog({
        title: mainText()('dialog.exportDashboard.title'),
        defaultPath: 'dashboard.json',
        filters: [{ name: 'JSON', extensions: ['json'] }],
      });
      if (canceled || !filePath) return false;
      const { writeFile } = await import('node:fs/promises');
      await writeFile(filePath, JSON.stringify(dashboard, null, 2), 'utf-8');
      return true;
    }
  );

  ipcMain.handle('openLogFolder', async () => {
    const { shell } = await import('electron');
    const logsDir = app.getPath('logs');
    await shell.openPath(logsDir);
  });

  ipcMain.handle('exportLogFile', async () => {
    const { dialog } = await import('electron');
    const path = await import('node:path');
    const fs = await import('node:fs/promises');

    const mainLog = path.join(app.getPath('logs'), 'main.log');

    try {
      await fs.access(mainLog);
    } catch {
      logger.warn('No log file found at', mainLog);
      return false;
    }

    const { canceled, filePath } = await dialog.showSaveDialog({
      title: mainText()('dialog.exportLogFile.title'),
      defaultPath: 'irdashies.log',
      filters: [
        {
          name: mainText()('dialog.filter.logFiles'),
          extensions: ['log', 'txt'],
        },
      ],
    });
    if (canceled || !filePath) return false;

    await fs.copyFile(mainLog, filePath);
    return true;
  });

  ipcMain.handle('importDashboardFromFile', async () => {
    const { dialog } = await import('electron');
    const { canceled, filePaths } = await dialog.showOpenDialog({
      title: mainText()('dialog.importDashboard.title'),
      filters: [{ name: 'JSON', extensions: ['json'] }],
      properties: ['openFile'],
    });
    if (canceled || !filePaths[0]) return null;
    const { readFile } = await import('node:fs/promises');
    const content = await readFile(filePaths[0], 'utf-8');
    const parsed: unknown = JSON.parse(content);
    if (!isDashboardExport(parsed)) {
      logger.warn('[importDashboardFromFile] File is not a dashboard export');
      return null;
    }
    return withDashboardDefaults(parsed);
  });

  ipcMain.handle('autostart:set', (_event, enabled: boolean) => {
    app.setLoginItemSettings({
      openAtLogin: enabled,
    });

    return app.getLoginItemSettings().openAtLogin;
  });

  ipcMain.handle('autostart:get', () => {
    return app.getLoginItemSettings().openAtLogin;
  });

  ipcMain.handle('getDriverTagSettings', () => {
    return getEditableDriverTagSettings();
  });

  ipcMain.handle(
    'saveDriverTagSettings',
    async (_, settings: DriverTagSettings) => {
      await saveDriverTagSettings(settings);

      // Refresh Electron overlay windows (active profile only)
      const currentProfileId = getCurrentProfileId();
      const currentDashboard = getDashboard(currentProfileId);
      if (currentDashboard) {
        const merged = mergeDriverTagsIntoLayout(currentDashboard, settings);
        overlayManager.publishMessage(
          'dashboardUpdated',
          merged,
          currentProfileId
        );
      }

      // Notify all profiles' browser views (e.g. OBS stream overlays).
      // Driver tag settings are global, so every profile's view needs refreshing.
      listProfiles().forEach((profile) => {
        const dashboard = getDashboard(profile.id);
        if (!dashboard) return;
        const merged = mergeDriverTagsIntoLayout(dashboard, settings);
        dashboardUpdateCallbacks.forEach((callback) => {
          try {
            callback(merged, profile.id);
          } catch {
            // ignore
          }
        });
      });
    }
  );
}

/**
 * Notify all registered callbacks that demo mode has changed
 * Called from iracingSdk setup when demo mode is toggled
 */
export function notifyDemoModeChanged(isDemoMode: boolean) {
  logger.info(
    'Notifying dashboard bridge callbacks of demo mode change:',
    isDemoMode
  );
  demoModeCallbacks.forEach((callback) => {
    try {
      callback(isDemoMode);
    } catch (err) {
      logger.error('Error in demo mode callback:', err);
    }
  });
}
