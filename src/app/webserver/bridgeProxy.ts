import { Server as HTTPServer } from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import {
  TELEMETRY_INSPECTOR_RATE_HZ,
  type Telemetry,
  type Session,
  type DashboardLayout,
  type InputConfig,
} from '@irdashies/types';
import type {
  IrSdkSourceBridge,
  DashboardBridge,
  PitLaneBridge,
} from '@irdashies/types';
import {
  getActiveSimulator,
  getIsDemoMode,
  onActiveSimulatorChanged,
} from '../bridge/iracingSdk/setup';
import { getAvailableSimulators } from '../bridge/iracingSdk/sims/registry';
import { loadSimWidgetSupport } from '../storage/simWidgetSupport';
import { getDashboardAsync } from '../storage/dashboards';
import logger from '../logger';
import { getHiddenWidgets, onWidgetHiddenChanged } from '../widgetVisibility';
import type { ChannelBus } from '../bridge/channelBridge';
import { getLanguageState, onLanguageChanged } from '../services/language';
import { getRacePlanState, onRacePlanState } from '../services/racePlanSource';
import { isWheelImageFilename } from '@irdashies/shared/wheelImage';

// Export current state so it can be accessed by other parts of the app
export let currentDashboard: DashboardLayout | null = null;

async function dashboardUsesWheel(
  filename: string,
  profileId: string | undefined
): Promise<boolean> {
  const dashboard = profileId
    ? await getDashboardAsync(profileId)
    : currentDashboard;
  return (
    dashboard?.widgets?.some((widget) => {
      if (!widget.enabled || (widget.type ?? widget.id) !== 'input')
        return false;
      const steer = widget.config?.steer as InputConfig['steer'] | undefined;
      return (
        steer?.config?.style === 'custom' &&
        steer.config.customImageFilename === filename
      );
    }) ?? false
  );
}

/**
 * Bridge proxy that exposes Electron bridge data via WebSocket
 * Allows external browsers to receive real-time telemetry, session data, and dashboard configuration
 */
