import {
  app,
  BrowserWindow,
  BrowserWindowConstructorOptions,
  screen,
} from 'electron';
import type {
  ActiveSimulator,
  DashboardLayout,
  DashboardWidget,
  ContainerBoundsInfo,
  GantryConfig,
  ProfileTransition,
} from '@irdashies/types';
import {
  fitLayoutToDisplay,
  isLayoutOnDisplay,
  isWidgetDisabledForSim,
} from '@irdashies/types';
import { getSimWidgetSupport } from './storage/simWidgetSupport';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Notification } from 'electron';
import { readData, writeData } from './storage/storage';
import {
  getDashboard,
  getCurrentProfileId,
  saveDashboard,
} from './storage/dashboards';

/**
 * Settings read outside a dashboard update must come from the profile the user
 * is actually on. Reading 'default' meant a setting toggled in any other
 * profile was shown as changed in the UI while the app kept acting on the
 * default profile's value - and for autostart that meant re-creating the
 * Windows Run entry on every launch after the user had turned it off.
 */
const activeDashboard = () => getDashboard(getCurrentProfileId());

// The renderer draws the header and drag region on every platform.
// The overlay exposes the native controls' safe area to the renderer,
// including the traffic lights on the left on macOS.
const APP_HEADER_TITLE_BAR = {
  titleBarStyle: 'hidden',
  titleBarOverlay: {
    color: '#141a21',
    symbolColor: '#cad5e2',
    // Leave the 48px renderer header's bottom border below native controls.
    height: 47,
  },
} satisfies BrowserWindowConstructorOptions;
import { getChromiumFlags, parseCustomSwitches } from './storage/chromiumFlags';
import {
  flushWindowMovementSaves,
  markCorrectedBounds,
  trackGantryWindowMovement,
  trackSettingsWindowMovement,
} from './trackWindowMovement';
import {
  readGantryWindowPlacement,
  withGantryWindowPlacement,
  type GantryWindowPlacement,
} from './gantryWindowPlacement';
import {
  defaultSettingsWindowBounds,
  sanitizeWindowBounds,
} from './windowBounds';
import {
  initializeSettingsWindowBounds,
  readSettingsWindowBounds,
} from './storage/settingsWindowBounds';
import logger from './logger';
import { mainText } from './i18n/mainLanguage';
import { createRendererPerfArguments } from './perfRendererArguments';
import {
  refreshSessionDataForVisibleWindow,
  type RendererDataSubscriptions,
} from './rendererDataVisibility';
import { hardenWindow } from './hardenWindow';

// used for Hot Module Replacement
declare const MAIN_WINDOW_VITE_DEV_SERVER_URL: string;
declare const MAIN_WINDOW_VITE_NAME: string;
declare const APP_GIT_HASH: string;

// Hosts allowed to attach as <webview> guests (Heart Rate widget only).
// Used by both will-attach-webview and will-redirect so the allowlist
// can't drift apart.
const HYPERATE_HOST_RE = /(^|\.)hyperate\.io$/i;
const isAllowedGuestHost = (urlStr: string): boolean => {
  try {
    return HYPERATE_HOST_RE.test(new URL(urlStr).hostname);
  } catch {
    return false;
  }
};

/**
 * Baseline hardening for every window that loads the app preload: deny popups
 * (external links go to the system browser) and refuse to navigate away from
 * the bundle.
 */
function applyBaselineSecurity(window: BrowserWindow, label: string): void {
  const rendererPath = path.join(
    __dirname,
    `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`
  );
  hardenWindow(window, {
    devServerUrl: MAIN_WINDOW_VITE_DEV_SERVER_URL,
    packagedRendererUrl: pathToFileURL(rendererPath).href,
    label,
  });
}

function getIconPath(): string {
  const isDev = !!MAIN_WINDOW_VITE_DEV_SERVER_URL;
  const basePath = isDev
    ? path.join(__dirname, '../../docs/assets/icons')
    : path.join(process.resourcesPath, 'icons');

  return path.join(basePath, 'logo.png');
}

export class OverlayManager {
  // Numeric display IDs retain the default topology; strings identify widget instances.
  private displayWindows = new Map<number | string, BrowserWindow>();
  private displayBoundsInfo = new Map<number | string, ContainerBoundsInfo>();
  private displayFullBounds = new Map<number | string, Electron.Rectangle>();
  private individualWindows = false;
  private overlayGeneration = 0;
  private readonly rendererFailures = new Map<
    number | string,
    { at: number; count: number; retryAt: number }
  >();
  private currentSettingsWindow: BrowserWindow | undefined;
  private gantryWindow: BrowserWindow | undefined;
  /** Last-applied enabled state, so syncGantryWindow only acts on changes. */
  private gantryEnabled = false;
  /** Last-applied always-on-top state of the current Gantry window. */
  private gantryPinned: boolean | undefined;
  private currentDashboard: DashboardLayout | undefined;
  /** Benchmark empty renderers against the same window layout as the full run. */
  private windowLayoutOverride: DashboardLayout | undefined;
  /**
   * The running simulator, or null while none is detected. Widgets the sim
   * cannot support are treated as switched off, so no window is created for
   * them and the user's own enabled setting is left untouched.
   */
  private activeSimulator: ActiveSimulator | null = null;

  /**
   * A widget shows only when the user enabled it AND the running sim supports
   * it. Both render paths go through this so a sim-disabled widget is
   * indistinguishable from one switched off.
   */
  private isWidgetVisible(widget: {
    id: string;
    type?: string;
    enabled: boolean;
  }): boolean {
    if (!widget.enabled) return false;
    return !isWidgetDisabledForSim(
      getSimWidgetSupport(),
      widget.type ?? widget.id,
      this.activeSimulator
    );
  }

  /** Gantry-only widgets live in the Gantry window, so no overlay needs them. */
  private isOnOverlay(widget: DashboardWidget): boolean {
    return widget.placement !== 'gantry' && this.isWidgetVisible(widget);
  }

  /**
   * Records the running simulator and rebuilds the overlays, because the set of
   * supported widgets just changed: ones the previous sim blocked come back if
   * the user had them enabled, and ones this sim cannot show go away.
   */
  public setActiveSimulator(simulator: ActiveSimulator | null): void {
    if (simulator === this.activeSimulator) return;
    this.activeSimulator = simulator;
    this.publishMessage('simulatorChanged', simulator);
    if (this.currentDashboard) {
      // Overlays only. createSettingsWindow show()s and focus()es an existing
      // window, so refreshing with the default would drag a settings window the
      // user had hidden to the tray back to the front every time the sim
      // changed -- including when auto-detection settles mid-session.
      this.forceRefreshOverlays(this.currentDashboard, {
        createSettingsWindow: false,
      });
    }
  }
  private isLocked = true;
  private isQuitting = false;
  private skipTaskbar = true;
  private overlayAlwaysOnTop = true;
  private hasSingleInstanceLock = false;
  private resolveLanguageReady!: () => void;
  /** Windows ask for their language as they open; see markLanguageReady. */
  private readonly languageReady = new Promise<void>((resolve) => {
    this.resolveLanguageReady = resolve;
  });
  private onWindowReadyCallbacks = new Set<(windowId: string) => void>();
  private rendererDataSubscriptions?: RendererDataSubscriptions;
  private latestSessionData: unknown;
  private latestProfileTransition?: ProfileTransition;
  private displayChangeTimer?: ReturnType<typeof setTimeout>;
  private watchingDisplays = false;
  /**
   * Last running state broadcast. Bridges publish this only on a change, so a
   * window opened mid-session would never hear one; it asks for this instead.
   */
  private latestRunningState = false;

