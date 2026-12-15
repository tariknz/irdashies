import { ipcRenderer } from 'electron';
import {
  APP_UPDATE_PHASES,
  type AppUpdateStatus,
  type AppUpdatesBridge,
} from '../../types/appUpdates';
import type {
  Session,
  Telemetry,
  IrSdkBridge,
  DashboardBridge,
  DashboardLayout,
  ActiveSimulator,
  DashboardProfile,
  SessionProfileMap,
  GameProfileAssignments,
  GameProfileDefaults,
  GameDetectionStatus,
  SimulatorPreference,
  SaveDashboardOptions,
  DashboardUpdateListener,
  ContainerBoundsInfo,
  FuelCalculatorBridge,
  FuelLapData,
  KeybindingsBridge,
  KeybindingActionId,
  GamepadHostBridge,
  PersonalBestLapBridge,
  ChromiumFlagsBridge,
  ChromiumFlagsType,
  LapTraceBridge,
  LapTraceRecord,
  LapTraceSource,
  RaceControlBridge,
  LapHistoryBridge,
  Incident,
  TelemetryInspectorBridge,
  RendererPerfBridge,
  ReleaseNotesBridge,
  RacePlanBridge,
  RacePlanState,
  LapTraceCarKey,
} from '@irdashies/types';
import {
  isRendererPerfMetricsEnabled,
  recordTelemetryCallback,
  recordRendererMeasure,
} from '../rendererPerfMetrics';
import {
  RENDERER_DATA_SUBSCRIPTION_BRIDGE,
  type RendererDataStream,
} from './rendererDataSubscriptions';
import {
  createSharedSubscription,
  createSubscriptionBridgeClient,
  defineBridge,
} from './defineBridge';
import type { TapeReplayBridge } from '@irdashies/types';
// The module itself, not the barrel: preload needs this one list, not every
// default the types package exports.
import { RENDERER_PERF_MEASURE_NAMES } from '../../types/performance';

/** The shape the race plan settings read before anything else. */
const isRacePlanState = (value: unknown): value is RacePlanState =>
  !!value &&
  typeof value === 'object' &&
  'config' in value &&
  !!value.config &&
  typeof value.config === 'object' &&
  'hasApiKey' in value &&
  typeof value.hasApiKey === 'boolean' &&
  'canStoreApiKey' in value &&
  typeof value.canStoreApiKey === 'boolean' &&
  'status' in value &&
  typeof value.status === 'string';

