import type { DashboardBridge } from '@irdashies/types';
import { defaultDashboard } from '@irdashies/types';

export const mockDashboardBridge: DashboardBridge = {
  reloadDashboard: () => {
    // noop
  },
  saveDashboard: () => {
    // noop
  },
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  resetDashboard: async (_resetEverything: boolean) => {
    // For mock, just return the default dashboard
    return defaultDashboard;
  },
  dashboardUpdated: (callback) => {
    callback(defaultDashboard, undefined);
    return () => {
      // noop
    };
  },
  onEditModeToggled: (callback) => {
    callback(false);
    return () => {
      // noop
    };
  },
  toggleLockOverlays: () => Promise.resolve(true),
  getAppVersion: () => Promise.resolve('0.0.7+mock'),
  toggleDemoMode: () => {
    return;
  },
  onDemoModeChanged: (callback) => {
    callback(false);
    return () => {
      return;
    };
  },
  getCurrentDashboard: () => {
    return null;
  },
  saveGarageCoverImage: () => Promise.resolve(''),
  getGarageCoverImageAsDataUrl: () => Promise.resolve(null),
  savePlayerIconImage: () => Promise.resolve(''),
  getPlayerIconImageAsDataUrl: () => Promise.resolve(null),
  getPitTimingSharing: async () => false,
  setPitTimingSharing: async () => undefined,
  getAnalyticsOptOut: () => Promise.resolve(false),
  setAnalyticsOptOut: () => Promise.resolve(),
  // Profile management mocks
  listProfiles: () =>
    Promise.resolve([
      {
        id: 'default',
        name: 'Default',
        createdAt: new Date().toISOString(),
        lastModified: new Date().toISOString(),
      },
    ]),
  createProfile: (name: string) =>
    Promise.resolve({
      id: 'mock-id',
      name,
      createdAt: new Date().toISOString(),
      lastModified: new Date().toISOString(),
    }),
  cloneProfile: (profileId: string) =>
    Promise.resolve({
      id: 'mock-clone-id',
      name: `${profileId} - cloned`,
      createdAt: new Date().toISOString(),
      lastModified: new Date().toISOString(),
    }),
  deleteProfile: () => Promise.resolve(),
  renameProfile: () => Promise.resolve(),
  switchProfile: () => Promise.resolve(),
  getCurrentProfile: () =>
    Promise.resolve({
      id: 'default',
      name: 'Default',
      createdAt: new Date().toISOString(),
      lastModified: new Date().toISOString(),
    }),
  updateProfileTheme: async () => undefined,
  getDashboardForProfile: async () => null,
  exportDashboardToFile: async () => false,
  importDashboardFromFile: async () => null,
  stop: () => undefined,
  setAutoStart: () => Promise.resolve(),
  openLogFolder: async () => undefined,
  exportLogFile: async () => false,
};