  /** Padding around the widget bounding box when shrink-wrapping */
  private static readonly SHRINK_WRAP_PADDING = 20;

  public getVersion(): string {
    const version = app.getVersion();
    const gitHash = typeof APP_GIT_HASH !== 'undefined' ? APP_GIT_HASH : 'dev';
    return `${version}+${gitHash}`;
  }

  public setWindowLayoutOverride(layout: DashboardLayout): void {
    this.windowLayoutOverride = layout;
  }

  /**
   * Get all display overlay windows
   */
  public getOverlays(): { window: BrowserWindow }[] {
    const result: { window: BrowserWindow }[] = [];
    for (const win of this.displayWindows.values()) {
      if (!win.isDestroyed()) {
        result.push({ window: win });
      }
    }
    return result;
  }

  /**
   * Overlay windows are built per display, so switching a monitor off or on
   * while the app runs leaves them sized for displays that no longer exist —
   * and widgets from a removed monitor never reach the primary. Rebuild once
   * the display set settles (Windows fires several events per change).
   */
  private watchDisplayChanges(): void {
    if (this.watchingDisplays) return;
    this.watchingDisplays = true;
    const rebuild = () => {
      clearTimeout(this.displayChangeTimer);
      this.displayChangeTimer = setTimeout(() => {
        if (this.isQuitting || !this.currentDashboard) return;
        logger.info('[OverlayManager] Displays changed, rebuilding overlays');
        this.forceRefreshOverlays(this.currentDashboard, {
          createSettingsWindow: false,
        });
      }, 1000);
    };
    screen.on('display-added', rebuild);
    screen.on('display-removed', rebuild);
    screen.on('display-metrics-changed', (_event, _display, changed) => {
      if (changed.includes('bounds') || changed.includes('scaleFactor'))
        rebuild();
    });
  }

  /**
   * Create one overlay window per display
   */
  public createOverlays(
    dashboardLayout: DashboardLayout,
    options: { createSettingsWindow?: boolean } = {}
  ): void {
    dashboardLayout = this.windowLayoutOverride ?? dashboardLayout;
    this.currentDashboard = dashboardLayout;
    const { generalSettings } = dashboardLayout;
    this.skipTaskbar = generalSettings?.skipTaskbar ?? true;
    this.overlayAlwaysOnTop = generalSettings?.overlayAlwaysOnTop ?? true;
    this.individualWindows =
      this.isLocked && generalSettings?.overlayWindowMode === 'widget';

    this.watchDisplayChanges();

    const allDisplays = screen.getAllDisplays();
    const primaryDisplay = screen.getPrimaryDisplay();

    logger.info(`[OverlayManager] Found ${allDisplays.length} display(s):`);
    for (const display of allDisplays) {
      const isPrimary = display.id === primaryDisplay.id;
      logger.info(
        `  Display ${display.id}${isPrimary ? ' (PRIMARY)' : ''}: bounds=${JSON.stringify(display.bounds)}`
      );
    }

    if (this.individualWindows) {
      this.syncWidgetWindows(dashboardLayout);
    } else {
      const displaysWithWidgets = this.overlayDisplayIds(
        dashboardLayout,
        allDisplays,
        primaryDisplay.id
      );
      for (const display of allDisplays) {
        if (!displaysWithWidgets.has(display.id)) {
          logger.info(
            `[OverlayManager] Skipping display ${display.id} — no widgets assigned`
          );
          continue;
        }
        const isPrimary = display.id === primaryDisplay.id;
        this.createWindowForDisplay(display, isPrimary);
      }
    }

    if (options.createSettingsWindow !== false) {
      const startMinimized = generalSettings?.startMinimized ?? false;
      this.createSettingsWindow(undefined, { startHidden: startMinimized });
    }

    // Separate framed window, only created when the Gantry widget is enabled.
    this.syncGantryWindow(dashboardLayout);
  }

