import './frontend/index.css';
import { lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import {
  DashboardProvider,
  ReferenceStoreProvider,
  RunningStateProvider,
  SectorTimingUpdater,
  useLapTraceRecorder,
  useSessionStore,
  useTelemetryStore,
} from '@irdashies/context';
import {
  channelRegistry,
  type ActiveSimulator,
  type IrSdkBridge,
  type LapTraceConfig,
  type Session,
  type TrackStateSnapshot,
} from '@irdashies/types';
import type {
  WidgetPreviewConfig,
  WidgetPreviewMessage,
  WidgetPreviewRequest,
} from './types/widgetPreview';
import { createPreviewFrameBridge } from '@irdashies/domain/widgetPreview/frameBridge';
import { effectiveReferenceSource } from '@irdashies/domain/lapTrace/effectiveReferenceSource';
import { useOptimalLapAvailable } from '@irdashies/domain/lapTrace/useOptimalLapAvailable';
import { createPreviewDashboardBridge } from '@irdashies/domain/widgetPreview/dashboardBridge';
import { createPreviewStorage } from '@irdashies/domain/widgetPreview/previewStorage';
import {
  previewDashboard,
  resolvePreviewWidget,
} from '@irdashies/domain/widgetPreview/presentation';
import { getWidget } from './frontend/WidgetIndex';
import { WidgetRuntimeProvider } from './frontend/widgetRuntime';
import { WidgetScale } from '@irdashies/domain/widgetPresentation/WidgetScale';
import { WidgetInstanceProvider } from '@irdashies/domain/widgetInstance';
import { ThemeManager } from './frontend/components/ThemeManager/ThemeManager';
import { ErrorBoundary } from './frontend/components/ErrorBoundary/ErrorBoundary';
import { LanguageProvider, useT } from './frontend/i18n';
import { startPreviewLanguage } from './frontend/i18n/previewLanguage';
const GantryPreview = lazy(() =>
  import('./frontend/windows/GantryWindow').then((module) => ({
    default: module.GantryContent,
  }))
);

// This entry has no preload. Its only data source is its owning preview host.
const send = (request: WidgetPreviewRequest) =>
  window.parent.postMessage(request, '*');
const channels = createPreviewFrameBridge(send);
const source: IrSdkBridge = {
  onRunningState: (callback) => {
    callback(true);
    return () => undefined;
  },
  onSessionData: () => () => undefined,
  getRunningState: async () => true,
  stop: () => undefined,
};
window.channelBridge = channels.bridge;
const storage = createPreviewStorage();
window.fuelCalculatorBridge = storage.fuel;
window.lapTraceBridge = storage.lapTrace;
window.raceControlBridge = storage.raceControl;
const personalBests = new Map<string, number>();
window.personalBestBridge = {
  getPersonalBest: async (track, car) =>
    personalBests.get(`${track}:${car}`) ?? null,
  setPersonalBest: async (track, car, time) => {
    personalBests.set(`${track}:${car}`, time);
  },
};

// Widget UI preferences belong to this disposable frame, too.
const preferences = new Map<string, string>();
const memoryStorage: Storage = {
  get length() {
    return preferences.size;
  },
  clear: () => preferences.clear(),
  getItem: (key) => preferences.get(key) ?? null,
  key: (index) => [...preferences.keys()][index] ?? null,
  removeItem: (key) => preferences.delete(key),
  setItem: (key, value) => {
    preferences.set(key, value);
  },
};
Object.defineProperty(window, 'localStorage', {
  value: memoryStorage,
  configurable: true,
});

const element = document.getElementById('app');
if (!element) throw new Error('No preview root');
const root = createRoot(element);
let dashboard: ReturnType<typeof createPreviewDashboardBridge> | undefined;
let currentType: string | undefined;
let assetId = 0;
const assets = new Map<number, (dataUrl: string | null) => void>();
const readAsset = (
  kind: Extract<WidgetPreviewRequest, { type: 'preview:asset' }>['kind'],
  filename: string
) =>
  new Promise<string | null>((resolve) => {
    const requestId = ++assetId;
    const timer = setTimeout(() => {
      assets.delete(requestId);
      resolve(null);
    }, 5000);
    assets.set(requestId, (dataUrl) => {
      clearTimeout(timer);
      assets.delete(requestId);
      resolve(dataUrl);
    });
    send({ type: 'preview:asset', kind, filename, requestId });
  });

const LapTraceRecorder = ({
  config,
  simulator,
}: {
  config: LapTraceConfig;
  simulator: ActiveSimulator | null;
}) => {
  const optimalLapAvailable = useOptimalLapAvailable();
  useLapTraceRecorder(
    effectiveReferenceSource(
      config.referenceSource ?? 'best',
      simulator,
      optimalLapAvailable
    ),
    true,
    config.brakeCueMinPeak
  );
  return null;
};

const DisplayError = () => (
  <p className="p-4 text-sm text-slate-300">
    {useT('settings')('preview.displayError')}
  </p>
);

const LoadingWidget = () => (
  <p className="p-4 text-sm text-slate-400">
    {useT('settings')('preview.loadingWidget')}
  </p>
);

function renderPreview(config: WidgetPreviewConfig, session?: Session) {
  const widget = resolvePreviewWidget(config.dashboard, config.widgetId);
  if (!widget) return;
  const type = widget.type ?? widget.id;
  const Widget = getWidget(type);
  if (!Widget) return;
  currentType = type;
  const value = previewDashboard(config.dashboard, widget);
  if (!dashboard) {
    dashboard = createPreviewDashboardBridge(value, {
      readAsset,
      simulator: config.simulator,
    });
    window.dashboardBridge = dashboard.bridge;
  } else dashboard.update(value, config.simulator ?? null);
  if (session) {
    useSessionStore.getState().setSession(session);
    storage.updateSession(session);
  }
  root.render(
    <LanguageProvider>
      <DashboardProvider bridge={dashboard.bridge}>
        <RunningStateProvider bridge={source}>
          <ThemeManager>
            <WidgetRuntimeProvider widgetType={type}>
              <ReferenceStoreProvider bridge={channels.bridge} />
              <SectorTimingUpdater
                enabled={['map', 'flatmap'].includes(type)}
              />
              {type === 'laptrace' && (
                <LapTraceRecorder
                  config={widget.config as unknown as LapTraceConfig}
                  simulator={config.simulator ?? null}
                />
              )}
              <WidgetScale scale={widget.scale} corners={widget.corners}>
                <ErrorBoundary
                  label={`preview:${type}`}
                  fallback={<DisplayError />}
                >
                  <Suspense fallback={<LoadingWidget />}>
                    {type === 'gantry' ? (
                      <GantryPreview />
                    ) : (
                      <WidgetInstanceProvider widget={value.widgets[0]}>
                        <Widget {...value.widgets[0].config} />
                      </WidgetInstanceProvider>
                    )}
                  </Suspense>
                </ErrorBoundary>
              </WidgetScale>
            </WidgetRuntimeProvider>
          </ThemeManager>
        </RunningStateProvider>
      </DashboardProvider>
    </LanguageProvider>
  );
}

window.addEventListener('message', (event: MessageEvent<unknown>) => {
  if (
    event.source !== window.parent ||
    !event.data ||
    typeof event.data !== 'object' ||
    !('type' in event.data)
  )
    return;
  // The source is checked above; configuration and snapshots come from our host.
  const message = event.data as WidgetPreviewMessage;
  if (message.type === 'preview:telemetry')
    useTelemetryStore.getState().setTelemetry(message.telemetry);
  else if (message.type === 'preview:asset')
    assets.get(message.requestId)?.(message.dataUrl);
  else if (message.type === 'preview:init')
    renderPreview(message.config, message.session);
  else if (message.type === 'preview:config' && dashboard)
    renderPreview(message.config);
  else if (
    message.type === 'preview:snapshot' &&
    Object.hasOwn(channelRegistry, message.channel)
  ) {
    let payload = message.payload;
    if (
      currentType === 'garagecover' &&
      message.channel === 'track-state.snapshot'
    )
      payload = {
        ...(payload as TrackStateSnapshot),
        isOnTrack: false,
        isInGarage: true,
        isGarageVisible: true,
      };
    channels.receive(message.channel, payload);
  }
});
// The host sends the widget once it hears `ready`, so the language is first.
void startPreviewLanguage().finally(() => send({ type: 'preview:ready' }));