export function exposeBridge() {
  defineBridge<AppUpdatesBridge>('appUpdatesBridge', {
    onStatus: createSharedSubscription({
      name: 'appUpdates',
      key: 'status',
      channel: 'appUpdates:changed',
      label: '[Updates] Status',
      parse: (value) => {
        if (!value || typeof value !== 'object') return;
        const status = value as Partial<AppUpdateStatus>;
        if (
          typeof status.currentVersion === 'string' &&
          (typeof status.latestVersion === 'string' ||
            status.latestVersion === null) &&
          typeof status.autoUpdate === 'boolean' &&
          typeof status.preferenceSaveFailed === 'boolean' &&
          typeof status.canUpdate === 'boolean' &&
          typeof status.newerVersionAvailable === 'boolean' &&
          typeof status.checkingLatest === 'boolean' &&
          typeof status.latestCheckFailed === 'boolean' &&
          typeof status.restartNotice === 'boolean' &&
          status.phase &&
          APP_UPDATE_PHASES.includes(status.phase)
        ) {
          return status as AppUpdateStatus;
        }
      },
    }),
    checkLatest: () => ipcRenderer.invoke('appUpdates:checkLatest'),
    setAutoUpdate: (enabled) =>
      ipcRenderer.invoke('appUpdates:setAutoUpdate', enabled),
    install: (action) => ipcRenderer.invoke('appUpdates:install', action),
  });
  defineBridge<TapeReplayBridge>('tapeReplayBridge', {
    getStatus: () => ipcRenderer.invoke('tapeReplay:status'),
    command: (command) => ipcRenderer.invoke('tapeReplay:command', command),
  });
  defineBridge<ReleaseNotesBridge>('releaseNotesBridge', {
    getStatus: () => ipcRenderer.invoke('releaseNotes:status'),
    getRelease: (version) => ipcRenderer.invoke('releaseNotes:get', version),
    getReleases: (page) => ipcRenderer.invoke('releaseNotes:list', page),
    dismiss: (version) => ipcRenderer.invoke('releaseNotes:dismiss', version),
    setAutoShow: (enabled) =>
      ipcRenderer.invoke('releaseNotes:autoShow', enabled),
  });
  defineBridge<RacePlanBridge>('racePlanBridge', {
    getState: () => ipcRenderer.invoke('racePlan:getState'),
    choosePlanning: (planningId) =>
      ipcRenderer.invoke('racePlan:choosePlanning', planningId),
    setConfig: (config) => ipcRenderer.invoke('racePlan:setConfig', config),
    setApiKey: (apiKey) => ipcRenderer.invoke('racePlan:setApiKey', apiKey),
    clearApiKey: () => ipcRenderer.invoke('racePlan:clearApiKey'),
    listPlannings: () => ipcRenderer.invoke('racePlan:listPlannings'),
    refreshNow: () => ipcRenderer.invoke('racePlan:refreshNow'),
    // Main only sends to subscribed windows, and only changes: consumers
    // read the current state with getState.
    onStateChanged: createSharedSubscription({
      name: 'racePlan',
      key: 'state',
      channel: 'racePlan:state',
      parse: (value) => (isRacePlanState(value) ? value : undefined),
      label: '[RacePlan] State',
    }),
  });
  if (isRendererPerfMetricsEnabled()) {
    defineBridge<RendererPerfBridge>('rendererPerfBridge', {
      recordMeasure: (name, durationMs) => {
        if (!isRendererPerfMetricsEnabled()) return;
        if (!RENDERER_PERF_MEASURE_NAMES.includes(name)) return;
        if (!Number.isFinite(durationMs) || durationMs < 0) return;
        recordRendererMeasure(name, durationMs);
      },
    });
  }
  const rendererDataSubscriptions =
    createSubscriptionBridgeClient<RendererDataStream>(
      RENDERER_DATA_SUBSCRIPTION_BRIDGE
    );
  const rendererDataListenerCounts = new Map<RendererDataStream, number>();
  const addRendererDataListener = (stream: RendererDataStream) => {
    const count = rendererDataListenerCounts.get(stream) ?? 0;
    rendererDataListenerCounts.set(stream, count + 1);
    if (count === 0) void rendererDataSubscriptions.subscribe(stream);
  };
  const removeRendererDataListener = (stream: RendererDataStream) => {
    const count = rendererDataListenerCounts.get(stream) ?? 0;
    if (count <= 1) {
      rendererDataListenerCounts.delete(stream);
      void rendererDataSubscriptions.unsubscribe(stream);
      return;
    }
    rendererDataListenerCounts.set(stream, count - 1);
  };
  defineBridge<IrSdkBridge>('irsdkBridge', {
    onSessionData: (callback: (value: Session) => void) => {
      const handler = (_: Electron.IpcRendererEvent, value: Session) => {
        callback(value);
      };
      addRendererDataListener('sessionData');
      ipcRenderer.on('sessionData', handler);
      return () => {
        ipcRenderer.removeListener('sessionData', handler);
        removeRendererDataListener('sessionData');
      };
    },
    onRunningState: (callback: (value: boolean) => void) => {
      const handler = (_: Electron.IpcRendererEvent, value: boolean) => {
        callback(value);
      };
      ipcRenderer.on('runningState', handler);
      return () => ipcRenderer.removeListener('runningState', handler);
    },
    getRunningState: () => ipcRenderer.invoke('getRunningState'),
    stop: () => {
      for (const stream of rendererDataListenerCounts.keys()) {
        void rendererDataSubscriptions.unsubscribe(stream);
      }
      rendererDataListenerCounts.clear();
      ipcRenderer.removeAllListeners('sessionData');
      ipcRenderer.removeAllListeners('runningState');
      ipcRenderer.removeAllListeners('telemetryInspector:telemetry');
    },
  });
  defineBridge<TelemetryInspectorBridge>('telemetryInspectorBridge', {
    onTelemetry: (callback: (value: Telemetry) => void) => {
      const handler = (_: Electron.IpcRendererEvent, value: Telemetry) => {
        if (!isRendererPerfMetricsEnabled()) {
          callback(value);
          return;
        }
        const start = performance.now();
        callback(value);
        recordTelemetryCallback(performance.now() - start);
      };
      addRendererDataListener('telemetryInspector');
      ipcRenderer.on('telemetryInspector:telemetry', handler);
      return () => {
        ipcRenderer.removeListener('telemetryInspector:telemetry', handler);
        removeRendererDataListener('telemetryInspector');
      };
    },
    onSessionData: (callback: (value: Session) => void) => {
      const handler = (_: Electron.IpcRendererEvent, value: Session) => {
        callback(value);
      };
      addRendererDataListener('sessionData');
      ipcRenderer.on('sessionData', handler);
      return () => {
        ipcRenderer.removeListener('sessionData', handler);
        removeRendererDataListener('sessionData');
      };
    },
  });

  defineBridge<DashboardBridge>('dashboardBridge', {
    onEditModeToggled: (callback: (value: boolean) => void) => {
      const handler = (_: Electron.IpcRendererEvent, value: boolean) => {
        callback(value);
      };
      ipcRenderer.on('editModeToggled', handler);
      return () => ipcRenderer.removeListener('editModeToggled', handler);
    },
    reloadDashboard: () => {
      ipcRenderer.send('reloadDashboard');
    },
    dashboardUpdated: (callback: DashboardUpdateListener) => {
      const handler = (
        _: Electron.IpcRendererEvent,
        dashboard: DashboardLayout,
        profileId?: string,
        saveId?: string
      ) => {
        callback(dashboard, profileId, saveId);
      };
      ipcRenderer.on('dashboardUpdated', handler);
      return () => ipcRenderer.removeListener('dashboardUpdated', handler);
    },
    saveDashboard: (value: DashboardLayout, options?: SaveDashboardOptions) => {
      ipcRenderer.send('saveDashboard', value, options);
    },
    resetDashboard: (resetEverything: boolean) => {
      return ipcRenderer.invoke('resetDashboard', resetEverything);
    },
    toggleLockOverlays: () => {
      return ipcRenderer.invoke('toggleLockOverlays');
    },
    getAppVersion: () => {
      return ipcRenderer.invoke('getAppVersion');
    },
    toggleDemoMode: (value: boolean) => {
      ipcRenderer.send('toggleDemoMode', value);
    },
    onDemoModeChanged: (callback: (value: boolean) => void) => {
      const handler = (_: Electron.IpcRendererEvent, value: boolean) => {
        callback(value);
      };
      ipcRenderer.on('demoModeChanged', handler);
      return () => ipcRenderer.removeListener('demoModeChanged', handler);
    },
    getIsDemoMode: () => {
      return ipcRenderer.invoke('getIsDemoMode');
    },
    notifySimulatorPreferenceChanged: () => {
      ipcRenderer.send('simulatorPreferenceChanged');
    },
    getSimulatorPreference: () => {
      return ipcRenderer.invoke('getSimulatorPreference');
    },
    setSimulatorPreference: (preference: SimulatorPreference) => {
      return ipcRenderer.invoke('setSimulatorPreference', preference);
    },
    onSimulatorPreference: (
      callback: (preference: SimulatorPreference) => void
    ) => {
      const handler = (
        _: Electron.IpcRendererEvent,
        preference: SimulatorPreference
      ) => {
        callback(preference);
      };
      ipcRenderer.on('simulatorPreference', handler);
      return () => ipcRenderer.removeListener('simulatorPreference', handler);
    },
    getActiveSimulator: () => {
      return ipcRenderer.invoke('getActiveSimulator');
    },
    getAvailableSimulators: () => {
      return ipcRenderer.invoke('getAvailableSimulators');
    },
    onSimulatorChanged: (callback: (value: ActiveSimulator | null) => void) => {
      const handler = (
        _: Electron.IpcRendererEvent,
        value: ActiveSimulator | null
      ) => {
        callback(value);
      };
      ipcRenderer.on('simulatorChanged', handler);
      return () => ipcRenderer.removeListener('simulatorChanged', handler);
    },
    getSimWidgetSupport: () => {
      return ipcRenderer.invoke('getSimWidgetSupport');
    },
    saveGarageCoverImage: (buffer: Uint8Array) => {
      return ipcRenderer.invoke('saveGarageCoverImage', Array.from(buffer));
    },
    getGarageCoverImageAsDataUrl: (imagePath: string) => {
      return ipcRenderer.invoke('getGarageCoverImageAsDataUrl', imagePath);
    },
    savePlayerIconImage: (buffer: Uint8Array) => {
      return ipcRenderer.invoke('savePlayerIconImage', Array.from(buffer));
    },
    getPlayerIconImageAsDataUrl: (imagePath: string) => {
      return ipcRenderer.invoke('getPlayerIconImageAsDataUrl', imagePath);
    },
    getAnalyticsOptOut: () => {
      return ipcRenderer.invoke('getAnalyticsOptOut');
    },
    setAnalyticsOptOut: (optOut: boolean) => {
      return ipcRenderer.invoke('setAnalyticsOptOut', optOut);
    },
    getRaceosOptIn: () => {
      return ipcRenderer.invoke('getRaceosOptIn');
    },
    setRaceosOptIn: (optIn: boolean) => {
      return ipcRenderer.invoke('setRaceosOptIn', optIn);
    },
    getCycleProfiles: () => {
      return ipcRenderer.invoke('getCycleProfiles');
    },
    setCycleProfiles: (enabled: boolean) => {
      return ipcRenderer.invoke('setCycleProfiles', enabled);
    },
    getSessionProfileMap: () => {
      return ipcRenderer.invoke('getSessionProfileMap');
    },
    setSessionProfileMap: (map: SessionProfileMap) => {
      return ipcRenderer.invoke('setSessionProfileMap', map);
    },
    getAutodetectGameProfiles: () => {
      return ipcRenderer.invoke('getAutodetectGameProfiles');
    },
    setAutodetectGameProfiles: (enabled: boolean) => {
      return ipcRenderer.invoke('setAutodetectGameProfiles', enabled);
    },
    getGameProfileDefaults: () => {
      return ipcRenderer.invoke('getGameProfileDefaults');
    },
    setGameProfileDefaults: (map: GameProfileDefaults) => {
      return ipcRenderer.invoke('setGameProfileDefaults', map);
    },
    onGameProfileDefaults: (callback: (map: GameProfileDefaults) => void) => {
      const handler = (
        _: Electron.IpcRendererEvent,
        map: GameProfileDefaults
      ) => {
        callback(map);
      };
      ipcRenderer.on('gameProfileDefaults', handler);
      return () => ipcRenderer.removeListener('gameProfileDefaults', handler);
    },
    getGameProfileAssignments: () => {
      return ipcRenderer.invoke('getGameProfileAssignments');
    },
    setGameProfileAssignments: (map: GameProfileAssignments) => {
      return ipcRenderer.invoke('setGameProfileAssignments', map);
    },
    onGameProfileAssignments: (
      callback: (map: GameProfileAssignments) => void
    ) => {
      const handler = (
        _: Electron.IpcRendererEvent,
        map: GameProfileAssignments
      ) => {
        callback(map);
      };
      ipcRenderer.on('gameProfileAssignments', handler);
      return () =>
        ipcRenderer.removeListener('gameProfileAssignments', handler);
    },
    getGameDetectionStatus: () => {
      return ipcRenderer.invoke('getGameDetectionStatus');
    },
    onGameDetectionStatus: (
      callback: (status: GameDetectionStatus) => void
    ) => {
      const handler = (
        _: Electron.IpcRendererEvent,
        status: GameDetectionStatus
      ) => {
        callback(status);
      };
      ipcRenderer.on('gameDetectionStatus', handler);
      return () => ipcRenderer.removeListener('gameDetectionStatus', handler);
    },
    getShowProfileBanner: () => {
      return ipcRenderer.invoke('getShowProfileBanner');
    },
    setShowProfileBanner: (enabled: boolean) => {
      return ipcRenderer.invoke('setShowProfileBanner', enabled);
    },
    listProfiles: () => {
      return ipcRenderer.invoke('listProfiles');
    },
    createProfile: (name: string) => {
      return ipcRenderer.invoke('createProfile', name);
    },
    cloneProfile: (profileId: string) => {
      return ipcRenderer.invoke('cloneProfile', profileId);
    },
    deleteProfile: (profileId: string) => {
      return ipcRenderer.invoke('deleteProfile', profileId);
    },
    renameProfile: (profileId: string, newName: string) => {
      return ipcRenderer.invoke('renameProfile', profileId, newName);
    },
    switchProfile: (profileId: string) => {
      return ipcRenderer.invoke('switchProfile', profileId);
    },
    getCurrentProfile: () => {
      return ipcRenderer.invoke('getCurrentProfile');
    },
    getDashboardForProfile: (profileId: string) => {
      return ipcRenderer.invoke('getDashboardForProfile', profileId);
    },
    updateProfileTheme: (
      profileId: string,
      themeSettings: DashboardProfile['themeSettings']
    ) => {
      return ipcRenderer.invoke('updateProfileTheme', profileId, themeSettings);
    },
    stop: () => {
      ipcRenderer.removeAllListeners('editModeToggled');
      ipcRenderer.removeAllListeners('dashboardUpdated');
      ipcRenderer.removeAllListeners('demoModeChanged');
      ipcRenderer.removeAllListeners('simulatorChanged');
      ipcRenderer.removeAllListeners('simulatorPreference');
      ipcRenderer.removeAllListeners('gameDetectionStatus');
      ipcRenderer.removeAllListeners('gameProfileDefaults');
      ipcRenderer.removeAllListeners('gameProfileAssignments');
      ipcRenderer.removeAllListeners('containerBoundsInfo');
    },
    setAutoStart: (enabled: boolean) => {
      return ipcRenderer.invoke('autostart:set', enabled);
    },
    getDriverTagSettings: () => {
      return ipcRenderer.invoke('getDriverTagSettings');
    },
    saveDriverTagSettings: (settings: unknown) => {
      return ipcRenderer.invoke('saveDriverTagSettings', settings);
    },
    getComponentServerPort: () => {
      return ipcRenderer.invoke('getComponentServerPort');
    },
    exportDashboardToFile: (dashboard: DashboardLayout) => {
      return ipcRenderer.invoke('exportDashboardToFile', dashboard);
    },
    importDashboardFromFile: () => {
      return ipcRenderer.invoke('importDashboardFromFile');
    },
    openLogFolder: () => {
      return ipcRenderer.invoke('openLogFolder');
    },
    exportLogFile: () => {
      return ipcRenderer.invoke('exportLogFile');
    },
    getCurrentDashboard: () => {
      // This is a synchronous getter used in overlay container mode
      // The actual dashboard state is managed by the OverlayContainer component
      return null;
    },
    onContainerBoundsInfo: (callback: (value: ContainerBoundsInfo) => void) => {
      const handler = (
        _: Electron.IpcRendererEvent,
        value: ContainerBoundsInfo
      ) => {
        callback(value);
      };
      ipcRenderer.on('containerBoundsInfo', handler);
      return () => ipcRenderer.removeListener('containerBoundsInfo', handler);
    },
    openWidgetSettings: (widgetType: string) => {
      return ipcRenderer.invoke('openWidgetSettings', widgetType);
    },
    onNavigateToSettings: (callback: (widgetType: string) => void) => {
      const handler = (_: Electron.IpcRendererEvent, widgetType: string) => {
        callback(widgetType);
      };
      ipcRenderer.on('navigateToSettings', handler);
      return () => ipcRenderer.removeListener('navigateToSettings', handler);
    },
  });

  defineBridge<FuelCalculatorBridge>('fuelCalculatorBridge', {
    getHistoricalLaps: (trackId: string | number, carName: string) => {
      return ipcRenderer.invoke('fuel:getHistoricalLaps', trackId, carName);
    },
    saveLap: (trackId: string | number, carName: string, lap: FuelLapData) => {
      return ipcRenderer.invoke('fuel:saveLap', trackId, carName, lap);
    },
    clearHistory: (trackId: string | number, carName: string) => {
      return ipcRenderer.invoke('fuel:clearHistory', trackId, carName);
    },
    clearAllHistory: () => {
      return ipcRenderer.invoke('fuel:clearAllHistory');
    },
    getQualifyMax: (trackId: string | number, carName: string) => {
      return ipcRenderer.invoke('fuel:getQualifyMax', trackId, carName);
    },
    saveQualifyMax: (
      trackId: string | number,
      carName: string,
      val: number | null
    ) => {
      return ipcRenderer.invoke('fuel:saveQualifyMax', trackId, carName, val);
    },
    startNewLog: () => ipcRenderer.invoke('fuel:startNewLog'),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    logData: (data: any) => {
      return ipcRenderer.invoke('fuel:logData', data);
    },
  });

  defineBridge<KeybindingsBridge>('keybindingsBridge', {
    getKeybindings: () => ipcRenderer.invoke('keybindings:get'),
    getRegistrationErrors: () =>
      ipcRenderer.invoke('keybindings:registrationErrors'),
    updateKeybinding: (
      actionId: KeybindingActionId,
      accelerator: string,
      meta?: { label: string; description: string }
    ) => ipcRenderer.invoke('keybindings:update', actionId, accelerator, meta),
    resetKeybinding: (actionId: KeybindingActionId) =>
      ipcRenderer.invoke('keybindings:reset', actionId),
    resetAllKeybindings: () => ipcRenderer.invoke('keybindings:resetAll'),
    startRecording: () => ipcRenderer.invoke('keybindings:startRecording'),
    stopRecording: () => ipcRenderer.invoke('keybindings:stopRecording'),
    onGamepadCaptured: (callback: (token: string) => void) => {
      const handler = (_: Electron.IpcRendererEvent, token: string) =>
        callback(token);
      ipcRenderer.on('keybindings:gamepadCaptured', handler);
      return () =>
        ipcRenderer.removeListener('keybindings:gamepadCaptured', handler);
    },
  });

  // Used only by the hidden WebHID host renderer (src/hidHost.ts) to forward
  // controller button presses to the main process.
  defineBridge<GamepadHostBridge>('gamepadHost', {
    sendButton: (token: string, down: boolean, initial: boolean) =>
      ipcRenderer.send('gamepad:button', token, down, initial),
  });

  defineBridge<PersonalBestLapBridge>('personalBestBridge', {
    getPersonalBest: (trackId: string | number, carName: string) =>
      ipcRenderer.invoke('personalBest:get', trackId, carName),
    setPersonalBest: (
      trackId: string | number,
      carName: string,
      time: number
    ) => ipcRenderer.invoke('personalBest:set', trackId, carName, time),
  });

  defineBridge<LapTraceBridge>('lapTraceBridge', {
    getLapTrace: (
      trackId: number,
      carPath: string,
      kind: LapTraceSource,
      options?: { strict?: boolean }
    ) => ipcRenderer.invoke('lapTrace:get', trackId, carPath, kind, options),
    saveLapTrace: (
      trackId: number,
      carPath: string,
      kind: LapTraceSource,
      record: LapTraceRecord
    ) => ipcRenderer.invoke('lapTrace:save', trackId, carPath, kind, record),
    clearLapTrace: (trackId: number, carPath: string, kind: LapTraceSource) =>
      ipcRenderer.invoke('lapTrace:clear', trackId, carPath, kind),
    pickAndParseIbtLap: () => ipcRenderer.invoke('lapTrace:pickAndParseIbt'),
    fetchLapTraceFromGarage61: (
      trackId: number,
      carPath: string,
      lapId: string
    ) =>
      ipcRenderer.invoke('lapTrace:fetchFromGarage61', trackId, carPath, lapId),
    pickGarage61Csv: () => ipcRenderer.invoke('lapTrace:pickGarage61Csv'),
    notifyReferenceUpdated: () =>
      ipcRenderer.send('lapTrace:notifyReferenceUpdated'),
    onReferenceUpdated: (callback: () => void) => {
      const handler = () => callback();
      ipcRenderer.on('lapTrace:referenceUpdated', handler);
      return () =>
        ipcRenderer.removeListener('lapTrace:referenceUpdated', handler);
    },
    requestClearBestLap: () => ipcRenderer.send('lapTrace:requestClearBestLap'),
    onClearBestLap: (callback: () => void) => {
      const handler = () => callback();
      ipcRenderer.on('lapTrace:clearBestLap', handler);
      return () => ipcRenderer.removeListener('lapTrace:clearBestLap', handler);
    },
    requestClearOptimalLap: (key: LapTraceCarKey) =>
      ipcRenderer.invoke('lapTrace:requestClearOptimalLap', key),
    onClearOptimalLap: (callback: (key: LapTraceCarKey) => void) => {
      const handler = (_event: unknown, key: LapTraceCarKey) => callback(key);
      ipcRenderer.on('lapTrace:clearOptimalLap', handler);
      return () =>
        ipcRenderer.removeListener('lapTrace:clearOptimalLap', handler);
    },
    getCurrentBestLapInfo: () =>
      ipcRenderer.invoke('lapTrace:getCurrentBestLapInfo'),
    getGarage61SearchInfo: () =>
      ipcRenderer.invoke('lapTrace:getGarage61SearchInfo'),
    getSessionBestLap: () => ipcRenderer.invoke('lapTrace:getSessionBestLap'),
    clearSessionBest: (keyId: string) =>
      ipcRenderer.invoke('lapTrace:clearSessionBest', keyId),
  });

  defineBridge<ChromiumFlagsBridge>('chromiumFlagsBridge', {
    getFlags: () => ipcRenderer.invoke('chromiumFlags:get'),
    saveFlags: (flags: ChromiumFlagsType) =>
      ipcRenderer.invoke('chromiumFlags:save', flags),
  });

  defineBridge<RaceControlBridge>('raceControlBridge', {
    getIncidents: () => ipcRenderer.invoke('raceControl:getIncidents'),
    replayIncident: (incident: Incident, seconds: number) =>
      ipcRenderer.invoke('raceControl:replayIncident', incident, seconds),
    replayPitStop: (stop, seconds) =>
      ipcRenderer.invoke('raceControl:replayPitStop', stop, seconds),
    focusDriver: (carNumber: string) =>
      ipcRenderer.invoke('raceControl:focusDriver', carNumber),
    clearIncidents: () => ipcRenderer.invoke('raceControl:clearIncidents'),
    showGantryWindow: () => ipcRenderer.invoke('raceControl:showGantryWindow'),
  });
  defineBridge<LapHistoryBridge>('lapHistoryBridge', {
    getArchived: (sessionNum: number) =>
      ipcRenderer.invoke('lapHistory:getArchived', sessionNum),
  });
}