export function createBridgeProxy(
  httpServer: HTTPServer,
  irsdkBridge: IrSdkSourceBridge,
  dashboardBridge?: DashboardBridge,
  channelBus?: ChannelBus,
  pitLaneBridge?: PitLaneBridge
) {
  const wss = new WebSocketServer({ server: httpServer });
  // ws forwards HTTP bind errors before tryListen sees them. An unhandled
  // error here would interrupt HTTP event dispatch and prevent retries.
  wss.on('error', (error) => {
    if (httpServer.listening) logger.error('WebSocket server error', error);
  });

  const clients = new Set<WebSocket>();
  const inspectorStreams = new Map<
    WebSocket,
    Set<'telemetryInspector' | 'sessionData'>
  >();
  const racePlanSubscriptions = new Map<WebSocket, () => void>();
  let nextChannelTargetId = -1;
  let currentTelemetry: Telemetry | null = null;
  let lastTelemetryBroadcastTime = Number.NEGATIVE_INFINITY;
  let currentSession: Session | null = null;
  let isRunning = false;
  let isDemoMode = getIsDemoMode();
  // Browser views are not BrowserWindows, so OverlayManager's 'simulatorChanged'
  // publish never reaches them. Without this they never learn which sim is
  // running and show every enabled widget, including ones simWidgetSupport.json
  // disables for that sim.
  let activeSimulator = getActiveSimulator() ?? null;

  if (dashboardBridge?.getCurrentDashboard) {
    currentDashboard = dashboardBridge.getCurrentDashboard();
  }

  const broadcast = (type: string, data: unknown) => {
    let message: string | undefined;
    clients.forEach((client) => {
      if (
        (type === 'telemetry' || type === 'sessionData') &&
        !inspectorStreams
          .get(client)
          ?.has(type === 'telemetry' ? 'telemetryInspector' : 'sessionData')
      ) {
        return;
      }
      if (client.readyState === WebSocket.OPEN) {
        // Serialize once, only after finding an eligible recipient.
        message ??= JSON.stringify({ type, data });
        client.send(message);
      }
    });
  };

  let currentBridge: IrSdkSourceBridge | null = null;
  let unsubscribeFunctions: (() => void)[] = [];

  const subscribeToBridge = (bridge: IrSdkSourceBridge) => {
    currentBridge = bridge;

    const unsubTelemetry = bridge.onTelemetry((telemetry: Telemetry) => {
      currentTelemetry = telemetry;
      const now = performance.now();
      if (
        clients.size > 0 &&
        now - lastTelemetryBroadcastTime >= 1000 / TELEMETRY_INSPECTOR_RATE_HZ
      ) {
        lastTelemetryBroadcastTime = now;
        broadcast('telemetry', telemetry);
      }
    });

    const unsubSession = bridge.onSessionData((session: Session) => {
      currentSession = session;
      if (clients.size > 0) {
        broadcast('sessionData', session);
      }
    });

    const unsubRunning = bridge.onRunningState((running: boolean) => {
      isRunning = running;
      if (!running) currentSession = null;
      if (clients.size > 0) {
        broadcast('runningState', running);
      }
    });

    unsubscribeFunctions = [unsubTelemetry, unsubSession, unsubRunning].filter(
      (fn) => typeof fn === 'function'
    );
  };

  const unsubscribeFromBridge = () => {
    unsubscribeFunctions.forEach((unsub) => unsub());
    unsubscribeFunctions = [];
    currentSession = null;
  };

  const resubscribeToBridge = (newBridge: IrSdkSourceBridge) => {
    logger.info('Bridge proxy: Re-subscribing to new bridge...');
    unsubscribeFromBridge();
    currentTelemetry = null;
    isRunning = false;
    subscribeToBridge(newBridge);
  };

  onActiveSimulatorChanged((simulator) => {
    activeSimulator = simulator;
    broadcast('simulatorChanged', simulator);
  });

  // Per-widget hotkeys only reach overlay windows; forward them so a
  // commentator can show or hide broadcast widgets on the OBS page too.
  onWidgetHiddenChanged((widgetId, hide) =>
    broadcast('widgetToggleHide', { widgetId, hide })
  );

  onLanguageChanged(({ overlay }) => broadcast('languageChanged', overlay));

  if (dashboardBridge) {
    dashboardBridge.dashboardUpdated((dashboard, profileId, saveId) => {
      currentDashboard = dashboard;
      broadcast('dashboardUpdated', { dashboard, profileId, saveId });
    });

    if (dashboardBridge.onDemoModeChanged) {
      dashboardBridge.onDemoModeChanged((demoMode: boolean) => {
        isDemoMode = demoMode;
        broadcast('demoModeChanged', demoMode);
      });
    }
  }

  wss.on('connection', (ws: WebSocket) => {
    clients.add(ws);
    inspectorStreams.set(ws, new Set());
    const channelTarget = {
      id: nextChannelTargetId--,
      isDestroyed: () => ws.readyState === WebSocket.CLOSED,
      isVisible: () => ws.readyState === WebSocket.OPEN,
      send: (_delivery: string, channel: string, payload: unknown) => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(
            JSON.stringify({ type: 'channel', data: { channel, payload } })
          );
        }
      },
    };

    if (unsubscribeFunctions.length === 0) {
      logger.info('No active subscriptions, subscribing to bridge...');
      subscribeToBridge(currentBridge || irsdkBridge);
    }

    ws.send(
      JSON.stringify({
        type: 'initialState',
        data: {
          isRunning,
          dashboard: currentDashboard,
          isDemoMode,
          simulator: activeSimulator,
          hiddenWidgets: getHiddenWidgets(),
          language: getLanguageState().overlay,
        },
      })
    );

    ws.on('message', async (message: Buffer) => {
      try {
        const parsed = JSON.parse(message.toString());

        switch (parsed.type) {
          case 'pitLane:getData':
          case 'pitLane:updateData':
          case 'pitLane:getCurrentTrack':
          case 'pitLane:resetData': {
            const { type, requestId, data } = parsed;
            try {
              if (!pitLaneBridge)
                throw new Error('Pit lane calibration is unavailable');
              let result: unknown;
              if (type === 'pitLane:getData')
                result = await pitLaneBridge.getPitLaneData(data?.trackId);
              else if (type === 'pitLane:updateData')
                result = await pitLaneBridge.updatePitLaneData(
                  data?.trackId,
                  data?.update,
                  data?.revision,
                  data?.sourceId
                );
              else if (type === 'pitLane:resetData')
                result = await pitLaneBridge.resetPitLaneData(data?.trackId);
              else result = await pitLaneBridge.getCurrentTrackPitLaneInfo();
              ws.send(
                JSON.stringify({ type, requestId, data: result ?? null })
              );
            } catch (error) {
              ws.send(
                JSON.stringify({
                  type,
                  requestId,
                  error:
                    error instanceof Error
                      ? error.message
                      : 'Pit lane request failed',
                })
              );
            }
            break;
          }
          case 'telemetryInspectorSubscribe': {
            const stream = parsed.data?.stream;
            if (stream !== 'telemetryInspector' && stream !== 'sessionData') {
              throw new Error('Invalid Telemetry Inspector subscription');
            }
            inspectorStreams.get(ws)?.add(stream);
            const current =
              stream === 'telemetryInspector'
                ? currentTelemetry
                : currentSession;
            if (current !== null && ws.readyState === WebSocket.OPEN) {
              ws.send(
                JSON.stringify({
                  type: stream === 'telemetryInspector' ? 'telemetry' : stream,
                  data: current,
                })
              );
            }
            break;
          }
          case 'telemetryInspectorUnsubscribe': {
            const stream = parsed.data?.stream;
            if (stream !== 'telemetryInspector' && stream !== 'sessionData') {
              throw new Error('Invalid Telemetry Inspector unsubscribe');
            }
            inspectorStreams.get(ws)?.delete(stream);
            break;
          }
          // Read-only: browser views show the plan but never change it.
          case 'racePlan:getState': {
            ws.send(
              JSON.stringify({
                type: parsed.type,
                requestId: parsed.requestId,
                data: await getRacePlanState(),
              })
            );
            break;
          }
          case 'racePlan:subscribe': {
            if (racePlanSubscriptions.has(ws)) break;
            racePlanSubscriptions.set(
              ws,
              onRacePlanState((state) => {
                if (ws.readyState === WebSocket.OPEN) {
                  ws.send(
                    JSON.stringify({ type: 'racePlanState', data: state })
                  );
                }
              })
            );
            break;
          }
          case 'racePlan:unsubscribe': {
            racePlanSubscriptions.get(ws)?.();
            racePlanSubscriptions.delete(ws);
            break;
          }
          case 'channelSubscribe': {
            const channel = parsed.data?.channel;
            const rate = parsed.data?.requestedRateHz;
            if (
              typeof channel !== 'string' ||
              (rate !== undefined && typeof rate !== 'number')
            ) {
              throw new Error('Invalid channel subscription');
            }
            channelBus?.subscribe(channelTarget, channel, rate);
            break;
          }
          case 'channelUnsubscribe': {
            const channel = parsed.data?.channel;
            if (typeof channel !== 'string') {
              throw new Error('Invalid channel unsubscribe');
            }
            channelBus?.unsubscribe(channelTarget.id, channel);
            break;
          }
          case 'getActiveSimulator': {
            const { requestId } = parsed;
            ws.send(
              JSON.stringify({
                type: 'getActiveSimulator',
                requestId,
                data: activeSimulator,
              })
            );
            break;
          }
          case 'getAvailableSimulators': {
            const { requestId } = parsed;
            ws.send(
              JSON.stringify({
                type: 'getAvailableSimulators',
                requestId,
                data: getAvailableSimulators(),
              })
            );
            break;
          }
          case 'getSimWidgetSupport': {
            const { requestId } = parsed;
            ws.send(
              JSON.stringify({
                type: 'getSimWidgetSupport',
                requestId,
                data: await loadSimWidgetSupport(),
              })
            );
            break;
          }
          case 'getDashboard':
            ws.send(
              JSON.stringify({
                type: 'dashboard',
                data: currentDashboard,
              })
            );
            break;
          case 'getDashboardForProfile': {
            const { requestId, data } = parsed;
            const result =
              (await dashboardBridge?.getDashboardForProfile?.(
                data.profileId
              )) || currentDashboard;
            ws.send(
              JSON.stringify({
                type: 'getDashboardForProfile',
                requestId,
                data: result,
              })
            );
            break;
          }
          case 'reloadDashboard':
            dashboardBridge?.reloadDashboard();
            break;
          case 'saveDashboard': {
            const { dashboard, options } = parsed.data || {};
            if (dashboard && dashboardBridge) {
              dashboardBridge.saveDashboard(dashboard, options);
            }
            break;
          }
          case 'getAppVersion': {
            const { requestId } = parsed;
            const result = await dashboardBridge?.getAppVersion();
            ws.send(
              JSON.stringify({
                type: 'getAppVersion',
                requestId,
                data: result,
              })
            );
            break;
          }
          case 'getGarageCoverImageAsDataUrl': {
            const { requestId, data } = parsed;
            const result = await dashboardBridge?.getGarageCoverImageAsDataUrl(
              data.imagePath
            );
            ws.send(
              JSON.stringify({
                type: 'getGarageCoverImageAsDataUrl',
                requestId,
                data: result,
              })
            );
            break;
          }
          case 'getPlayerIconImageAsDataUrl': {
            const { requestId, data } = parsed;
            if (!data || typeof data.imagePath !== 'string') {
              ws.send(
                JSON.stringify({
                  type: 'getPlayerIconImageAsDataUrl',
                  requestId,
                  data: null,
                })
              );
              break;
            }
            const result = await dashboardBridge?.getPlayerIconImageAsDataUrl(
              data.imagePath
            );
            ws.send(
              JSON.stringify({
                type: 'getPlayerIconImageAsDataUrl',
                requestId,
                data: result,
              })
            );
            break;
          }
          case 'savePlayerIconImage': {
            const { requestId, data } = parsed;
            const buffer = Array.isArray(data?.buffer)
              ? new Uint8Array(data.buffer)
              : null;
            if (!buffer) {
              ws.send(
                JSON.stringify({
                  type: 'savePlayerIconImage',
                  requestId,
                  data: '',
                })
              );
              break;
            }
            try {
              const result = await dashboardBridge?.savePlayerIconImage(buffer);
              ws.send(
                JSON.stringify({
                  type: 'savePlayerIconImage',
                  requestId,
                  data: result ?? '',
                })
              );
            } catch (err) {
              logger.error('[bridgeProxy] savePlayerIconImage failed:', err);
              ws.send(
                JSON.stringify({
                  type: 'savePlayerIconImage',
                  requestId,
                  data: '',
                })
              );
            }
            break;
          }
          case 'getWheelImageAsDataUrl': {
            const { requestId, data } = parsed;
            const filename = data?.filename;
            const profileId = data?.profileId;
            let image: string | null = null;
            if (
              isWheelImageFilename(filename) &&
              (profileId === undefined ||
                (typeof profileId === 'string' && profileId.length <= 128)) &&
              (await dashboardUsesWheel(filename, profileId))
            ) {
              const loaded =
                await dashboardBridge?.getWheelImageAsDataUrl?.(filename);
              // A profile or widget can change while the asset is being read.
              if (await dashboardUsesWheel(filename, profileId))
                image = loaded ?? null;
            }
            ws.send(
              JSON.stringify({
                type: parsed.type,
                requestId,
                data: image,
              })
            );
            break;
          }
          case 'getCurrentProfile': {
            const { requestId } = parsed;
            const result = await dashboardBridge?.getCurrentProfile();
            ws.send(
              JSON.stringify({
                type: 'getCurrentProfile',
                requestId,
                data: result,
              })
            );
            break;
          }
          case 'listProfiles': {
            const { requestId } = parsed;
            const result = await dashboardBridge?.listProfiles();
            ws.send(
              JSON.stringify({
                type: 'listProfiles',
                requestId,
                data: result,
              })
            );
            break;
          }
          case 'updateProfileTheme': {
            const { requestId, data } = parsed;
            await dashboardBridge?.updateProfileTheme(
              data.profileId,
              data.themeSettings
            );
            ws.send(
              JSON.stringify({
                type: 'updateProfileTheme',
                requestId,
                data: null,
              })
            );
            break;
          }
          default:
            logger.info('Bridge proxy: Unknown message type:', parsed.type);
            break;
        }
      } catch (error) {
        logger.error('Error parsing client message:', error);
      }
    });

    ws.on('close', () => {
      clients.delete(ws);
      inspectorStreams.delete(ws);
      racePlanSubscriptions.get(ws)?.();
      racePlanSubscriptions.delete(ws);
      channelBus?.removeRenderer(channelTarget.id);

      if (clients.size === 0) {
        logger.info('No clients connected, unsubscribing from bridge...');
        unsubscribeFromBridge();
      }
    });

    ws.on('error', (error: Error) => {
      logger.error('WebSocket error:', error);
    });
  });

  return { wss, resubscribeToBridge };
}
