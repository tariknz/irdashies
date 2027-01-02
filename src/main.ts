import { join } from 'node:path';
import { setupStorageStatusBridge } from './app/bridge/storageStatusBridge';
import { setupWidgetPreviewBridge } from './app/bridge/widgetPreviewBridge';
import { setupWindowVisibilityBridge } from './app/bridge/windowVisibilityBridge';
import { app, autoUpdater, BrowserWindow, ipcMain } from 'electron';
import { setupReleaseNotesBridge } from './app/bridge/releaseNotesBridge';
import { setupAppUpdatesBridge } from './app/bridge/appUpdatesBridge';
import log from './app/logger';
import {
  iRacingSDKSetup,
  getActiveSimulator,
  getCurrentBridge,
  getIsMockSource,
  getSessionLifecycle,
  onBridgeChanged,
  onConnectedSimulatorChanged,
  onMockSourceChanged,
} from './app/bridge/iracingSdk/setup';
import {
  applyDefaultsToAllProfiles,
  getOrCreateDefaultDashboard,
  getCurrentProfileId,
  getProfile,
  listDashboards,
  setCurrentProfile,
} from './app/storage/dashboards';
import { migrateLegacyWheelImages } from './app/storage/wheelImages';
import { getSessionProfileMap } from './app/storage/appSettings';
import { createSessionProfileSwitcher } from './app/services/sessionProfileSwitcher';
import type { SessionProfileSwitcher } from './app/services/sessionProfileSwitcher';
import { setupTaskbar, KeybindingManager } from './app';
import {
  publishDashboardUpdates,
  dashboardBridge,
} from './app/bridge/dashboard/dashboardBridge';
import { setupPitLaneRuntime } from './app/bridge/pitLaneRuntime';
import {
  followTelemetrySource,
  isLiveHistorySource,
} from './app/bridge/iracingSdk/telemetrySource';
import { FuelDatabase } from './app/storage/fuelDatabase';
import { setupFuelCalculatorBridge } from './app/bridge/fuelCalculatorBridge';
import { OverlayManager } from './app/overlayManager';
import {
  startComponentServer,
  getComponentServerPort,
} from './app/webserver/componentServer';
// @ts-expect-error no types for squirrel
import started from 'electron-squirrel-startup';
import { Analytics } from './app/analytics';
import { onAnalyticsOptOutChanged } from './app/storage/analytics';
import { setupKeybindingsBridge } from './app/bridge/keybindingsBridge';
import { setupLanguageBridge } from './app/bridge/languageBridge';
import { setupLogBridge } from './app/bridge/logBridge';
import { setupPersonalBestLapTimesBridge } from './app/bridge/personalBestLapTimesBridge';
import {
  getGarage61SearchInfoFromSession,
  isGarage61Simulator,
  setupLapTraceBridge,
} from './app/bridge/lapTraceBridge';
import {
  validateReferenceLapFile,
  flushReferenceLapsOnShutdown,
} from './app/storage/referenceLaps';
import { flushLapTracesOnShutdown } from './app/storage/lapTraces';
import { flushDetectedCornersOnShutdown } from './app/storage/detectedCorners';
import {
  flushPitStopModelOnShutdown,
  loadPitStopModel,
} from './app/storage/pitStopModel';
import { flushPitStopReportsOnShutdown } from './app/storage/pitStopReports';
import { createApiClient } from './app/api/client';
import { AUTH_TIMEOUT_MS } from './app/api/installation';
import { startPitTimingCatalogue } from './app/storage/pitTimingCatalogue';
import {
  flushGarage61SearchSessionOnShutdown,
  saveGarage61SearchSession,
} from './app/storage/garage61SearchSession';
import {
  initializeDriverTagSettings,
  flushDriverTagSettings,
} from './app/storage/driverTagSettings';
import {
  initializeLeagueSettings,
  flushLeagueSettings,
} from './app/storage/leagueSettings';
import { drainLeagueSaves, setupLeagueBridge } from './app/bridge/leagueBridge';
import { flushStorageWritesOnShutdown } from './app/storage/storage';
import {
  initializeSettingsWindowBounds,
  flushSettingsWindowBoundsOnShutdown,
} from './app/storage/settingsWindowBounds';
import { flushSimulatorUsageOnShutdown } from './app/storage/simulatorUsage';
import { flushLmuNationalitiesOnShutdown } from './app/storage/lmuNationalities';
import { flushJsonFileStoresOnShutdown } from './app/lmu/jsonFileStore';
import { setupChromiumFlagsBridge } from './app/bridge/chromiumFlagsBridge';
import { getHiddenWidgets } from './app/widgetVisibility';
import { setupRaceControlBridge } from './app/bridge/raceControlBridge';
import { setupRacePlanBridge } from './app/bridge/racePlanBridge';
import { flushRacePlanHistoryOnShutdown } from './app/storage/racePlanHistory';
import {
  createPitStopHistoryStore,
  flushPitStopHistoryOnShutdown,
  getPitStopHistoryStore,
} from './app/storage/pitStopHistory';
import {
  PitStopRuntime,
  shouldRecordPitStops,
  gantryPitLogEnabled,
} from './app/processors/pitStopRuntime';
import { createPitStopPersistence } from './app/processors/pitStopPersistence';
import {
  flushIncidentsOnShutdown,
  appendIncident,
  onIncidentArchiveRemoval,
  replaceIncidents,
  listArchivedIncidentSessions,
} from './app/storage/incidentStorage';
import {
  IncidentRuntime,
  type IncidentPersistence,
} from './app/processors/incidentRuntime';
import {
  LapHistoryRuntime,
  type LapHistoryPersistence,
} from './app/processors/lapHistoryRuntime';
import { watchLapHistoryDemand } from './app/lapHistoryDemand';
import {
  flushLapHistoryOnShutdown,
  listArchivedLapHistorySessions,
  loadArchivedLapHistory,
  replaceLapHistory,
  loadLapHistory,
  pruneOldSessions as pruneOldLapHistorySessions,
  rehydrateLapHistory,
  saveLapHistory,
  sealLapHistorySession,
} from './app/storage/lapHistoryStorage';
import { ReplayContextRuntime } from './app/processors/replayContextRuntime';
import { ReplayRebuildRuntime } from './app/processors/replayRebuildRuntime';
import { setupReplayRebuildBridge } from './app/bridge/replayRebuildBridge';
import {
  saveRebuildRecord,
  createRebuildIndex,
  getRebuildDirectory,
} from './app/storage/replayRebuilds';
import { ReplayDirectorRuntime } from './app/processors/replayDirectorRuntime';
import { setupReplayDirectorBridge } from './app/bridge/replayDirectorBridge';
import { setupTapeReplayBridge } from './app/bridge/tapeReplayBridge';
import { createTapeReplayWindow } from './app/tapeReplayWindow';
import type {
  ArchiveIndex,
  RebuildIndex,
} from './app/processors/ReplayContextProcessor';
import { flushRadarPoleSideOverrides } from './app/storage/radarPoleSideOverrides';
import { createKnownLocalUserIdStore } from './app/storage/knownLocalUserIds';
import { setupLapHistoryBridge } from './app/bridge/lapHistoryBridge';
import {
  onBeforeProfileChange,
  onDashboardUpdated,
} from './app/storage/dashboardEvents';
import { setupStreamChat } from './app/streamChat/setupStreamChat';
import { loadSimWidgetSupport } from './app/storage/simWidgetSupport';
import type { DashboardLayout, Session } from '@irdashies/types';
import {
  getActivePerfMetrics,
  type PerformanceSections,
} from './app/perfMetrics';
import {
  createPerfDashboard,
  getPerfRunConfig,
  updatePerfDashboardMetadata,
  PERF_CAPTURE_ORIGIN_LOG_PREFIX,
  PERF_VISIBILITY_LOG_PREFIX,
} from './app/perfRunConfig';
import { watchGrid } from './app/bridge/gridPlayback';
import { ChannelBus, setupChannelBridge } from './app/bridge/channelBridge';
import { connectSessionLifecycleChannel } from './app/bridge/sessionLifecycleChannel';
import { setupRendererDataSubscriptions } from './app/bridge/rendererDataSubscriptions';
import { PerfHeapProfiler } from './app/perfHeapProfiler';
import {
  createBeforeQuitHandler,
  flushReplayArchives,
  waitForShutdownWrites,
} from './app/shutdownCoordinator';
import { monitorDevParent } from './app/devParentMonitor';
import { flushWindowMovementSaves } from './app/trackWindowMovement';

