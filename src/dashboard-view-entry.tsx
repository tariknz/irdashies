import './frontend/index.css';
import './frontend/theme.css';
import logger from './frontend/utils/logger';
import { createRoot } from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import { DashboardView } from './frontend/components/DashboardView/DashboardView';
import { ThemeManager } from './frontend/components/ThemeManager/ThemeManager';
import { DashboardProvider, RunningStateProvider } from '@irdashies/context';
import type {
  DashboardBridge,
  FuelCalculatorBridge,
  RacePlanBridge,
} from '@irdashies/types';
import { RendererDataProviders } from './frontend/components/RendererDataProviders/RendererDataProviders';
import { LanguageProvider } from './frontend/i18n';
import { startBrowserLanguage } from './frontend/i18n/startWindowLanguage';
import { LapTraceUpdater } from './frontend/components/OverlayContainer/LapTraceUpdater';

const urlParams = new URLSearchParams(window.location.search);
const profileId = urlParams.get('profile') || undefined;
logger.info('[DashboardView] URL profile parameter:', profileId);
const wsUrl = urlParams.get('wsUrl') || 'http://localhost:3000';
// Set by /widget/<id>: draw that one widget filling the window instead of the
// whole dashboard, so one page can be pointed at one VR overlay tab.
const soloWidgetId = urlParams.get('widget') || undefined;
const debugMode = urlParams.get('debug') === 'true';

if (debugMode) {
  (window as Window & { __DEBUG_MODE__?: boolean }).__DEBUG_MODE__ = true;
}

async function initializeDashboardView() {
  const { WebSocketBridge } = await import('./app/webserver/componentRenderer');
  const bridge = new WebSocketBridge(profileId);

  const closeBridge = (event: PageTransitionEvent) => {
    if (!event.persisted) bridge.stop();
  };
  window.addEventListener('pagehide', closeBridge);
  await bridge.connect(wsUrl);
  window.irsdkBridge = bridge;
  window.channelBridge = bridge;
  window.pitLaneBridge = bridge;
  window.telemetryInspectorBridge = bridge;
  // Only the per-widget toggles reach the browser view; the global hide
  // (Alt+H) is for the overlay on the streamer's own screen.
  window.globalKey = {
    onToggle: () => () => undefined,
    onWidgetToggle: (cb) => bridge.onWidgetToggle(cb),
  };
  window.fuelCalculatorBridge = {
    getHistoricalLaps: async () => [],
    saveLap: async () => undefined,
    clearHistory: async () => undefined,
    clearAllHistory: async () => undefined,
    getQualifyMax: async () => null,
    saveQualifyMax: async () => undefined,
    startNewLog: async () => undefined,
    logData: async () => undefined,
  } satisfies FuelCalculatorBridge;
  // Read-only: the plan is chosen and the API key saved in the app's Settings.
  const readOnly = () =>
    Promise.reject(new Error('Race plan settings are only in the app'));
  window.racePlanBridge = {
    getState: async () => {
      const state = await bridge.getRacePlanState();
      if (!state) throw new Error('Race plan state is unavailable');
      return state;
    },
    onStateChanged: (callback) => bridge.onRacePlanState(callback),
    choosePlanning: readOnly,
    setConfig: readOnly,
    setApiKey: readOnly,
    clearApiKey: readOnly,
    listPlannings: readOnly,
    refreshNow: readOnly,
  } satisfies RacePlanBridge;

  await startBrowserLanguage((callback) => bridge.onLanguage(callback));

  const rootElement = document.getElementById('root');
  if (!rootElement) {
    throw new Error('Root element not found');
  }

  const root = createRoot(rootElement);

  root.render(
    <LanguageProvider>
      <HashRouter>
        <DashboardProvider
          bridge={bridge as DashboardBridge}
          profileId={profileId}
        >
          <RunningStateProvider bridge={bridge}>
            <RendererDataProviders browser widgetId={soloWidgetId} />
            {/* The lap trace widget draws nothing without its recorder: the
              recorder is what allocates the active lap and feeds it from
              telemetry. DashboardView renders the widget but mounts no
              updaters of its own. */}
            <LapTraceUpdater browser />
            <ThemeManager>
              <DashboardView soloWidgetId={soloWidgetId} />
            </ThemeManager>
          </RunningStateProvider>
        </DashboardProvider>
      </HashRouter>
    </LanguageProvider>
  );
}

initializeDashboardView().catch(logger.error);
