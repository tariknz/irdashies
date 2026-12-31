import type { ActiveSimulator } from './simulators';
import type { SimWidgetSupportConfig } from './simWidgetSupport';
import type {
  DashboardLayout,
  DashboardProfile,
  DriverTagSettings,
} from './dashboardLayout';
import type { SessionProfileMap } from './sessionProfiles';
import type { LmuEstimatedRace } from './lmu';

export interface ProfileTransition {
  hidden: boolean;
  name: string;
  showBanner?: boolean;
}

export interface ProfileSwitchBridge {
  onTransition: (
    callback: (transition: ProfileTransition) => void
  ) => () => void;
}

export interface SaveDashboardOptions {
  forceReload?: boolean;
  /** Skip window refresh - used for layout-only changes in container mode */
  skipWindowRefresh?: boolean;
  profileId?: string;
  saveId?: string;
}

/**
 * Information about the container window bounds
 * Used to compensate for OS constraints on window positioning
 */
export interface ContainerBoundsInfo {
  /** The bounds we requested for the window (may be shrink-wrapped to widgets) */
  expected: { x: number; y: number; width: number; height: number };
  /** The bounds the OS actually gave us (may differ due to constraints) */
  actual: { x: number; y: number; width: number; height: number };
  /** Offset to compensate for OS constraints (actual - expected) */
  offset: { x: number; y: number };
  /** The single widget assigned to an individual overlay window. */
  widgetId?: string;
  /** Effective layout after recovering a disconnected monitor, without saving it. */
  widgetLayout?: DashboardLayout['widgets'][number]['layout'];
  /** Which display this window belongs to */
  displayId?: number;
  /** True for the primary display window */
  isPrimary?: boolean;
  /** Full display bounds — used for widget-to-display assignment filtering */
  displayBounds?: { x: number; y: number; width: number; height: number };
  /** Bounds of all known displays — used by the primary window to exclude widgets that belong to another display */
  allDisplayBounds?: { x: number; y: number; width: number; height: number }[];
}

export type DashboardUpdateListener = (
  dashboard: DashboardLayout,
  profileId?: string,
  saveId?: string
) => void;

export interface DashboardBridge {
  onEditModeToggled: (
    callback: (value: boolean) => void
  ) => (() => void) | undefined;
  dashboardUpdated: (
    callback: DashboardUpdateListener
  ) => (() => void) | undefined;
  reloadDashboard: () => void;
  saveDashboard: (
    dashboard: DashboardLayout,
    options?: SaveDashboardOptions
  ) => void;
  resetDashboard: (resetEverything: boolean) => Promise<DashboardLayout>;
  toggleLockOverlays: () => Promise<boolean>;
  getAppVersion: () => Promise<string>;
  toggleDemoMode: (value: boolean) => void;
  onDemoModeChanged: (
    callback: (value: boolean) => void
  ) => (() => void) | undefined;
  /**
   * Demo mode as it stands now. A window created after the last toggle (the
   * overlays are rebuilt whenever the running sim changes, which a toggle
   * does) never saw the change event, so it asks on start.
   */
  getIsDemoMode?: () => Promise<boolean>;
  /** Rebuilds the telemetry bridge after generalSettings.simulator changes. */
  notifySimulatorPreferenceChanged?: () => void;
  /** The running simulator, or null while auto-detection is still probing. */
  getActiveSimulator?: () => Promise<ActiveSimulator | null>;
  /** The simulators whose telemetry source is present in this build. */
  getAvailableSimulators?: () => Promise<ActiveSimulator[]>;
  onSimulatorChanged?: (
    callback: (value: ActiveSimulator | null) => void
  ) => (() => void) | undefined;
  /** The per-simulator disabled-widget list, read from simWidgetSupport.json. */
  getSimWidgetSupport?: () => Promise<SimWidgetSupportConfig>;
  getCurrentDashboard: () => DashboardLayout | null;
  saveGarageCoverImage: (buffer: Uint8Array) => Promise<string>;
  getGarageCoverImageAsDataUrl: (imagePath: string) => Promise<string | null>;
  savePlayerIconImage: (buffer: Uint8Array) => Promise<string>;
  getPlayerIconImageAsDataUrl: (imagePath: string) => Promise<string | null>;
  saveWheelImage?: (bytes: Uint8Array) => Promise<string>;
  getWheelImageAsDataUrl?: (filename: string) => Promise<string | null>;
  /** Browser source transport only. Notifies subscribers when a socket opens. */
  onConnectionOpened?: (callback: () => void) => () => void;
  /** Consent is only available in the desktop Settings window. */
  getPitTimingSharing?: () => Promise<boolean>;
  setPitTimingSharing?: (enabled: boolean) => Promise<void>;
  getAnalyticsOptOut: () => Promise<boolean>;
  setAnalyticsOptOut: (optOut: boolean) => Promise<void>;
  getCycleProfiles?: () => Promise<boolean>;
  setCycleProfiles?: (enabled: boolean) => Promise<void>;
  getShowProfileBanner?: () => Promise<boolean>;
  setShowProfileBanner?: (enabled: boolean) => Promise<void>;
  getSessionProfileMap?: () => Promise<SessionProfileMap>;
  setSessionProfileMap?: (map: SessionProfileMap) => Promise<void>;
  listProfiles: () => Promise<DashboardProfile[]>;
  createProfile: (name: string) => Promise<DashboardProfile>;
  cloneProfile: (profileId: string) => Promise<DashboardProfile>;
  deleteProfile: (profileId: string) => Promise<void>;
  renameProfile: (profileId: string, newName: string) => Promise<void>;
  switchProfile: (profileId: string) => Promise<void>;
  getCurrentProfile: () => Promise<DashboardProfile | null>;
  updateProfileTheme: (
    profileId: string,
    themeSettings: DashboardProfile['themeSettings']
  ) => Promise<void>;
  getDashboardForProfile: (
    profileId: string
  ) => Promise<DashboardLayout | null>;
  exportDashboardToFile: (dashboard: DashboardLayout) => Promise<boolean>;
  importDashboardFromFile: () => Promise<DashboardLayout | null>;
  openLogFolder: () => Promise<void>;
  exportLogFile: () => Promise<boolean>;
  stop: () => void;
  setAutoStart: (autoStart: boolean) => Promise<void>;
  onContainerBoundsInfo?: (
    callback: (value: ContainerBoundsInfo) => void
  ) => (() => void) | undefined;
  getDriverTagSettings?: () => Promise<DriverTagSettings | undefined>;
  saveDriverTagSettings?: (settings: DriverTagSettings) => Promise<void>;
  /** The local player's recent LMU races for the joker settings list. */
  getLmuEstimatedRaces?: () => Promise<LmuEstimatedRace[]>;
  /** Marks or unmarks one of those races as an LMU Event Joker. */
  setLmuEstimatedJoker?: (at: number, joker: boolean) => Promise<void>;
  getComponentServerPort?: () => Promise<number>;
  openWidgetSettings?: (widgetType: string) => Promise<void>;
  onNavigateToSettings?: (
    callback: (widgetType: string) => void
  ) => (() => void) | undefined;
}