const safeErrorDetails = (error: unknown) => {
  const code =
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof error.code === 'string'
      ? error.code
      : undefined;
  return {
    name: error instanceof Error ? error.name : 'UnknownError',
    ...(code ? { code } : {}),
  };
};

// Handle creating/removing shortcuts on Windows when installing/uninstalling.
if (started) app.quit();

const overlayManager = new OverlayManager();
const analytics = new Analytics();
const perfRun = getPerfRunConfig();
analytics.setupLogTransport(overlayManager.getVersion());
// Before any bridge exists, so the first connect is heard even when the sim
// was already running as irdashies started.
onConnectedSimulatorChanged((simulator) =>
  analytics.setConnectedSimulator(simulator)
);
getSessionLifecycle().onWatchingStateChange((watching) =>
  analytics.setWatchingTrack(watching)
);
onAnalyticsOptOutChanged((optOut) => void analytics.setOptOut(optOut));

overlayManager.setupChromiumFlags();
overlayManager.setupHardwareAcceleration();
overlayManager.setupSingleInstanceLock();
const releaseNotes = overlayManager.hasLock()
  ? setupReleaseNotesBridge()
  : undefined;
let appUpdates: Awaited<ReturnType<typeof setupAppUpdatesBridge>> | undefined;
let language: Awaited<ReturnType<typeof setupLanguageBridge>> | undefined;
overlayManager.setupAutoStart();