  /**
   * Create a transparent overlay window sized exactly to one display
   */
  private createWindowForDisplay(
    display: Electron.Display,
    isPrimary: boolean,
    widget?: DashboardWidget
  ): BrowserWindow | undefined {
    const windowId = widget ? `widget:${widget.id}` : display.id;
    const generation = this.overlayGeneration;
    const createdAt = Date.now();
    const failure = this.rendererFailures.get(windowId);
    if (failure && createdAt < failure.retryAt) return;
    const existing = this.displayWindows.get(windowId);
    if (existing && !existing.isDestroyed()) {
      return existing;
    }

    const widgetLayout = widget && this.getIndividualWidgetLayout(widget);
    const expectedBounds = widgetLayout
      ? this.individualWidgetBounds(widgetLayout)
      : {
          x: display.bounds.x,
          y: display.bounds.y,
          width: display.bounds.width,
          height: display.bounds.height,
        };

    // Store full display bounds for shrink-wrap / expand toggling
    this.displayFullBounds.set(windowId, { ...expectedBounds });

    logger.info(
      `[OverlayManager] Creating window for ${widget ? windowId : `display ${display.id}`}${isPrimary ? ' (PRIMARY)' : ''}: x=${expectedBounds.x}, y=${expectedBounds.y}, ${expectedBounds.width}x${expectedBounds.height}`
    );

    const browserWindow = new BrowserWindow({
      x: expectedBounds.x,
      y: expectedBounds.y,
      width: expectedBounds.width,
      height: expectedBounds.height,
      title: widget
        ? `irDashies - ${widget.id}`
        : `irDashies - ${display.id}${isPrimary ? ' (Primary)' : ''})`,
      transparent: true,
      frame: false,
      skipTaskbar: this.skipTaskbar,
      focusable: true, // for OpenKneeboard/VR
      resizable: false,
      movable: false,
      roundedCorners: false,
      hasShadow: false,
      show: false,
      alwaysOnTop: this.overlayAlwaysOnTop,
      backgroundColor: '#00000000',
      icon: getIconPath(),
      webPreferences: {
        preload: path.join(__dirname, 'preload.cjs'),
        backgroundThrottling: false,
        additionalArguments: createRendererPerfArguments(),
        // Overlay windows are click-through whenever overlays are locked (see
        // setIgnoreMouseEvents below), so this renderer can never receive a user
        // gesture and Chromium would keep any AudioContext suspended forever —
        // silencing the Lap Trace brake-point cues. Global-by-design for the
        // same reason as webviewTag: webPreferences are fixed at window creation
        // and any widget can land on any display. No third-party page is ever
        // loaded here, so nothing else can autoplay.
        autoplayPolicy: 'no-user-gesture-required',
        // Enables the <webview> used by the Heart Rate widget to embed
        // HypeRate's overlay and inject transparent-background CSS (the same
        // technique OBS uses). Global-by-design: webPreferences are fixed at
        // window-creation and any widget can land on any display, so this is
        // set on every overlay window. Attachable guests are constrained to
        // hyperate.io by the will-attach-webview allowlist below, and guests
        // run with sandbox + contextIsolation + no node integration + an
        // isolated session partition (see HeartRateEmbed).
        webviewTag: true,
      },
    });

    browserWindow.setBounds(expectedBounds);

    applyBaselineSecurity(browserWindow, `Display ${display.id}`);

    // Harden the <webview> used by the Heart Rate widget: keep the guest on
    // secure defaults and only allow HypeRate hosts to attach.
    browserWindow.webContents.on(
      'will-attach-webview',
      (event, webPreferences, params) => {
        delete webPreferences.preload;
        webPreferences.nodeIntegration = false;
        webPreferences.contextIsolation = true;
        webPreferences.sandbox = true;
        if (!isAllowedGuestHost(params.src)) {
          event.preventDefault();
        }
      }
    );

    // Contain the guest after attachment: no popups, no navigating away, and
    // no cross-origin redirects (3xx fires will-redirect, not will-navigate).
    browserWindow.webContents.on('did-attach-webview', (_event, guest) => {
      guest.setWindowOpenHandler(() => ({ action: 'deny' }));
      guest.on('will-navigate', (e, url) => {
        if (!isAllowedGuestHost(url)) e.preventDefault();
      });
      guest.on('will-redirect', (e, url) => {
        if (!isAllowedGuestHost(url)) e.preventDefault();
      });
    });

    browserWindow.on('page-title-updated', (evt) => {
      evt.preventDefault();
    });

    browserWindow.setIgnoreMouseEvents(this.isLocked);
    browserWindow.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: true,
    });

    // The overlays and the settings window use a deliberate two-level scheme:
    // overlays at 'screen-saver' 1, and the settings window raised to
    // 'screen-saver' 2 during edit mode so it sits above them (see
    // toggleLockOverlays). The constructor's `alwaysOnTop` flag alone puts the
    // window in a lower band than either, so the settings window — and a
    // fullscreen sim — end up above the overlays instead of below.
    //
    // Guarded on the setting so it still honours the user's choice, which is
    // what the constructor flag above was changed to do.
    if (this.overlayAlwaysOnTop) {
      browserWindow.setAlwaysOnTop(true, 'screen-saver', 1);
    }

    if (MAIN_WINDOW_VITE_DEV_SERVER_URL) {
      if (widget) {
        const url = new URL(MAIN_WINDOW_VITE_DEV_SERVER_URL);
        url.hash = '/overlay-widget';
        browserWindow.loadURL(url.href);
      } else {
        browserWindow.loadURL(MAIN_WINDOW_VITE_DEV_SERVER_URL);
      }
    } else {
      const rendererFile = path.join(
        __dirname,
        `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`
      );
      if (widget)
        browserWindow.loadFile(rendererFile, { hash: '/overlay-widget' });
      else browserWindow.loadFile(rendererFile);
    }

    this.displayWindows.set(windowId, browserWindow);
    browserWindow.on('show', () => {
      refreshSessionDataForVisibleWindow(
        browserWindow,
        this.rendererDataSubscriptions,
        this.latestSessionData
      );
    });
    browserWindow.on('closed', () => {
      logger.info(`Display ${display.id} overlay window closed`);
      // A rebuild may already have put a new window under this id
      if (this.displayWindows.get(windowId) === browserWindow) {
        this.displayWindows.delete(windowId);
        this.displayBoundsInfo.delete(windowId);
        this.displayFullBounds.delete(windowId);
      }
    });

    browserWindow.webContents.on('render-process-gone', (_event, details) => {
      if (
        this.isQuitting ||
        this.displayWindows.get(windowId) !== browserWindow
      )
        return;

      const now = Date.now();
      const previous = this.rendererFailures.get(windowId);
      const count =
        previous && now - previous.at < 60000 ? previous.count + 1 : 1;
      const retryMs = Math.min(30000, 1000 * 2 ** (count - 1));
      for (const [id, failure] of this.rendererFailures) {
        if (now - failure.at >= 60000) this.rendererFailures.delete(id);
      }
      this.rendererFailures.set(windowId, {
        at: now,
        count,
        retryAt: now + retryMs,
      });
      logger.error(
        `[OverlayManager] Renderer process gone for display ${display.id}${isPrimary ? ' (PRIMARY)' : ''}: reason=${details.reason}, exitCode=${details.exitCode}`,
        {
          mode: widget ? 'widget' : 'display',
          uptimeMs: now - createdAt,
          count,
          retryMs,
        }
      );
      // Clean up stale entry so recreate doesn't early-return
      this.displayWindows.delete(windowId);
      this.displayBoundsInfo.delete(windowId);
      this.displayFullBounds.delete(windowId);
      if (!browserWindow.isDestroyed()) browserWindow.destroy();

      // Give Electron time to clean up and slow repeated crash/restart cycles.
      const retry = () => {
        if (this.isQuitting || this.overlayGeneration !== generation) return;
        const remaining = now + retryMs - Date.now();
        if (remaining > 0) {
          setTimeout(retry, remaining);
          return;
        }
        logger.info(
          `[OverlayManager] Recreating renderer for display ${display.id}`
        );
        if (this.currentDashboard)
          this.ensureDisplayWindows(this.currentDashboard);
      };
      setTimeout(retry, retryMs);
    });

    browserWindow.on('unresponsive', () => {
      logger.warn(
        `[OverlayManager] Renderer unresponsive for display ${display.id}${isPrimary ? ' (PRIMARY)' : ''}`
      );
    });

    browserWindow.on('responsive', () => {
      logger.info(
        `[OverlayManager] Renderer responsive again for display ${display.id}${isPrimary ? ' (PRIMARY)' : ''}`
      );
    });

    // Track readiness of both events to avoid race condition
    let boundsReady = false;
    let pageLoaded = false;
    const isCurrentWindow = () =>
      !browserWindow.isDestroyed() &&
      this.overlayGeneration === generation &&
      this.displayWindows.get(windowId) === browserWindow;

    const sendBoundsIfReady = () => {
      if (!boundsReady || !pageLoaded) return;
      if (!isCurrentWindow()) return;

      const boundsInfo = this.displayBoundsInfo.get(windowId);
      browserWindow.webContents.send('containerBoundsInfo', boundsInfo);
      this.onWindowReadyCallbacks.forEach((cb) =>
        cb(widget ? String(windowId) : `display-${display.id}`)
      );

      if (this.isLocked) {
        this.updateOverlayBounds();
      }
    };

    browserWindow.once('ready-to-show', () => {
      if (!isCurrentWindow()) return;

      browserWindow.setPosition(expectedBounds.x, expectedBounds.y);
      browserWindow.setSize(expectedBounds.width, expectedBounds.height);
      browserWindow.showInactive();

      const actualBounds = browserWindow.getBounds();
      const offset = {
        x: actualBounds.x - expectedBounds.x,
        y: actualBounds.y - expectedBounds.y,
      };

      const allDisplayBounds = screen
        .getAllDisplays()
        .map((d) => ({ ...d.bounds }));

      const boundsInfo: ContainerBoundsInfo = {
        expected: expectedBounds,
        actual: actualBounds,
        offset,
        displayId: display.id,
        isPrimary,
        displayBounds: { ...expectedBounds },
        allDisplayBounds,
        ...(widget && { widgetId: widget.id, widgetLayout }),
      };

      this.displayBoundsInfo.set(windowId, boundsInfo);

      logger.info(
        `[OverlayManager] Display ${display.id} final bounds: x=${actualBounds.x}, y=${actualBounds.y}, ${actualBounds.width}x${actualBounds.height}`
      );

      if (offset.x !== 0 || offset.y !== 0) {
        logger.warn(
          `[OverlayManager] Display ${display.id} OS constrained position! Offset: (${offset.x}, ${offset.y})`
        );
      }

      boundsReady = true;
      sendBoundsIfReady();
    });

    browserWindow.webContents.on('did-finish-load', () => {
      if (!isCurrentWindow()) return;

      if (!pageLoaded) {
        // First load: coordinate with ready-to-show before sending bounds
        pageLoaded = true;
        sendBoundsIfReady();
      } else {
        // Subsequent reload (e.g., Vite HMR after a branch switch in dev mode).
        // Re-send containerBoundsInfo and re-trigger ready callbacks so the SDK
        // bridge re-sends runningState/telemetry/sessionData to the reloaded renderer.
        const boundsInfo = this.displayBoundsInfo.get(windowId);
        if (boundsInfo) {
          browserWindow.webContents.send('containerBoundsInfo', boundsInfo);
        }
        this.onWindowReadyCallbacks.forEach((cb) =>
          cb(widget ? String(windowId) : `display-${display.id}`)
        );
      }
    });

    return browserWindow;
  }

  /**
   * Get the primary display's bounds info (backward compatibility)
   */
  public getContainerBoundsInfo(): ContainerBoundsInfo | null {
    const primaryDisplay = screen.getPrimaryDisplay();
    return this.displayBoundsInfo.get(primaryDisplay.id) ?? null;
  }

  /** Seed state after a renderer mounts, including windows rebuilt in edit mode. */
  public sendOverlayState(sender: Electron.WebContents): void {
    if (sender.isDestroyed()) return;
    if (this.latestProfileTransition) {
      sender.send('profileTransition', this.latestProfileTransition);
    }
    sender.send('editModeToggled', !this.isLocked);
    for (const [id, win] of this.displayWindows) {
      if (win.isDestroyed() || win.webContents.id !== sender.id) continue;
      const bounds = this.displayBoundsInfo.get(id);
      if (bounds) sender.send('containerBoundsInfo', bounds);
      break;
    }
  }

  /** Keep cross-screen layouts intact; recover only completely off-screen widgets. */
  private getIndividualWidgetLayout(
    widget: DashboardWidget
  ): DashboardWidget['layout'] {
    const layout = widget.layout;
    const intersectsDisplay = screen
      .getAllDisplays()
      .some(
        ({ bounds }) =>
          layout.x < bounds.x + bounds.width &&
          layout.x + layout.width > bounds.x &&
          layout.y < bounds.y + bounds.height &&
          layout.y + layout.height > bounds.y
      );
    return intersectsDisplay
      ? layout
      : fitLayoutToDisplay(layout, screen.getPrimaryDisplay().bounds);
  }

  private individualWidgetBounds(
    layout: DashboardWidget['layout']
  ): Electron.Rectangle {
    const pad = OverlayManager.SHRINK_WRAP_PADDING;
    const x = Math.floor(layout.x - pad);
    const y = Math.floor(layout.y - pad);
    return {
      x,
      y,
      width: Math.ceil(layout.x + layout.width + pad) - x,
      height: Math.ceil(layout.y + layout.height + pad) - y,
    };
  }

  private syncWidgetWindows(dashboard: DashboardLayout): void {
    const widgets = dashboard.widgets.filter(
      (widget) =>
        this.isOnOverlay(widget) && (widget.type ?? widget.id) !== 'gantry'
    );
    const ids = new Set(widgets.map((widget) => `widget:${widget.id}`));
    for (const [id, win] of this.displayWindows) {
      if (typeof id === 'string' && ids.has(id)) continue;
      this.displayWindows.delete(id);
      this.displayBoundsInfo.delete(id);
      this.displayFullBounds.delete(id);
      if (!win.isDestroyed()) win.close();
    }
    const displays = screen.getAllDisplays();
    const primary = screen.getPrimaryDisplay();
    for (const widget of widgets) {
      const display =
        displays.find((d) => isLayoutOnDisplay(widget.layout, d.bounds)) ??
        primary;
      this.createWindowForDisplay(display, display.id === primary.id, widget);
    }
    this.updateOverlayBounds();
  }

  /**
   * Compute the bounding box of all enabled widgets assigned to a given display.
   * Returns null if there are no widgets for the display.
   */
  private computeWidgetBounds(
    displayId: number,
    dashboard: DashboardLayout,
    displayBounds: Electron.Rectangle
  ): Electron.Rectangle | null {
    const primaryDisplay = screen.getPrimaryDisplay();
    const isPrimary = displayId === primaryDisplay.id;

    const allDisplayBounds = screen.getAllDisplays().map((d) => d.bounds);
    // Same assignment as useWidgetsForThisDisplay: widgets on no connected
    // display render on the primary, moved inside it.
    const widgetsForDisplay = dashboard.widgets.flatMap((widget) => {
      if (!this.isOnOverlay(widget)) return [];
      if (isLayoutOnDisplay(widget.layout, displayBounds)) return [widget];
      if (!isPrimary) return [];
      if (allDisplayBounds.some((b) => isLayoutOnDisplay(widget.layout, b)))
        return [];
      return [
        { ...widget, layout: fitLayoutToDisplay(widget.layout, displayBounds) },
      ];
    });

    if (widgetsForDisplay.length === 0) return null;

    const pad = OverlayManager.SHRINK_WRAP_PADDING;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    for (const widget of widgetsForDisplay) {
      minX = Math.min(minX, widget.layout.x);
      minY = Math.min(minY, widget.layout.y);
      maxX = Math.max(maxX, widget.layout.x + widget.layout.width);
      maxY = Math.max(maxY, widget.layout.y + widget.layout.height);
    }

    const x = Math.max(displayBounds.x, Math.floor(minX - pad));
    const y = Math.max(displayBounds.y, Math.floor(minY - pad));
    const right = Math.min(
      displayBounds.x + displayBounds.width,
      Math.ceil(maxX + pad)
    );
    const bottom = Math.min(
      displayBounds.y + displayBounds.height,
      Math.ceil(maxY + pad)
    );

    return { x, y, width: right - x, height: bottom - y };
  }

  /**
   * Shrink-wrap or expand overlay windows based on edit mode.
   * When locked (not editing), windows shrink to the bounding box of their widgets.
   * When unlocked (editing), windows expand to full display bounds.
   */
  public updateOverlayBounds(dashboard?: DashboardLayout): void {
    if (dashboard) {
      this.currentDashboard = dashboard;
    }
    if (!this.currentDashboard) return;

    for (const [displayId, win] of this.displayWindows.entries()) {
      if (win.isDestroyed()) continue;

      const fullBounds = this.displayFullBounds.get(displayId);
      if (!fullBounds) continue;

      let targetBounds: Electron.Rectangle;

      if (typeof displayId === 'string') {
        const info = this.displayBoundsInfo.get(displayId);
        const widget = this.currentDashboard.widgets.find(
          (w) => w.id === info?.widgetId
        );
        if (!widget) continue;
        const layout = this.getIndividualWidgetLayout(widget);
        if (info) info.widgetLayout = layout;
        targetBounds = this.individualWidgetBounds(layout);
      } else if (!this.isLocked) {
        targetBounds = fullBounds;
      } else {
        const widgetBounds = this.computeWidgetBounds(
          displayId,
          this.currentDashboard,
          fullBounds
        );
        targetBounds = widgetBounds ?? fullBounds;
      }

      const currentBounds = win.getBounds();
      if (
        currentBounds.x === targetBounds.x &&
        currentBounds.y === targetBounds.y &&
        currentBounds.width === targetBounds.width &&
        currentBounds.height === targetBounds.height
      ) {
        continue;
      }

      win.setBounds(targetBounds);

      const actualBounds = win.getBounds();
      const boundsInfo = this.displayBoundsInfo.get(displayId);
      if (boundsInfo) {
        boundsInfo.expected = targetBounds;
        boundsInfo.actual = actualBounds;
        boundsInfo.offset = {
          x: actualBounds.x - targetBounds.x,
          y: actualBounds.y - targetBounds.y,
        };
        win.webContents.send('containerBoundsInfo', boundsInfo);
      }
    }
  }

  /**
   * Toggle edit mode - enables/disables mouse interaction with overlays
   */
  public toggleLockOverlays(): boolean {
    this.isLocked = !this.isLocked;

    // Shared screen windows preserve the existing drag/resize coordinate space.
    // Tight individual windows are restored after editing, including spans.
    if (
      this.currentDashboard?.generalSettings?.overlayWindowMode === 'widget'
    ) {
      this.forceRefreshOverlays(this.currentDashboard, {
        createSettingsWindow: false,
      });
    } else if (this.currentDashboard) {
      this.ensureDisplayWindows(this.currentDashboard);
    }

    if (!this.isLocked) {
      this.updateOverlayBounds();
    }

    for (const win of this.displayWindows.values()) {
      if (win.isDestroyed()) continue;
      win.setIgnoreMouseEvents(this.isLocked);
      win.webContents.send('editModeToggled', !this.isLocked);
      if (!this.isLocked) {
        win.focus();
      }
    }

    if (this.isLocked) {
      this.updateOverlayBounds();
    }

    // Raise settings window to layer 2 during edit mode so it appears above
    // overlay windows (layer 1); revert to normal layering when not editing.
    if (
      this.currentSettingsWindow &&
      !this.currentSettingsWindow.isDestroyed()
    ) {
      if (!this.isLocked) {
        this.currentSettingsWindow.setAlwaysOnTop(true, 'screen-saver', 2);
      } else {
        this.currentSettingsWindow.setAlwaysOnTop(false);
      }
    }

    return this.isLocked;
  }

  /**
   * Send a message to the container window and settings window
   */
  // High-frequency messages that only the overlay container needs.
  //
  // `runningState` is deliberately not in here: it is published only when the
  // value changes, and the settings window needs it to tell "iRacing is
  // feeding us" from "iRacing is closed" in its header.
  private static readonly OVERLAY_ONLY_MESSAGES = new Set([
    'telemetryInspector:telemetry',
  ]);

  private sendToOverlayWindow(
    win: BrowserWindow,
    key: string,
    value: unknown,
    feedHiddenSession = false,
    ...args: unknown[]
  ): void {
    if (win.isDestroyed()) return;
    const stream =
      key === 'telemetryInspector:telemetry'
        ? 'telemetryInspector'
        : key === 'sessionData'
          ? 'sessionData'
          : undefined;
    if (
      stream &&
      (((stream !== 'sessionData' || !feedHiddenSession) && !win.isVisible()) ||
        !this.rendererDataSubscriptions?.has(win.webContents.id, stream))
    ) {
      return;
    }
    try {
      win.webContents.send(key, value, ...args);
    } catch (error) {
      logger.error(`Failed to send message ${key} to overlay window`, error);
    }
  }

  public publishMessage(key: string, value: unknown, ...args: unknown[]): void {
    if (key === 'sessionData') this.latestSessionData = value;
    if (key === 'runningState') this.latestRunningState = Boolean(value);

    for (const win of this.displayWindows.values()) {
      this.sendToOverlayWindow(win, key, value, false, ...args);
    }

    // The Gantry consumes telemetry and session data, so it is forwarded
    // everything — before the settings-window guard below. Session data goes to
    // it even while hidden: it has to hold the whole session off screen.
    if (this.gantryWindow && !this.gantryWindow.isDestroyed()) {
      this.sendToOverlayWindow(this.gantryWindow, key, value, true, ...args);
    }

    // Skip high-frequency telemetry messages for the settings window
    if (OverlayManager.OVERLAY_ONLY_MESSAGES.has(key)) {
      return;
    }

    if (
      this.currentSettingsWindow &&
      !this.currentSettingsWindow.isDestroyed()
    ) {
      try {
        this.currentSettingsWindow.webContents.send(key, value, ...args);
      } catch (e) {
        logger.error(`Failed to send message ${key} to settings window`, e);
      }
    }
  }

  public setRendererDataSubscriptions(
    subscriptions: RendererDataSubscriptions
  ): void {
    this.rendererDataSubscriptions = subscriptions;
  }

  public clearLatestSessionData(): void {
    this.latestSessionData = undefined;
  }

  /** The most recent session broadcast, or undefined when disconnected. */
  public getLatestSessionData(): unknown {
    return this.latestSessionData;
  }

  /**
   * Whether a simulator is currently feeding telemetry.
   *
   * Pulled by a renderer once it has subscribed, rather than pushed to it on
   * load: a push cannot be timed reliably, because the page's load event -- the
   * earliest signal the main process gets -- still precedes React mounting and
   * registering its IPC listener, and nothing buffers a message sent before
   * then.
   */
  public getRunningState(): boolean {
    return this.latestRunningState;
  }

  public publishProfileTransition(transition: ProfileTransition): void {
    this.latestProfileTransition = transition.hidden ? transition : undefined;
    this.publishMessage('profileTransition', transition);
  }

  /**
   * Sends the cached session to a subscribed sender window. Visible windows
   * only, except the Gantry and the settings window, which are fed while
   * hidden. The settings window subscribes before ready-to-show reveals it and
   * has no resend on show, and LMU republishes the session only when its
   * signature changes, so a skipped seed could leave it without a session.
   */
  public seedSessionData(sender: Electron.WebContents): boolean {
    const win = BrowserWindow.fromWebContents(sender);
    if (!win) return false;
    return refreshSessionDataForVisibleWindow(
      win,
      this.rendererDataSubscriptions,
      this.latestSessionData,
      this.isGantryWebContents(sender) || this.isSettingsWebContents(sender)
    );
  }

  public isSettingsWebContents(webContents: Electron.WebContents): boolean {
    const win = this.currentSettingsWindow;
    return !!win && !win.isDestroyed() && win.webContents.id === webContents.id;
  }

  /**
   * Whether this renderer is the Gantry's. It is fed every channel while
   * minimised or hidden, so it holds the whole session whenever it is shown.
   */
  public isGantryWebContents(webContents: Electron.WebContents): boolean {
    const win = this.gantryWindow;
    return !!win && !win.isDestroyed() && win.webContents.id === webContents.id;
  }

  public hasTelemetryInspectorSubscribers(): boolean {
    const subscriptions = this.rendererDataSubscriptions;
    if (!subscriptions) return false;
    for (const win of this.displayWindows.values()) {
      if (
        !win.isDestroyed() &&
        win.isVisible() &&
        subscriptions.has(win.webContents.id, 'telemetryInspector')
      ) {
        return true;
      }
    }
    const gantry = this.gantryWindow;
    if (
      gantry &&
      !gantry.isDestroyed() &&
      gantry.isVisible() &&
      subscriptions.has(gantry.webContents.id, 'telemetryInspector')
    ) {
      return true;
    }
    const settings = this.currentSettingsWindow;
    return (
      !!settings &&
      !settings.isDestroyed() &&
      settings.isVisible() &&
      subscriptions.has(settings.webContents.id, 'telemetryInspector')
    );
  }

  /** Seed only the ready window, retaining the normal subscription policy. */
  public publishMessageToOverlay(
    id: string,
    key: string,
    value: unknown
  ): void {
    const windowId = id.startsWith('display-') ? Number(id.slice(8)) : id;
    const win =
      id === 'gantry' ? this.gantryWindow : this.displayWindows.get(windowId);
    if (!win || win.isDestroyed()) return;
    if (key === 'sessionData') this.latestSessionData = value;
    if (key === 'runningState') this.latestRunningState = Boolean(value);
    this.sendToOverlayWindow(win, key, value, id === 'gantry');
  }

  public onOverlayReady(callback: (id: string) => void) {
    this.onWindowReadyCallbacks.add(callback);
    return () => this.onWindowReadyCallbacks.delete(callback);
  }

  /**
   * Close all display overlay windows
   */
  public closeAllOverlays(): void {
    this.overlayGeneration++;
    this.rendererFailures.clear();
    for (const win of this.displayWindows.values()) {
      if (!win.isDestroyed()) {
        win.close();
      }
    }
    this.displayWindows.clear();
    this.displayBoundsInfo.clear();
    this.displayFullBounds.clear();
  }

  public markQuitting(): void {
    this.isQuitting = true;
  }

  public quitApp(): void {
    if (this.isQuitting) return;

    flushWindowMovementSaves();
    this.isQuitting = true;
    this.closeAllOverlays();

    if (
      this.currentSettingsWindow &&
      !this.currentSettingsWindow.isDestroyed()
    ) {
      this.currentSettingsWindow.destroy();
      this.currentSettingsWindow = undefined;
    }

    if (this.gantryWindow && !this.gantryWindow.isDestroyed()) {
      this.gantryWindow.destroy();
      this.gantryWindow = undefined;
    }

    app.quit();
  }

  private overlayDisplayIds(
    dashboard: DashboardLayout,
    displays: Electron.Display[],
    primaryId: number
  ): Set<number> {
    const ids = new Set<number>();
    if (!this.isLocked) ids.add(primaryId);
    for (const widget of dashboard.widgets) {
      if (!this.isOnOverlay(widget)) continue;
      ids.add(primaryId);
      const assigned = displays.find((display) =>
        isLayoutOnDisplay(widget.layout, display.bounds)
      );
      if (assigned) ids.add(assigned.id);
    }
    return ids;
  }

  public ensureDisplayWindows(dashboardLayout: DashboardLayout): void {
    dashboardLayout = this.windowLayoutOverride ?? dashboardLayout;
    const individual =
      this.isLocked &&
      dashboardLayout.generalSettings?.overlayWindowMode === 'widget';
    if (individual !== this.individualWindows) {
      this.forceRefreshOverlays(dashboardLayout, {
        createSettingsWindow: false,
      });
      return;
    }
    this.currentDashboard = dashboardLayout;
    if (individual) {
      this.syncWidgetWindows(dashboardLayout);
      return;
    }
    const allDisplays = screen.getAllDisplays();
    const primaryDisplay = screen.getPrimaryDisplay();

    const displaysWithWidgets = this.overlayDisplayIds(
      dashboardLayout,
      allDisplays,
      primaryDisplay.id
    );
    if (this.isLocked) {
      for (const [displayId, window] of this.displayWindows) {
        if (typeof displayId !== 'number' || displaysWithWidgets.has(displayId))
          continue;
        this.displayWindows.delete(displayId);
        this.displayBoundsInfo.delete(displayId);
        this.displayFullBounds.delete(displayId);
        if (!window.isDestroyed()) window.close();
      }
    }

    for (const display of allDisplays) {
      if (!displaysWithWidgets.has(display.id)) continue;
      const existing = this.displayWindows.get(display.id);
      if (existing && !existing.isDestroyed()) continue;
      const isPrimary = display.id === primaryDisplay.id;
      this.createWindowForDisplay(display, isPrimary);
    }

    if (this.isLocked) {
      this.updateOverlayBounds();
    }
  }

  /**
   * Ensure at least one overlay window exists per active display.
   * Widget visibility is handled by the React OverlayContainer.
   */
  public closeOrCreateWindows(dashboardLayout?: DashboardLayout): void {
    if (this.isQuitting) return;
    if (dashboardLayout) {
      this.ensureDisplayWindows(dashboardLayout);
      // The Gantry is not an OverlayContainer widget, so it has to be opened
      // and closed here rather than by the renderer toggling visibility.
      this.syncGantryWindow(dashboardLayout);
      return;
    }
    if (this.currentDashboard) {
      this.ensureDisplayWindows(this.currentDashboard);
      return;
    }
    if (this.displayWindows.size === 0) {
      const allDisplays = screen.getAllDisplays();
      const primaryDisplay = screen.getPrimaryDisplay();
      for (const display of allDisplays) {
        const isPrimary = display.id === primaryDisplay.id;
        this.createWindowForDisplay(display, isPrimary);
      }
    }
  }

  /**
   * Force refresh by closing all overlay windows and recreating them
   */
  public forceRefreshOverlays(
    dashboardLayout?: DashboardLayout,
    options: { createSettingsWindow?: boolean } = {}
  ): void {
    dashboardLayout ??= this.currentDashboard;
    this.closeAllOverlays();
    if (dashboardLayout) {
      this.createOverlays(dashboardLayout, options);
    } else {
      const allDisplays = screen.getAllDisplays();
      const primaryDisplay = screen.getPrimaryDisplay();
      for (const display of allDisplays) {
        const isPrimary = display.id === primaryDisplay.id;
        this.createWindowForDisplay(display, isPrimary);
      }
    }
  }

  public focusSettingsWindow(widgetType?: string): void {
    if (
      !this.currentSettingsWindow ||
      this.currentSettingsWindow.isDestroyed()
    ) {
      this.currentSettingsWindow = this.createSettingsWindow(widgetType);
      return;
    }
    const win = this.currentSettingsWindow;
    if (win.isMinimized()) {
      win.restore();
    }
    win.show();
    win.focus();
    if (widgetType) {
      win.webContents.send('navigateToSettings', widgetType);
    }
  }

  /**
   * Check dashboard settings and disable hardware acceleration if configured.
   * Must be called before the app is ready.
   */
  public setupHardwareAcceleration(): void {
    const dashboard = activeDashboard();
    if (dashboard?.generalSettings?.disableHardwareAcceleration) {
      app.disableHardwareAcceleration();
    }
  }

  /**
   * Apply user-configured Chromium command-line switches.
   * Must be called before the app is ready, as Chromium reads switches
   * during GPU process initialization.
   */
  public setupChromiumFlags(): void {
    const flags = getChromiumFlags();

    const disableFeatures = new Set<string>(flags.disableFeatures ?? []);
    if (flags.disableNativeWinOcclusion) {
      disableFeatures.add('CalculateNativeWinOcclusion');
    }
    if (disableFeatures.size > 0) {
      app.commandLine.appendSwitch(
        'disable-features',
        Array.from(disableFeatures).join(',')
      );
    }

    const enableFeatures = flags.enableFeatures ?? [];
    if (enableFeatures.length > 0) {
      app.commandLine.appendSwitch('enable-features', enableFeatures.join(','));
    }

    if (flags.angleBackend && flags.angleBackend !== 'default') {
      app.commandLine.appendSwitch('use-angle', flags.angleBackend);
    }

    if (flags.disableDirectComposition) {
      app.commandLine.appendSwitch('disable-direct-composition');
    }

    // customSwitches is already allowlist-filtered in getChromiumFlags()
    // (see the archived 2026 architecture review, finding S1). Anything unsafe was
    // dropped at the storage normalisation step; parsing here is a clean,
    // structural pass over the safe subset.
    for (const { name, value } of parseCustomSwitches(
      flags.customSwitches ?? ''
    )) {
      if (value === undefined) {
        app.commandLine.appendSwitch(name);
      } else {
        app.commandLine.appendSwitch(name, value);
      }
    }

    logger.info('[OverlayManager] Applied Chromium flags', flags);
  }

  public setupAutoStart(): void {
    const dashboard = activeDashboard();
    app.setLoginItemSettings({
      openAtLogin: dashboard?.generalSettings?.enableAutoStart ?? false,
    });
  }

  private shouldCloseToTray(): boolean {
    const dashboard = activeDashboard();
    return dashboard?.generalSettings?.closeToTray ?? true;
  }

  private notifyTrayAccessOnce(): void {
    const trayNotificationShown = readData<boolean>('trayNotificationShown');
    if (trayNotificationShown) return;

    new Notification({
      title: 'irDashies',
      body: mainText()('notification.settingsInTray.body'),
    }).show();
    writeData('trayNotificationShown', true);
  }

  /**
   * Setup a single instance lock for the application. If the application is already running, it will quit the new instance.
   * @returns true if the lock was obtained, false otherwise
   */
  public setupSingleInstanceLock(): boolean {
    const gotTheLock = app.requestSingleInstanceLock();

    if (!gotTheLock) {
      logger.warn('[OverlayManager] Failed to get single instance lock.');
      const isDev = !!MAIN_WINDOW_VITE_DEV_SERVER_URL;
      if (!isDev) {
        app.quit();
        this.hasSingleInstanceLock = false;
        return false;
      }
      // In dev mode, we allow it to continue because Forge might not have
      // fully killed the previous process's lock yet.
      logger.warn('[OverlayManager] Dev mode detected, continuing anyway...');
      this.hasSingleInstanceLock = true;
      return true;
    }

    this.hasSingleInstanceLock = true;
    app.on('second-instance', () => {
      // A second launch can arrive while the first is still initializing.
      void app.whenReady().then(async () => {
        await Promise.all([
          initializeSettingsWindowBounds(),
          this.languageReady,
        ]);
        this.focusSettingsWindow();
      });
    });
    return true;
  }

  /**
   * Startup calls this once the language bridge answers. A Settings window a
   * second launch opens earlier would miss its language subscription.
   */
  public markLanguageReady(): void {
    this.resolveLanguageReady();
  }

  /**
   * Check if the application has obtained the single instance lock.
   * This should be checked before starting services that require exclusive access (like servers).
   */
  public hasLock(): boolean {
    return this.hasSingleInstanceLock;
  }

  /**
   * The Gantry is a framed, interactive race-control window rather than a
   * transparent click-through overlay, so it gets its own BrowserWindow on the
   * `#/gantry` route instead of being rendered by the OverlayContainer.
   * No-op unless the Gantry widget is enabled in the dashboard.
   */
  /**
   * Open (or focus) the Gantry window.
   *
   * @returns `false` when the Gantry widget is disabled and nothing was
   * opened, so callers — notably the Settings "Show Window" button — can say
   * why instead of silently doing nothing.
   */
  public createGantryWindow(dashboardLayout?: DashboardLayout): boolean {
    const gantryWidget = dashboardLayout?.widgets.find(
      (w) => w.id === 'gantry'
    );
    if (!gantryWidget || !this.isWidgetVisible(gantryWidget)) {
      logger.info(
        '[OverlayManager] Gantry window requested but the widget is disabled' +
          ' or unsupported by the running simulator'
      );
      return false;
    }

    if (this.gantryWindow && !this.gantryWindow.isDestroyed()) {
      if (this.gantryWindow.isMinimized()) this.gantryWindow.restore();
      this.gantryWindow.show();
      this.gantryWindow.focus();
      return true;
    }

    const saved = readGantryWindowPlacement(dashboardLayout);
    const bounds = sanitizeWindowBounds(
      saved.bounds,
      screen.getAllDisplays().map((display) => display.workArea),
      screen.getPrimaryDisplay().workArea
    );

    const browserWindow = new BrowserWindow({
      title: 'irDashies - Gantry',
      frame: true,
      ...APP_HEADER_TITLE_BAR,
      ...(bounds ?? { width: 1400, height: 800 }),
      autoHideMenuBar: true,
      icon: getIconPath(),
      show: false,
      webPreferences: {
        preload: path.join(__dirname, 'preload.cjs'),
        backgroundThrottling: false,
      },
    });

    this.gantryWindow = browserWindow;
    this.gantryPinned = undefined;
    applyBaselineSecurity(browserWindow, 'Gantry');
    this.applyGantryWindowPrefs(dashboardLayout);
    if (bounds && bounds !== saved.bounds) {
      markCorrectedBounds(browserWindow, bounds);
    }

    browserWindow.once('ready-to-show', () => {
      if (browserWindow.isDestroyed()) return;
      if (bounds && saved.maximized) browserWindow.maximize();
      browserWindow.show();
    });
    trackGantryWindowMovement(browserWindow, (placement) =>
      this.saveGantryWindowPlacement(placement)
    );

    // Focusing a window on Windows lifts it to the top of its band, above
    // the overlays, so lift them back over a pinned Gantry.
    browserWindow.on('focus', () => {
      if (this.gantryWindow === browserWindow && this.gantryPinned) {
        this.raiseAboveGantry();
      }
    });

    if (MAIN_WINDOW_VITE_DEV_SERVER_URL) {
      browserWindow.loadURL(`${MAIN_WINDOW_VITE_DEV_SERVER_URL}#/gantry`);
    } else {
      browserWindow.loadFile(
        path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`),
        { hash: '/gantry' }
      );
    }

    // Closing an enabled Gantry only hides it, so it keeps collecting the
    // session. Disabling the widget and quitting destroy it, which skips this.
    browserWindow.on('close', (event) => {
      if (this.isQuitting) return;
      event.preventDefault();
      browserWindow.hide();
    });
    // Windows log-off and shutdown close windows without a before-quit.
    browserWindow.on('session-end', () => this.markQuitting());

    browserWindow.on('closed', () => {
      this.gantryWindow = undefined;
    });

    // Electron emits restore, not show, when a minimised window comes back.
    const resendSessionData = () => {
      refreshSessionDataForVisibleWindow(
        browserWindow,
        this.rendererDataSubscriptions,
        this.latestSessionData
      );
    };
    browserWindow.on('show', resendSessionData);
    browserWindow.on('restore', resendSessionData);

    browserWindow.webContents.on('did-finish-load', () => {
      if (browserWindow.isDestroyed()) return;
      this.onWindowReadyCallbacks.forEach((cb) => cb('gantry'));
    });

    // Without this a renderer crash leaves a live-but-blank BrowserWindow that
    // still receives every publishMessage, and the stale reference makes the
    // next create call early-return on it.
    browserWindow.webContents.on('render-process-gone', (_event, details) => {
      logger.error(
        `[OverlayManager] Renderer process gone for Gantry: reason=${details.reason}, exitCode=${details.exitCode}`
      );
      if (this.gantryWindow === browserWindow) {
        this.gantryWindow = undefined;
      }
      if (!browserWindow.isDestroyed()) browserWindow.destroy();
      if (this.isQuitting) return;

      setTimeout(() => {
        if (this.isQuitting) return;
        logger.info('[OverlayManager] Recreating Gantry renderer');
        this.createGantryWindow(this.currentDashboard);
      }, 1000);
    });

    return true;
  }

  /**
   * Bring the Gantry window in line with the dashboard: open it when the widget
   * is enabled, close it when it isn't. Called on every dashboard update, so
   * toggling the widget or switching profile takes effect without a restart.
   */
  public syncGantryWindow(dashboardLayout?: DashboardLayout): void {
    // The same visibility rule as the overlay windows: the Gantry has its own
    // window, but a sim that cannot support it must close that window too.
    const gantryWidget = dashboardLayout?.widgets.find(
      (w) => w.id === 'gantry'
    );
    const enabled = !!gantryWidget && this.isWidgetVisible(gantryWidget);
    const wasEnabled = this.gantryEnabled;
    this.gantryEnabled = enabled;

    if (enabled) {
      // Open on the disabled -> enabled edge only. A window the user closed by
      // hand should stay closed while they edit unrelated settings.
      if (!wasEnabled) this.createGantryWindow(dashboardLayout);
      this.applyGantryWindowPrefs(dashboardLayout);
      return;
    }

    if (this.gantryWindow && !this.gantryWindow.isDestroyed()) {
      logger.info(
        '[OverlayManager] Closing Gantry window — widget disabled in the active dashboard'
      );
      this.gantryWindow.destroy();
    }
    this.gantryWindow = undefined;
  }

  private saveGantryWindowPlacement(placement: GantryWindowPlacement): void {
    const profileId = getCurrentProfileId();
    const dashboard = getDashboard(profileId);
    if (!dashboard) return;
    const updated = withGantryWindowPlacement(dashboard, placement);
    if (updated) saveDashboard(profileId, updated);
  }

  /**
   * Apply the Gantry's saved window preferences. Only acts when the value
   * changes, because re-pinning lifts the window above the overlays again.
   */
  private applyGantryWindowPrefs(dashboardLayout?: DashboardLayout): void {
    const win = this.gantryWindow;
    if (!win || win.isDestroyed()) return;

    const config = dashboardLayout?.widgets.find((w) => w.id === 'gantry')
      ?.config as Partial<GantryConfig> | undefined;
    const pinned = config?.window?.alwaysOnTop === true;
    if (pinned === this.gantryPinned) return;
    this.gantryPinned = pinned;

    if (pinned) {
      // Level 0 keeps it below the overlays (1) and edit-mode Settings (2).
      win.setAlwaysOnTop(true, 'screen-saver', 0);
      win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
      this.raiseAboveGantry();
    } else {
      win.setAlwaysOnTop(false);
      win.setVisibleOnAllWorkspaces(false);
    }
  }

  /**
   * Relative levels are only honoured on macOS. On Windows every
   * always-on-top window shares one band, so re-raise the overlays (and
   * Settings in edit mode) to keep them above a pinned Gantry.
   */
  private raiseAboveGantry(): void {
    if (this.overlayAlwaysOnTop) {
      for (const win of this.displayWindows.values()) {
        if (!win.isDestroyed()) win.moveTop();
      }
    }
    const settings = this.currentSettingsWindow;
    if (!this.isLocked && settings && !settings.isDestroyed()) {
      settings.moveTop();
    }
  }

  public createSettingsWindow(
    widgetType?: string,
    options?: { startHidden?: boolean }
  ): BrowserWindow {
    if (this.currentSettingsWindow) {
      if (this.currentSettingsWindow.isMinimized()) {
        this.currentSettingsWindow.restore();
      }
      this.currentSettingsWindow.show();
      this.currentSettingsWindow.focus();
      return this.currentSettingsWindow;
    }

    const startHidden = options?.startHidden ?? false;

    const savedBounds = loadWindowBounds();
    const defaultOptions: BrowserWindowConstructorOptions = {
      title: `irDashies - Settings`,
      frame: true,
      backgroundColor: '#141a21',
      ...APP_HEADER_TITLE_BAR,
      ...defaultSettingsWindowBounds(screen.getPrimaryDisplay().workArea),
      autoHideMenuBar: true,
      acceptFirstMouse: true,
      icon: getIconPath(),
      // Start hidden and reveal on ready-to-show (same pattern as overlay
      // windows). This avoids a race where a window created with the default
      // show:true is auto-shown by Electron on first paint even after an early
      // hide() call — which is what broke the "Start minimized" setting.
      show: false,
      webPreferences: {
        preload: path.join(__dirname, 'preload.cjs'),
        backgroundThrottling: false,
      },
    };

    const browserWindow = new BrowserWindow(
      savedBounds ? { ...defaultOptions, ...savedBounds } : defaultOptions
    );

    this.currentSettingsWindow = browserWindow;
    applyBaselineSecurity(browserWindow, 'Settings');

    // Reveal the window once its content is ready, unless it should start
    // minimized to the system tray (the "Start minimized" general setting).
    browserWindow.once('ready-to-show', () => {
      if (browserWindow.isDestroyed()) return;

      // Runs before the startHidden check: a window that starts in the tray is
      // shown later, and would otherwise be revealed somewhere unreachable.
      ensureWindowOnScreen(browserWindow);

      if (startHidden) return;
      browserWindow.show();
      browserWindow.focus();
    });

    // During edit mode, raise settings window above overlay windows (layer 1).
    // Outside edit mode, use normal window layering.
    if (!this.isLocked) {
      browserWindow.setAlwaysOnTop(true, 'screen-saver', 2);
    }

    trackSettingsWindowMovement(browserWindow);

    const hash = widgetType ? `/settings/${widgetType}` : `/settings`;
    if (MAIN_WINDOW_VITE_DEV_SERVER_URL) {
      browserWindow.loadURL(`${MAIN_WINDOW_VITE_DEV_SERVER_URL}#${hash}`);
    } else {
      browserWindow.loadFile(
        path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`),
        { hash }
      );
    }

    browserWindow.on('close', (event) => {
      if (this.isQuitting) return;

      if (this.shouldCloseToTray()) {
        event.preventDefault();
        browserWindow.hide();
        this.notifyTrayAccessOnce();
        return;
      }

      this.quitApp();
    });

    browserWindow.on('closed', () => {
      this.currentSettingsWindow = undefined;
    });

    return browserWindow;
  }
}

/**
 * Correct a window that has ended up where no display covers it.
 *
 * Validating the saved bounds on the way in only guards the restore path. This
 * checks where the window actually landed, so it also catches a window placed
 * off-screen by something other than a stale saved position — Electron's own
 * default placement, or a display set that was not fully enumerated when the
 * window was created. #539 was reported on a freshly installed Windows with no
 * saved bounds at all, which the restore-path check cannot explain, so the
 * guard is deliberately cause-agnostic: it asks only whether the window can be
 * reached, never why it could not be.
 */
function ensureWindowOnScreen(browserWindow: BrowserWindow): void {
  const actual = browserWindow.getBounds();
  const corrected = sanitizeWindowBounds(
    actual,
    screen.getAllDisplays().map((display) => display.workArea),
    screen.getPrimaryDisplay().workArea
  );

  if (!corrected) return;
  if (corrected.x === actual.x && corrected.y === actual.y) return;

  logger.warn(
    `[OverlayManager] Settings window opened off-screen at x=${actual.x}, ` +
      `y=${actual.y}; moved to x=${corrected.x}, y=${corrected.y}`
  );

  // Flagged before the move so the saved position survives it. Rescuing a
  // window must not overwrite where the user put it, or reconnecting the
  // monitor would no longer bring it back.
  markCorrectedBounds(browserWindow, corrected);
  browserWindow.setBounds(corrected);
}

function loadWindowBounds(): Electron.Rectangle | undefined {
  const saved = readSettingsWindowBounds();
  if (!saved) return undefined;

  // Saved bounds outlive the display arrangement that produced them, so they
  // are validated against the displays connected right now — otherwise a
  // window saved on a monitor that has since been unplugged or rearranged is
  // restored somewhere unreachable.
  const bounds = sanitizeWindowBounds(
    saved,
    screen.getAllDisplays().map((display) => display.workArea),
    screen.getPrimaryDisplay().workArea
  );

  if (bounds && (bounds.x !== saved.x || bounds.y !== saved.y)) {
    logger.info(
      `[OverlayManager] Saved settings window bounds were off-screen ` +
        `(x=${saved.x}, y=${saved.y}); moved to x=${bounds.x}, y=${bounds.y}`
    );
  }

  return bounds;
}
