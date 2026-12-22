import type {
  ActiveSimulator,
  DashboardBridge,
  DashboardLayout,
  WidgetPreviewAssetKind,
} from '@irdashies/types';

interface PreviewDashboardOptions {
  demoMode?: boolean;
  simulator?: ActiveSimulator | null;
  readAsset?: (
    kind: WidgetPreviewAssetKind,
    filename: string
  ) => Promise<string | null>;
  /** Only editable hosts opt in; the settings frame stays read-only. */
  onSave?: (dashboard: DashboardLayout) => void;
}

/** All mutations remain inside the preview, never reaching Electron or the sim. */
export function createPreviewDashboardBridge(
  initial: DashboardLayout,
  {
    readAsset = async () => null,
    onSave,
    demoMode = true,
    simulator = null,
  }: PreviewDashboardOptions = {}
) {
  let dashboard = initial;
  const wheelImages = new Map<string, string>();
  const callbacks = new Set<(value: DashboardLayout) => void>();
  const profile = {
    id: 'preview',
    name: 'Preview',
    createdAt: '',
    lastModified: '',
  };
  const noop = () => undefined;
  const done = async () => undefined;
  const simulatorListeners = new Set<(value: ActiveSimulator | null) => void>();
  const update = (value: DashboardLayout, nextSimulator = simulator) => {
    dashboard = value;
    if (nextSimulator !== simulator) {
      simulator = nextSimulator;
      simulatorListeners.forEach((notify) => notify(simulator));
    }
    callbacks.forEach((callback) => callback(value));
  };
  const bridge: DashboardBridge = {
    dashboardUpdated: (callback) => {
      callbacks.add(callback);
      callback(dashboard);
      return () => callbacks.delete(callback);
    },
    reloadDashboard: noop,
    saveDashboard: (value) => {
      if (!onSave) return;
      update(value);
      onSave(value);
    },
    resetDashboard: async () => dashboard,
    onEditModeToggled: (callback) => {
      callback(false);
      return noop;
    },
    toggleLockOverlays: async () => false,
    getAppVersion: async () => '',
    toggleDemoMode: noop,
    onDemoModeChanged: (callback) => {
      callback(demoMode);
      return noop;
    },
    getIsDemoMode: async () => demoMode,
    getActiveSimulator: async () => simulator,
    onSimulatorChanged: (notify) => {
      simulatorListeners.add(notify);
      return () => simulatorListeners.delete(notify);
    },
    getCurrentDashboard: () => dashboard,
    saveGarageCoverImage: async () => '',
    getGarageCoverImageAsDataUrl: (filename) =>
      readAsset('garageCover', filename),
    savePlayerIconImage: async () => '',
    getPlayerIconImageAsDataUrl: (filename) =>
      readAsset('playerIcon', filename),
    saveWheelImage: onSave
      ? async (bytes) => {
          const buffer = Uint8Array.from(bytes);
          const digest = new Uint8Array(
            await crypto.subtle.digest('SHA-256', buffer)
          );
          const hash = Array.from(digest, (byte) =>
            byte.toString(16).padStart(2, '0')
          ).join('');
          const filename = `steering-wheel-${hash}.png`;
          const image = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result));
            reader.onerror = () => reject(reader.error);
            reader.readAsDataURL(new Blob([buffer], { type: 'image/png' }));
          });
          wheelImages.set(filename, image);
          return filename;
        }
      : undefined,
    getWheelImageAsDataUrl: async (filename) =>
      wheelImages.get(filename) ?? readAsset('steeringWheel', filename),
    getAnalyticsOptOut: async () => true,
    setAnalyticsOptOut: done,
    listProfiles: async () => [profile],
    createProfile: async () => profile,
    cloneProfile: async () => profile,
    deleteProfile: done,
    renameProfile: done,
    switchProfile: done,
    getCurrentProfile: async () => profile,
    updateProfileTheme: done,
    getDashboardForProfile: async () => dashboard,
    exportDashboardToFile: async () => false,
    importDashboardFromFile: async () => null,
    openLogFolder: done,
    exportLogFile: async () => false,
    stop: noop,
    setAutoStart: done,
  };
  return { bridge, update };
}