let keybindingManager: KeybindingManager | undefined;
const channelBus = new ChannelBus({
  deliveryEnabled: !perfRun.enabled || perfRun.channelDelivery === 'on',
});
let disconnectLifecycleChannel: (() => void) | undefined;
let sessionProfileSwitcher: SessionProfileSwitcher | undefined;
let incidentRuntime: IncidentRuntime | undefined;
let disposeRebuild: (() => void) | undefined;
let replayRebuildRuntime: ReplayRebuildRuntime | undefined;
let personalBestDatabase:
  ReturnType<typeof setupPersonalBestLapTimesBridge> | undefined;
let disposeLapHistoryRuntime: (() => void) | undefined;
let disposePitStopRuntime: (() => void) | undefined;
let disposeGrid: (() => void) | undefined;
let pitLaneRuntime: ReturnType<typeof setupPitLaneRuntime> | undefined;
let disposeStreamChat: (() => void) | undefined;
let disposeReplayContextRuntime: (() => void) | undefined;
let replayDirectorRuntimeHandle: ReplayDirectorRuntime | undefined;
const knownLocalUserIds = createKnownLocalUserIdStore();
let disposeGarage61SearchSession: (() => void) | undefined;
let racePlan: ReturnType<typeof setupRacePlanBridge> | undefined;
let stopPitTimingCatalogue: (() => Promise<void>) | undefined;
let disposeLeagueBridge: (() => void) | undefined;
// Resolved per call: a runtime outlives any single SDK bridge, so it must
// not hold a reference to a metrics instance that has stopped reporting.
const runtimePerfMetrics: PerformanceSections = {
  markStart: (label) => getActivePerfMetrics()?.markStart(label),
  markEnd: (label) => getActivePerfMetrics()?.markEnd(label),
};
const incidentPersistence: IncidentPersistence = {
  save: (sessionId, incident) => {
    if (!isLiveHistorySource()) return;
    void appendIncident(sessionId, incident).catch((err) =>
      log.error('[RaceControl] Failed to persist incident:', err)
    );
  },
};
const lapHistoryPersistence: LapHistoryPersistence = {
  save: (sessionId, snapshot) => {
    if (!isLiveHistorySource()) return;
    void saveLapHistory(sessionId, snapshot).catch((err) =>
      log.error('[LapHistory] Failed to persist lap history:', err)
    );
  },
  seal: (sessionId, snapshot) => {
    if (!isLiveHistorySource()) return;
    void sealLapHistorySession(sessionId, snapshot).catch((err) =>
      log.error('[LapHistory] Failed to persist lap history:', err)
    );
  },
  load: async (sessionId) => {
    if (!isLiveHistorySource()) return null;
    const stored = await loadLapHistory(sessionId);
    if (!stored) return null;
    return {
      sessionNums: Object.keys(stored.sessions).map(Number),
      apply: (target) => rehydrateLapHistory(stored, target),
    };
  },
};
/** Session numbers this PC archived for an event: incidents, laps or pit stops. */
const replayArchiveIndex: ArchiveIndex = {
  has: async (subSessionId) => {
    const [incidentSessions, lapSessions, pitSessions] = await Promise.all([
      listArchivedIncidentSessions(subSessionId),
      listArchivedLapHistorySessions(subSessionId),
      getPitStopHistoryStore().listSessions(Number(subSessionId)),
    ]);
    return [...incidentSessions, ...lapSessions, ...pitSessions];
  },
};
let disposeRendererDataSubscriptions: (() => void) | undefined;

/**
 * Hosts lap-history recording outside the ProcessorHost, the way the incident
 * runtime is hosted: an enabled Gantry keeps recording while its window is
 * closed. Gated on widgets whose manifest sets `usesLapHistory` and on live
 * subscribers such as browser sources, so a user who uses none of them pays
 * no frame cost.
 */
function setupLapHistoryRuntime(
  initialDashboard: DashboardLayout,
  replayContext: ReplayContextRuntime
): void {
  const runtime = new LapHistoryRuntime(
    channelBus,
    getSessionLifecycle(),
    runtimePerfMetrics,
    lapHistoryPersistence
  );
  const unsubscribeReplayContext = replayContext.watchReplayFile((paused) =>
    runtime.updateReplayPaused(paused)
  );
  setupLapHistoryBridge({
    getCurrentSessionId: () => runtime.getCurrentSessionId(),
    canReadArchive: (id) => replayContext.canReadArchive(id),
    getTemporaryHistory: (num) => runtime.getTemporaryHistory(num),
    load: (sessionId, sessionNum) =>
      loadArchivedLapHistory(
        sessionId,
        sessionNum,
        replayContext.snapshot().provenance === 'reconstructed'
          ? getRebuildDirectory()
          : undefined
      ),
  });

  const unsubscribeDemand = watchLapHistoryDemand(
    channelBus,
    initialDashboard,
    onDashboardUpdated,
    (needed) => runtime.updateEnabled(needed),
    (layout) => createPerfDashboard(layout, perfRun)
  );

  const unsubscribeSource = followTelemetrySource(
    (session) => runtime.onSession(session),
    (telemetry) => runtime.onFrame(telemetry)
  );

  const unsubscribeSessionId = runtime.onSessionIdChanged((sessionId) => {
    // A replay's event is not the newest race, so pruning around it would
    // delete a newer archive.
    if (replayContext.isReplayFile() || !replayContext.canReadArchive()) return;
    pruneOldLapHistorySessions(sessionId).catch((err) =>
      log.error('[LapHistory] Failed to prune old sessions:', err)
    );
  });

  // Every inbound subscription has to stop before the shutdown flush, or a late
  // frame can schedule a debounced write that the flush has already passed.
  disposeLapHistoryRuntime = () => {
    unsubscribeSource();
    unsubscribeDemand();
    unsubscribeSessionId?.();
    unsubscribeReplayContext();
    runtime.dispose();
  };
}

const pitStopPersistence = createPitStopPersistence(
  getPitStopHistoryStore,
  getIsMockSource
);

function setupPitStopRuntime(
  initialDashboard: DashboardLayout,
  replayContext: ReplayContextRuntime
): void {
  const runtime = new PitStopRuntime(
    channelBus,
    getSessionLifecycle(),
    runtimePerfMetrics,
    pitStopPersistence
  );
  const unsubscribeReplayContext = replayContext.watchReplayFile((paused) =>
    runtime.updateReplayPaused(paused)
  );
  const unsubscribeMockSource = onMockSourceChanged((isMock) =>
    pitStopPersistence.sourceChanged(isMock)
  );

  const applyDashboard = (layout: DashboardLayout | undefined) => {
    runtime.updateEnabled(
      shouldRecordPitStops(layout),
      gantryPitLogEnabled(layout)
    );
  };
  applyDashboard(initialDashboard);
  const unsubscribeDashboard = onDashboardUpdated(applyDashboard);

  const unsubscribeSource = followTelemetrySource(
    (session) => runtime.onSession(session),
    (telemetry) => runtime.onFrame(telemetry)
  );

  disposePitStopRuntime = () => {
    unsubscribeMockSource();
    unsubscribeSource();
    unsubscribeDashboard?.();
    unsubscribeReplayContext();
    runtime.dispose();
  };
}

/**
 * Hosts the replay context outside the ProcessorHost. It is created before the
 * incident and lap-history runtimes and wired to the bridge first, so a
 * replay file is recognised before they see its session. Frames are only read
 * while lap history is recorded; sessions are always read so this PC's user
 * ids are remembered.
 */
function setupReplayContextRuntime(
  initialDashboard: DashboardLayout,
  rebuildIndex?: RebuildIndex
): ReplayContextRuntime {
  const runtime = new ReplayContextRuntime(
    channelBus,
    getSessionLifecycle(),
    runtimePerfMetrics,
    replayArchiveIndex,
    knownLocalUserIds,
    { isLiveSource: isLiveHistorySource },
    rebuildIndex
  );

  let readFrames = false;
  const unsubscribeDemand = watchLapHistoryDemand(
    channelBus,
    initialDashboard,
    onDashboardUpdated,
    (needed) => {
      readFrames = needed;
    },
    (layout) => createPerfDashboard(layout, perfRun)
  );

  const unsubscribeSource = followTelemetrySource(
    (session) => runtime.onSession(session),
    (telemetry) => {
      if (readFrames) runtime.onFrame(telemetry);
    }
  );

  disposeReplayContextRuntime = () => {
    unsubscribeSource();
    unsubscribeDemand();
    runtime.dispose();
  };
  return runtime;
}

/**
 * Remembers the track and car being driven so the Settings window can offer a
 * Garage 61 lap-search link for them.
 *
 * Gated on the LapTrace widget, the only thing that uses the link, so a user
 * who never enables it pays nothing: no session subscription at all rather
 * than one that wakes on every session publish to discard the result. Follows
 * the lap-history runtime above — the enabled state is re-read whenever the
 * dashboard changes, so toggling the widget takes effect without a restart.
 */
function setupGarage61SearchSession(initialDashboard: DashboardLayout): void {
  let enabled = false;
  let unsubscribeSession: (() => void) | undefined;

  const wireToTelemetryBridge = () => {
    unsubscribeSession?.();
    unsubscribeSession = undefined;
    if (!enabled) return;
    const bridge = getCurrentBridge();
    if (!bridge) return;
    unsubscribeSession = bridge.onSessionData((session: Session) => {
      if (!isGarage61Simulator()) return;
      const info = getGarage61SearchInfoFromSession(session);
      if (info) saveGarage61SearchSession(info);
    });
  };

  const applyDashboard = (layout: DashboardLayout | undefined) => {
    const next =
      layout?.widgets.find((w) => w.id === 'laptrace')?.enabled ?? false;
    if (next === enabled) return;
    enabled = next;
    // Subscribing re-delivers the latest session immediately, so enabling the
    // widget mid-session captures the identity without waiting for the next
    // session publish.
    wireToTelemetryBridge();
  };

  applyDashboard(initialDashboard);
  const unsubscribeBridgeChanged = onBridgeChanged(wireToTelemetryBridge);
  const unsubscribeDashboard = onDashboardUpdated(applyDashboard);

  disposeGarage61SearchSession = () => {
    unsubscribeSession?.();
    unsubscribeBridgeChanged();
    unsubscribeDashboard();
  };
}

// Native startup calls can let Electron become ready before we reach this
// registration. The promise also runs initialization when ready already fired.
void app.whenReady().then(async () => {
  // Don't start services if we don't have the single instance lock
  // (this instance should be quitting)
  if (started || !overlayManager.hasLock()) {
    return;
  }

  [appUpdates, language] = await Promise.all([
    setupAppUpdatesBridge(),
    setupLanguageBridge(),
  ]);
  overlayManager.markLanguageReady();
  await Promise.all([
    initializeSettingsWindowBounds(),
    initializeDriverTagSettings(),
    initializeLeagueSettings(),
    migrateLegacyWheelImages().catch((error) =>
      log.warn('Could not migrate steering wheel images:', error)
    ),
  ]);

  if (perfRun.enabled) {
    log.info('[PerfRun] Configuration', perfRun);
  }

  // Every profile, not only the active one: switching profiles reads them as
  // stored.
  applyDefaultsToAllProfiles();
  // Resolve benchmark metadata before metrics reporting starts so every
  // interval carries the same active-widget workload description.
  const dashboard = getOrCreateDefaultDashboard();
  const runDashboard = createPerfDashboard(dashboard, perfRun);
  if (perfRun.enabled) {
    updatePerfDashboardMetadata(runDashboard);
  }

  // Read off the window-build path before anything can ask for it: the
  // widget-visibility check that consults this list is synchronous and runs
  // for every overlay window.
  await loadSimWidgetSupport();
  disposeLeagueBridge = setupLeagueBridge();

  const grid = watchGrid(channelBus);
  const stopProfileReset = onBeforeProfileChange(grid.reset);
  ipcMain.handle('raceControl:gridCommand', (_, command: unknown) =>
    grid.command(command)
  );
  disposeGrid = () => {
    stopProfileReset();
    grid.dispose();
    ipcMain.removeHandler('raceControl:gridCommand');
  };
  setupChannelBridge(channelBus, {
    isAlwaysFed: (sender) => overlayManager.isGantryWebContents(sender),
  });
  const rendererDataSubscriptions = setupRendererDataSubscriptions({
    onSubscribe: (sender, stream) => {
      if (stream === 'sessionData') overlayManager.seedSessionData(sender);
    },
  });
  disposeRendererDataSubscriptions = rendererDataSubscriptions.dispose;
  overlayManager.setRendererDataSubscriptions(
    rendererDataSubscriptions.registry
  );
  disconnectLifecycleChannel = connectSessionLifecycleChannel(
    getSessionLifecycle(),
    channelBus
  );
  await loadPitStopModel();
  const directory = app.getPath('userData');
  const fuelDb = new FuelDatabase();
  fuelDatabase = fuelDb;
  const api = await createApiClient(directory, () =>
    fuelDb.consumptionSummary()
  );
  if (api) {
    const timing = startPitTimingCatalogue(directory, api);
    stopPitTimingCatalogue = timing.stop;
    await timing.ready;
  }
  await iRacingSDKSetup(overlayManager, channelBus);
  setupTapeReplayBridge(getCurrentBridge);
  if (process.env.IRDASHIES_TELEMETRY_REPLAY) createTapeReplayWindow();

  validateReferenceLapFile();

  const bridge = getCurrentBridge();

  setupLogBridge();
  setupStorageStatusBridge();
  setupWindowVisibilityBridge();
  const disposeWidgetPreviews = setupWidgetPreviewBridge(
    runtimePerfMetrics,
    getSessionLifecycle()
  );
  app.once('will-quit', disposeWidgetPreviews);
  personalBestDatabase = setupPersonalBestLapTimesBridge();
  setupLapTraceBridge(overlayManager);
  setupGarage61SearchSession(dashboard);
  setupChromiumFlagsBridge();
  racePlan = setupRacePlanBridge();
  ipcMain.handle('widgetVisibility:getHidden', () => getHiddenWidgets());
  const rebuildIndex = createRebuildIndex();
  const replayContextRuntime = setupReplayContextRuntime(
    dashboard,
    rebuildIndex
  );
  setupFuelCalculatorBridge(fuelDb, () => replayContextRuntime.isReplayFile());
  api?.watchSessions?.(onConnectedSimulatorChanged, replayContextRuntime);
  pitLaneRuntime = setupPitLaneRuntime(
    overlayManager,
    channelBus,
    replayContextRuntime,
    runtimePerfMetrics
  );
  const incidents = new IncidentRuntime(
    channelBus,
    getSessionLifecycle(),
    runtimePerfMetrics,
    incidentPersistence,
    { isDev: !app.isPackaged }
  );
  incidentRuntime = incidents;
  replayContextRuntime.watchReplayFile((paused) =>
    incidents.updateReplayPaused(paused)
  );
  replayDirectorRuntimeHandle = new ReplayDirectorRuntime(
    channelBus,
    getSessionLifecycle(),
    () => getCurrentBridge()?.getTapeReplayStatus?.() ?? null,
    () => replayRebuildRuntime?.ownsPlayback() ?? false
  );
  setupReplayDirectorBridge(replayDirectorRuntimeHandle);
  setupRaceControlBridge(
    incidents,
    dashboard,
    {
      canReadArchive: (id) => replayContextRuntime.canReadArchive(id),
      incidentDirectory: () =>
        replayContextRuntime.snapshot().provenance === 'reconstructed'
          ? getRebuildDirectory()
          : undefined,
    },
    () => {
      if (replayRebuildRuntime?.ownsPlayback()) return false;
      replayDirectorRuntimeHandle?.cut();
      return true;
    }
  );
  setupLapHistoryRuntime(dashboard, replayContextRuntime);
  setupPitStopRuntime(dashboard, replayContextRuntime);
  const rebuiltPits = (id: number) =>
    createPitStopHistoryStore(
      join(getRebuildDirectory(), 'pits-' + id + '.json')
    );
  const runtime = new ReplayRebuildRuntime(
    channelBus,
    () =>
      replayContextRuntime.isReplayFile() && isLiveHistorySource()
        ? getActiveSimulator()
        : undefined,
    () => getCurrentBridge(),
    (id, events, batch) =>
      replaceIncidents(id, events, getRebuildDirectory(), batch),
    (id, laps, batch) =>
      replaceLapHistory(id, laps, getRebuildDirectory(), batch),
    (id, sessions, batch) => rebuiltPits(id).replaceEvent(id, sessions, batch),
    (record, batch) => saveRebuildRecord(record, undefined, batch),
    () => replayContextRuntime.reloadArchive(),
    () => incidents.getThresholds(),
    () => {
      const { provenance } = replayContextRuntime.snapshot();
      return provenance === 'foreign' || provenance === 'localNotArchived';
    }
  );
  replayRebuildRuntime = runtime;
  const stopStatus = runtime.watchSubscribers();
  const stopRemoval = onIncidentArchiveRemoval((id) =>
    runtime.onArchiveRemoval(id)
  );
  const stopDisconnect = getSessionLifecycle().onDisconnect(() =>
    runtime.onSourceChanged()
  );
  const stopRebuild = followTelemetrySource(
    (session) => {
      if (isLiveHistorySource()) runtime.onSession(session);
      else runtime.onSourceChanged();
    },
    (telemetry) => runtime.onFrame(telemetry),
    () => runtime.onSourceChanged()
  );
  disposeRebuild = () => {
    stopRebuild();
    stopDisconnect();
    stopStatus();
    stopRemoval();
  };
  setupReplayRebuildBridge(runtime, {
    async selectCapture(version, rebuilt) {
      replayContextRuntime.selectCapture(version, rebuilt);
    },
    async getStops(version, sessionNum) {
      const ctx = replayContextRuntime.snapshot();
      if (
        ctx.mode !== 'replayFile' ||
        ctx.version !== version ||
        !replayContextRuntime.canReadArchive(ctx.subSessionId)
      )
        return null;
      const subSessionId = Number(ctx.subSessionId);
      const store =
        ctx.provenance === 'reconstructed'
          ? rebuiltPits(subSessionId)
          : getPitStopHistoryStore();
      if (
        !(await store.load()) ||
        replayContextRuntime.snapshot().version !== version
      )
        return null;
      const stops = store.get({ subSessionId, sessionNum })?.stops ?? [];
      return {
        subSessionId,
        sessionNum,
        sessionTime: 0,
        clockStopped: true,
        stops: [...stops],
        version,
      };
    },
  });
  disposeStreamChat = setupStreamChat(channelBus, listDashboards);
  // Returns false when the Gantry widget is disabled, so Settings can explain
  // why the button did nothing instead of appearing to be broken.
  ipcMain.handle('raceControl:showGantryWindow', () =>
    overlayManager.createGantryWindow(getOrCreateDefaultDashboard())
  );

  // Local-only feature modules (git-excluded src/local/). Empty glob => no-op.
  // The negative pattern keeps co-located *.spec.ts test files out of the bundle.
  const localMainModules = import.meta.glob(
    ['./local/main/*.ts', '!./local/main/*.spec.ts'],
    { eager: true }
  ) as Record<
    string,
    {
      register?: (deps: {
        overlayManager: OverlayManager;
      }) => void | Promise<void>;
    }
  >;
  for (const mod of Object.values(localMainModules)) {
    await mod.register?.({ overlayManager });
  }

  // Register dashboard IPC before any window can request profiles.
  onBeforeProfileChange(flushWindowMovementSaves);
  await publishDashboardUpdates(
    overlayManager,
    analytics,
    perfRun.enabled
      ? (updatedDashboard) => {
          const appliedDashboard = createPerfDashboard(
            updatedDashboard,
            perfRun
          );
          updatePerfDashboardMetadata(appliedDashboard);
          return appliedDashboard;
        }
      : undefined
  );

  await startComponentServer(
    bridge,
    dashboardBridge,
    channelBus,
    pitLaneRuntime.bridge
  );

  ipcMain.handle('getComponentServerPort', () => getComponentServerPort());

  if (!perfRun.enabled || perfRun.overlayMode !== 'observer') {
    // Empty mode keeps the normal overlay window count/bounds while the
    // renderer receives a dashboard with every widget disabled. This isolates
    // transparent-window/global-provider cost from widget rendering.
    const windowDashboard =
      perfRun.enabled && perfRun.overlayMode === 'empty'
        ? { ...dashboard, generalSettings: runDashboard.generalSettings }
        : runDashboard;
    if (perfRun.enabled && perfRun.overlayMode === 'empty') {
      overlayManager.setWindowLayoutOverride(windowDashboard);
    }
    overlayManager.createOverlays(windowDashboard, {
      createSettingsWindow: !perfRun.enabled,
    });
  }

  if (perfRun.enabled) {
    const captureOriginMs = Date.now();
    const captureOrigin = new Date(captureOriginMs).toISOString();
    log.info(
      `${PERF_CAPTURE_ORIGIN_LOG_PREFIX}${JSON.stringify({
        timestamp: captureOrigin,
        runId: process.env.PERF_RUN_ID ?? 'manual',
      })}`
    );
    const heapProfilePath = process.env.PERF_HEAP_PROFILE_PATH;
    if (heapProfilePath && perfRun.durationSeconds <= 0) {
      log.error(
        `[PerfRun] PERF_HEAP_PROFILE_PATH requires a fixed capture duration`
      );
      app.quit();
      return;
    }
    let heapProfiler: PerfHeapProfiler | undefined;
    if (heapProfilePath) {
      try {
        heapProfiler = new PerfHeapProfiler(heapProfilePath);
        await heapProfiler.start();
        log.info(`[PerfRun] Main-process heap sampling started`);
      } catch (error) {
        heapProfiler = undefined;
        log.error(
          `[PerfRun] Main-process heap sampling failed`,
          safeErrorDetails(error)
        );
      }
    }
    if (perfRun.durationSeconds > 0) {
      setTimeout(async () => {
        try {
          if (heapProfiler) {
            await heapProfiler.stop();
            log.info(`[PerfRun] Main-process heap profile written`);
          }
        } catch (error) {
          log.error(
            `[PerfRun] Main-process heap profile export failed`,
            safeErrorDetails(error)
          );
        } finally {
          log.info(
            `[PerfRun] Completed fixed ${perfRun.durationSeconds}s capture`
          );
          app.quit();
        }
      }, perfRun.durationSeconds * 1000);
    }

    let phaseStartSeconds = 0;
    perfRun.visibilityPhases.forEach((phase, index) => {
      const applyPhase = () => {
        for (const window of BrowserWindow.getAllWindows()) {
          if (window.isDestroyed()) continue;
          if (phase.visibility === 'hidden') window.hide();
          else window.showInactive();
        }
        log.info(
          `${PERF_VISIBILITY_LOG_PREFIX}${JSON.stringify({
            timestamp: index === 0 ? captureOrigin : new Date().toISOString(),
            runId: process.env.PERF_RUN_ID ?? 'manual',
            index,
            visibility: phase.visibility,
            durationSeconds: phase.durationSeconds,
          })}`
        );
      };
      if (index === 0) applyPhase();
      else setTimeout(applyPhase, phaseStartSeconds * 1000);
      phaseStartSeconds += phase.durationSeconds;
    });
  }

  keybindingManager = new KeybindingManager(overlayManager);
  keybindingManager.setGantryBackToProgramHandler(() =>
    replayDirectorRuntimeHandle?.backToProgram()
  );
  keybindingManager.registerAll();
  if (!perfRun.enabled) {
    keybindingManager.startGamepad();
  }

  setupTaskbar(overlayManager, keybindingManager);
  // Deliberately after publishDashboardUpdates: switching a profile emits
  // 'dashboardUpdated', and that listener is what actually applies it to the
  // windows. Wired any earlier — telemetry starts flowing back at
  // iRacingSDKSetup — a switch triggered by the session the player is already
  // in would emit into an EventEmitter with no listener, silently leaving the
  // stored profile and the visible overlays disagreeing.
  //
  // Arriving this late is also why the switcher seeds itself from the
  // lifecycle's current state on construction: by now the SDK has been
  // publishing for a while, and the events it fires are transitions that are
  // not replayed to a new subscriber.
  sessionProfileSwitcher = createSessionProfileSwitcher({
    lifecycle: getSessionLifecycle(),
    getMap: getSessionProfileMap,
    getCurrentProfileId,
    onProfileChange: onDashboardUpdated,
    profileExists: (profileId) => getProfile(profileId) !== null,
    switchProfile: (profileId) => setCurrentProfile(profileId),
  });
  setupKeybindingsBridge(keybindingManager);

  await analytics.init(overlayManager.getVersion(), dashboard);
});

app.on('window-all-closed', () => {
  if (perfRun.enabled && perfRun.overlayMode === 'observer') {
    return;
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
app.on('quit', () => {
  log.info('App quit');
  analytics.shutdown();
});

let fuelDatabase: ReturnType<typeof setupFuelCalculatorBridge> | undefined;

const SHUTDOWN_FLUSH_TIMEOUT_MS = 5_000;

const handleBeforeQuit = createBeforeQuitHandler({
  prepareToQuit: () => overlayManager.markQuitting(),
  credentialDrain: {
    stop: () => stopPitTimingCatalogue?.(),
    // Allow an already issued grant its request timeout plus a vault write.
    timeoutMs: AUTH_TIMEOUT_MS + SHUTDOWN_FLUSH_TIMEOUT_MS,
  },
  shutdown: async () => {
    appUpdates?.stop();
    language?.dispose();
    flushWindowMovementSaves();
    keybindingManager?.stopGamepad();
    disconnectLifecycleChannel?.();
    sessionProfileSwitcher?.dispose();
    disposeRendererDataSubscriptions?.();
    incidentRuntime?.dispose();
    disposeRebuild?.();
    disposeLapHistoryRuntime?.();
    disposePitStopRuntime?.();
    disposeGrid?.();
    pitLaneRuntime?.dispose();
    disposeStreamChat?.();
    replayDirectorRuntimeHandle?.dispose();
    disposeReplayContextRuntime?.();
    disposeGarage61SearchSession?.();
    racePlan?.dispose();
    // Saves any league edit still waiting. Its save runs alongside the other
    // drains below rather than holding them up.
    disposeLeagueBridge?.();
    channelBus.dispose();
    const rebuild = replayRebuildRuntime?.flushOnShutdown();
    // Storage writes are debounced, so drain all pending queues within the
    // coordinator deadline before the process exits.
    await waitForShutdownWrites([
      flushLapTracesOnShutdown(),
      flushDetectedCornersOnShutdown(),
      pitLaneRuntime?.flush(),
      flushPitStopModelOnShutdown(),
      flushPitStopReportsOnShutdown(),
      flushReferenceLapsOnShutdown(),
      fuelDatabase?.flush(),
      personalBestDatabase?.flush(),
      flushDriverTagSettings(),
      drainLeagueSaves().then(flushLeagueSettings),
      // All three archive replacements pause their writer and await in-flight writes
      // before replacing an archive. Explicit flushes respect that pause.
      flushReplayArchives(rebuild, [
        flushIncidentsOnShutdown,
        flushLapHistoryOnShutdown,
        flushPitStopHistoryOnShutdown,
      ]),
      knownLocalUserIds.flush(),
      flushRadarPoleSideOverrides(),
      releaseNotes?.flush(),
      appUpdates?.flush(),
      language?.flush(),
      racePlan?.flush(),
      flushRacePlanHistoryOnShutdown(),
      flushGarage61SearchSessionOnShutdown(),
      flushStorageWritesOnShutdown(),
      flushSettingsWindowBoundsOnShutdown(),
      flushSimulatorUsageOnShutdown(),
      flushLmuNationalitiesOnShutdown(),
      flushJsonFileStoresOnShutdown(),
    ]);
  },
  quit: () => app.quit(),
  reportFailure: (err) => log.error('[Shutdown] Cleanup failed:', err),
  timeoutMs: SHUTDOWN_FLUSH_TIMEOUT_MS,
});

app.on('before-quit', handleBeforeQuit);
// An update restart closes windows before `before-quit`, so the Gantry has to
// know it is quitting earlier or it hides instead of closing.
autoUpdater.on('before-quit-for-update', () => overlayManager.markQuitting());

// Terminal shutdown must use the same cleanup and storage flush as tray quit.
process.on('SIGINT', () => app.quit());
process.on('SIGTERM', () => app.quit());

if (!app.isPackaged) {
  monitorDevParent(process.ppid, () => app.quit());
}
