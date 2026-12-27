/* eslint-disable @typescript-eslint/no-explicit-any */
import { ChannelSubscriptions } from '../../shared/channelSubscriptions';
import {
  DEFAULT_SIM_WIDGET_SUPPORT,
  type ActiveSimulator,
  type ChannelBridge,
  type ChannelName,
  type ChannelPayloads,
  type DashboardUpdateListener,
  type IrSdkBridge,
  type PitLaneBridge,
  type PitLaneCalibration,
  type PitLaneTrackData,
  type CurrentTrackPitLaneInfo,
  type RacePlanState,
  type SimWidgetSupportConfig,
  type TelemetryInspectorBridge,
  type Session,
  type Telemetry,
} from '../../types';
import logger from '../../frontend/utils/logger';
import { validateImageDataUrl } from '@irdashies/utils/imageDataUrl';

const isDebugMode = () =>
  typeof window !== 'undefined' && (window as any).__DEBUG_MODE__ === true;

const debugLog = (...args: any[]) => {
  if (isDebugMode()) {
    logger.info(...args);
  }
};

/**
 * Web-based bridge that connects to the WebSocket server
 */
export class WebSocketBridge
  implements IrSdkBridge, TelemetryInspectorBridge, ChannelBridge, PitLaneBridge
{
  private socket: WebSocket | null;
  private telemetryCallbacks: Set<(data: Telemetry) => void>;
  private sessionCallbacks: Set<(data: Session) => void>;
  private runningCallbacks: Set<(running: boolean) => void>;
  private readonly channelSubscriptions = new ChannelSubscriptions(
    (channel, requestedRateHz) => {
      if (this.socket?.readyState === WebSocket.OPEN)
        this.socket.send(
          JSON.stringify({
            type: 'channelSubscribe',
            data: { channel, requestedRateHz },
          })
        );
    },
    (channel) => {
      if (this.socket?.readyState === WebSocket.OPEN)
        this.socket.send(
          JSON.stringify({ type: 'channelUnsubscribe', data: { channel } })
        );
    }
  );
  private isConnecting: boolean;
  private connectionPromise: Promise<void> | null;
  private isConnected: boolean;
  private wsUrl: string;
  private reconnectTimer: ReturnType<typeof setTimeout> | null;
  private reconnectAttempts: number;
  private maxReconnectAttempts: number;
  private reconnectDelay: number;
  private reconnectDelayMax: number;

  private dashboardUpdateCallbacks: Set<DashboardUpdateListener>;
  private demoModeCallbacks: Set<(value: boolean) => void>;
  private simulatorCallbacks: Set<(value: ActiveSimulator | null) => void>;
  private lastDashboard: any = null;
  private currentIsDemoMode = false;
  /**
   * The running simulator, as last reported by the server. Held so a hook that
   * subscribes after initialState landed is answered immediately rather than
   * waiting for the next change -- the sim rarely changes mid-session, so
   * waiting would leave the widget filtering off for the whole run.
   */
  private currentSimulator: ActiveSimulator | null = null;
  /** Widgets hidden by their hotkey, so a late subscriber is told at once. */
  private hiddenWidgets = new Set<string>();
  private widgetToggleCallbacks = new Set<
    (widgetId: string, hide: boolean) => void
  >();
  private languageCallbacks = new Set<(language: string) => void>();
  /**
   * The sim's running state, so a late subscriber is told at once: the page
   * renders after initialState landed, and only changes follow it.
   */
  private currentIsRunning: boolean | undefined;
  /** The overlay language, so a late subscriber is told at once. */
  private currentLanguage: string | undefined;
  private racePlanCallbacks = new Set<(state: RacePlanState) => void>();
  private connectionOpenedCallbacks = new Set<() => void>();
  /** Counts pushes so a reconnect seed older than a push is dropped. */
  private racePlanPushCount = 0;

  constructor(private readonly profileId?: string) {
    this.telemetryCallbacks = new Set();
    this.sessionCallbacks = new Set();
    this.runningCallbacks = new Set();
    this.dashboardUpdateCallbacks = new Set();
    this.demoModeCallbacks = new Set();
    this.simulatorCallbacks = new Set();
    this.socket = null;
    this.isConnecting = false;
    this.isConnected = false;
    this.connectionPromise = null;
    this.wsUrl = '';
    this.reconnectTimer = null;
    this.reconnectAttempts = 0;
    this.maxReconnectAttempts = Infinity;
    this.reconnectDelay = 1000;
    this.reconnectDelayMax = 5000;
  }

  private pitLaneRequest<Result>(
    type: string,
    data?: unknown
  ): Promise<Result> {
    return new Promise((resolve, reject) => {
      const socket = this.socket;
      if (!socket || socket.readyState !== WebSocket.OPEN) {
        reject(
          new Error('Pit lane calibration is unavailable while disconnected')
        );
        return;
      }
      const requestId = Math.random().toString(36).slice(2);
      const cleanup = () => {
        clearTimeout(timeout);
        socket.removeEventListener('message', handler);
      };
      const handler = (event: MessageEvent) => {
        const response = JSON.parse(event.data);
        if (response.type !== type || response.requestId !== requestId) return;
        cleanup();
        if (response.error) reject(new Error(response.error));
        else resolve(response.data as Result);
      };
      const timeout = setTimeout(() => {
        cleanup();
        reject(new Error('Pit lane calibration request timed out'));
      }, 5000);
      socket.addEventListener('message', handler);
      socket.send(JSON.stringify({ type, requestId, data }));
    });
  }

  getPitLaneData(trackId: string): Promise<PitLaneCalibration> {
    return this.pitLaneRequest('pitLane:getData', { trackId });
  }

  updatePitLaneData(
    trackId: string,
    update: Partial<PitLaneTrackData>,
    revision: number,
    sourceId: string
  ): Promise<boolean> {
    return this.pitLaneRequest('pitLane:updateData', {
      trackId,
      update,
      revision,
      sourceId,
    });
  }

  getCurrentTrackPitLaneInfo(): Promise<CurrentTrackPitLaneInfo | null> {
    return this.pitLaneRequest('pitLane:getCurrentTrack');
  }

  async resetPitLaneData(trackId: string): Promise<void> {
    await this.pitLaneRequest('pitLane:resetData', { trackId });
  }

  private handleMessage(event: MessageEvent) {
    try {
      const message = JSON.parse(event.data);
      const { type, data } = message;

      switch (type) {
        case 'initialState': {
          const state = data;
          debugLog('Received initialState from bridge');

          if (state.telemetry) {
            this.telemetryCallbacks.forEach((cb) => {
              try {
                cb(state.telemetry);
              } catch (e) {
                logger.error('Error in telemetry callback:', e);
              }
            });
          }
          if (state.sessionData) {
            this.sessionCallbacks.forEach((cb) => {
              try {
                cb(state.sessionData);
              } catch (e) {
                logger.error('Error in session callback:', e);
              }
            });
          }
          if (state.dashboard) {
            this.lastDashboard = state.dashboard;
            this.dashboardUpdateCallbacks.forEach((cb) => {
              try {
                cb(state.dashboard);
              } catch (e) {
                logger.error('Error in dashboard callback:', e);
              }
            });
          }
          if (state.isRunning !== undefined) {
            this.publishRunningState(state.isRunning);
          }
          if (state.isDemoMode !== undefined) {
            this.currentIsDemoMode = state.isDemoMode;
            this.demoModeCallbacks.forEach((cb) => {
              try {
                cb(state.isDemoMode);
              } catch (e) {
                logger.error('Error in demo mode callback:', e);
              }
            });
          }
          if (state.simulator !== undefined) {
            this.publishSimulator(state.simulator);
          }
          this.publishLanguage(state.language);
          if (Array.isArray(state.hiddenWidgets)) {
            // A reconnect may follow a toggle we missed; resync both ways.
            const next = new Set<string>(state.hiddenWidgets);
            new Set([...this.hiddenWidgets, ...next]).forEach((id) =>
              this.publishWidgetToggle(id, next.has(id))
            );
          }
          break;
        }
        case 'telemetry':
          this.telemetryCallbacks.forEach((cb) => {
            try {
              cb(data);
            } catch (e) {
              logger.error('Error in telemetry callback:', e);
            }
          });
          break;
        case 'channel': {
          const channel = data?.channel as ChannelName;
          this.channelSubscriptions.deliver(channel, data.payload);
          break;
        }
        case 'sessionData':
          this.sessionCallbacks.forEach((cb) => {
            try {
              cb(data);
            } catch (e) {
              logger.error('Error in session callback:', e);
            }
          });
          break;
        case 'runningState':
          this.publishRunningState(data);
          break;
        case 'dashboardUpdated': {
          const {
            dashboard: updatedDashboard,
            profileId: updatedProfileId,
            saveId,
          } = data || {};
          if (updatedDashboard) {
            this.lastDashboard = updatedDashboard;
            this.dashboardUpdateCallbacks.forEach((cb) => {
              try {
                cb(updatedDashboard, updatedProfileId, saveId);
              } catch (e) {
                logger.error('Error in dashboard update callback:', e);
              }
            });
          }
          break;
        }
        case 'demoModeChanged':
          this.currentIsDemoMode = data;
          this.demoModeCallbacks.forEach((cb) => {
            try {
              cb(data);
            } catch (e) {
              logger.error('Error in demo mode callback:', e);
            }
          });
          break;
        case 'simulatorChanged':
          this.publishSimulator(data ?? null);
          break;
        case 'languageChanged':
          this.publishLanguage(data);
          break;
        case 'widgetToggleHide':
          if (typeof data?.widgetId === 'string') {
            this.publishWidgetToggle(data.widgetId, !!data.hide);
          }
          break;
        case 'racePlanState':
          if (data) {
            this.racePlanPushCount += 1;
            this.publishRacePlanState(data);
          }
          break;
        case 'dashboard':
          this.lastDashboard = data;
          this.dashboardUpdateCallbacks.forEach((cb) => {
            try {
              cb(data);
            } catch (e) {
              logger.error('Error in dashboard callback:', e);
            }
          });
          break;
      }
    } catch (error) {
      logger.error('Error parsing WebSocket message:', error);
    }
  }

  private attemptReconnect() {
    if (!this.wsUrl) return;
    if (this.reconnectAttempts >= this.maxReconnectAttempts) {
      logger.error('Max reconnection attempts reached');
      return;
    }

    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
    }

    const delay = Math.min(
      this.reconnectDelay * Math.pow(2, this.reconnectAttempts),
      this.reconnectDelayMax
    );
    this.reconnectAttempts++;

    debugLog(
      `Attempting to reconnect in ${delay}ms (attempt ${this.reconnectAttempts})`
    );

    this.reconnectTimer = setTimeout(() => {
      this.connect(this.wsUrl).catch((err) => {
        logger.error('Reconnection failed:', err);
        this.attemptReconnect();
      });
    }, delay);
  }

  async connect(wsUrl: string): Promise<void> {
    if (this.isConnected && this.socket?.readyState === WebSocket.OPEN) {
      return;
    }

    if (this.connectionPromise) {
      return this.connectionPromise;
    }

    if (this.isConnecting) {
      return;
    }

    this.isConnecting = true;
    this.wsUrl = wsUrl;

    const wsUrlConverted = wsUrl.replace(/^http/, 'ws');

    this.connectionPromise = new Promise((resolve, reject) => {
      try {
        const ws = new WebSocket(wsUrlConverted);
        this.socket = ws;

        const connectionTimeout = setTimeout(() => {
          if (this.socket === ws && this.isConnecting) {
            this.isConnecting = false;
            ws.close();
            reject(new Error('Connection timeout'));
          }
        }, 10000);

        ws.onopen = () => {
          clearTimeout(connectionTimeout);
          if (this.socket !== ws) return;
          debugLog('Connected to bridge');
          this.isConnecting = false;
          this.isConnected = true;
          this.reconnectAttempts = 0;
          this.channelSubscriptions.reconnect();
          if (this.telemetryCallbacks.size > 0) {
            this.sendTelemetryInspectorSubscription('telemetryInspector', true);
          }
          if (this.sessionCallbacks.size > 0) {
            this.sendTelemetryInspectorSubscription('sessionData', true);
          }
          if (this.racePlanCallbacks.size > 0) {
            // The plan may have changed while this browser was disconnected.
            this.sendRacePlanSubscription(true);
            const pushesBeforeSeed = this.racePlanPushCount;
            void this.getRacePlanState().then((state) => {
              if (
                state &&
                this.socket === ws &&
                this.racePlanPushCount === pushesBeforeSeed
              ) {
                this.publishRacePlanState(state);
              }
            });
          }
          if (this.channelSubscriptions.has('pit-lane.reset')) {
            // A reset can happen while this browser is disconnected. Events
            // cannot be replayed, so seed the current calibration on reconnect.
            void this.getCurrentTrackPitLaneInfo()
              .then((track) =>
                track ? this.getPitLaneData(track.trackId) : null
              )
              .then((calibration) => {
                if (!calibration || this.socket !== ws) return;
                this.channelSubscriptions.deliver(
                  'pit-lane.reset',
                  calibration
                );
              })
              .catch((error) =>
                logger.warn(
                  'Failed to refresh pit lane calibration after connecting',
                  error
                )
              );
          }
          resolve();
          this.connectionOpenedCallbacks.forEach((callback) => {
            try {
              callback();
            } catch (error) {
              logger.error('Error in connection opened callback:', error);
            }
          });
        };

        ws.onmessage = (event) => {
          if (this.socket === ws) this.handleMessage(event);
        };

        ws.onerror = (error) => {
          clearTimeout(connectionTimeout);
          if (this.socket !== ws) return;
          logger.error('WebSocket error:', error);
          if (this.isConnecting) {
            this.isConnecting = false;
            this.connectionPromise = null;
            reject(new Error('WebSocket connection error'));
          }
        };

        ws.onclose = () => {
          clearTimeout(connectionTimeout);
          reject(new Error('WebSocket closed before connecting'));
          if (this.socket !== ws) return;
          debugLog('Disconnected from bridge');
          this.isConnected = false;
          this.socket = null;
          this.connectionPromise = null;

          this.isConnecting = false;
          this.attemptReconnect();
        };
      } catch (error) {
        this.isConnecting = false;
        reject(error);
      }
    });

    return this.connectionPromise;
  }

  subscribe<K extends ChannelName>(
    channel: K,
    callback: (payload: ChannelPayloads[K]) => void,
    requestedRateHz?: number
  ): () => void {
    return this.channelSubscriptions.subscribe(
      channel,
      (payload) => {
        try {
          callback(payload);
        } catch (error) {
          logger.error('Error in channel callback:', error);
        }
      },
      requestedRateHz
    );
  }

  onTelemetry(callback: (data: Telemetry) => void): (() => void) | undefined {
    if (!callback) return undefined;
    const wasEmpty = this.telemetryCallbacks.size === 0;
    this.telemetryCallbacks.add(callback);
    if (wasEmpty)
      this.sendTelemetryInspectorSubscription('telemetryInspector', true);
    return () => {
      this.telemetryCallbacks.delete(callback);
      if (this.telemetryCallbacks.size === 0) {
        this.sendTelemetryInspectorSubscription('telemetryInspector', false);
      }
    };
  }

  onSessionData(callback: (data: Session) => void): (() => void) | undefined {
    if (!callback) return undefined;
    const wasEmpty = this.sessionCallbacks.size === 0;
    this.sessionCallbacks.add(callback);
    if (wasEmpty) this.sendTelemetryInspectorSubscription('sessionData', true);
    return () => {
      this.sessionCallbacks.delete(callback);
      if (this.sessionCallbacks.size === 0) {
        this.sendTelemetryInspectorSubscription('sessionData', false);
      }
    };
  }

  private sendTelemetryInspectorSubscription(
    stream: 'telemetryInspector' | 'sessionData',
    subscribe: boolean
  ): void {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return;
    this.socket.send(
      JSON.stringify({
        type: subscribe
          ? 'telemetryInspectorSubscribe'
          : 'telemetryInspectorUnsubscribe',
        data: { stream },
      })
    );
  }

  onRunningState(
    callback: (running: boolean) => void
  ): (() => void) | undefined {
    if (!callback) return undefined;
    this.runningCallbacks.add(callback);
    if (this.currentIsRunning !== undefined) callback(this.currentIsRunning);
    return () => this.runningCallbacks.delete(callback);
  }

  /** Read-only race plan state for browser views; null when unavailable. */
  getRacePlanState(): Promise<RacePlanState | null> {
    return this.request<RacePlanState | null>('racePlan:getState', null);
  }

  onRacePlanState(callback: (state: RacePlanState) => void): () => void {
    this.racePlanCallbacks.add(callback);
    if (this.racePlanCallbacks.size === 1) this.sendRacePlanSubscription(true);
    return () => {
      if (!this.racePlanCallbacks.delete(callback)) return;
      if (this.racePlanCallbacks.size === 0) {
        this.sendRacePlanSubscription(false);
      }
    };
  }

  private sendRacePlanSubscription(subscribe: boolean): void {
    if (this.socket?.readyState !== WebSocket.OPEN) return;
    this.socket.send(
      JSON.stringify({
        type: subscribe ? 'racePlan:subscribe' : 'racePlan:unsubscribe',
      })
    );
  }

  private publishRacePlanState(state: RacePlanState): void {
    this.racePlanCallbacks.forEach((callback) => {
      try {
        callback(state);
      } catch (e) {
        logger.error('Error in race plan callback:', e);
      }
    });
  }

  stop(): void {
    this.wsUrl = '';
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.socket) {
      const socket = this.socket;
      this.socket = null;
      this.connectionPromise = null;
      this.isConnected = false;
      this.isConnecting = false;
      socket.close();
    }
    this.telemetryCallbacks.clear();
    this.sessionCallbacks.clear();
    this.runningCallbacks.clear();
    this.channelSubscriptions.clear();
    this.dashboardUpdateCallbacks.clear();
    this.demoModeCallbacks.clear();
    this.simulatorCallbacks.clear();
    this.racePlanCallbacks.clear();
    this.languageCallbacks.clear();
    this.connectionOpenedCallbacks.clear();
  }

  private publishRunningState(running: boolean): void {
    this.currentIsRunning = running;
    this.runningCallbacks.forEach((cb) => {
      try {
        cb(running);
      } catch (e) {
        logger.error('Error in running state callback:', e);
      }
    });
  }

  private publishSimulator(simulator: ActiveSimulator | null): void {
    this.currentSimulator = simulator;
    this.simulatorCallbacks.forEach((cb) => {
      try {
        cb(simulator);
      } catch (e) {
        logger.error('Error in simulator changed callback:', e);
      }
    });
  }

  /**
   * One request/response round trip over the socket.
   *
   * Resolves with `fallback` when the socket is down or the server does not
   * answer, because every caller here is filling in an optional part of the UI
   * and a hung promise would leave it blank for good.
   */
  private request<T>(type: string, fallback: T, data?: unknown): Promise<T> {
    return new Promise<T>((resolve) => {
      const socket = this.socket;
      if (!socket || socket.readyState !== WebSocket.OPEN) {
        resolve(fallback);
        return;
      }
      const requestId = Math.random().toString(36).substring(7);
      const handler = (event: MessageEvent) => {
        try {
          const message = JSON.parse(event.data);
          if (message.type === type && message.requestId === requestId) {
            socket.removeEventListener('message', handler);
            clearTimeout(timeout);
            resolve((message.data ?? fallback) as T);
          }
        } catch (e) {
          logger.error(`Error in ${type} callback:`, e);
        }
      };
      const timeout = setTimeout(() => {
        socket.removeEventListener('message', handler);
        resolve(fallback);
      }, 5000);
      socket.addEventListener('message', handler);
      socket.send(JSON.stringify({ type, requestId, data }));
    });
  }

  async getActiveSimulator(): Promise<ActiveSimulator | null> {
    return this.request<ActiveSimulator | null>(
      'getActiveSimulator',
      this.currentSimulator
    );
  }

  async getAvailableSimulators(): Promise<ActiveSimulator[]> {
    return this.request<ActiveSimulator[]>('getAvailableSimulators', []);
  }

  onSimulatorChanged(
    callback: (value: ActiveSimulator | null) => void
  ): (() => void) | undefined {
    this.simulatorCallbacks.add(callback);
    // Replayed only once something has actually been reported: a null replay
    // would mark the hook's seeding request as superseded by an answer that
    // says nothing.
    if (this.currentSimulator !== null) {
      try {
        callback(this.currentSimulator);
      } catch (e) {
        logger.error('Error in simulator changed callback:', e);
      }
    }
    return () => this.simulatorCallbacks.delete(callback);
  }

  async getSimWidgetSupport(): Promise<SimWidgetSupportConfig> {
    return this.request<SimWidgetSupportConfig>(
      'getSimWidgetSupport',
      DEFAULT_SIM_WIDGET_SUPPORT
    );
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  onEditModeToggled(_: (value: boolean) => void): (() => void) | undefined {
    // Edit mode is not supported in browser clients
    return undefined;
  }

  dashboardUpdated(
    callback: DashboardUpdateListener
  ): (() => void) | undefined {
    this.dashboardUpdateCallbacks.add(callback);
    if (this.lastDashboard) {
      try {
        // Handle both old and new formats for backward compatibility
        if (
          typeof this.lastDashboard === 'object' &&
          'dashboard' in this.lastDashboard &&
          'profileId' in this.lastDashboard
        ) {
          callback(this.lastDashboard.dashboard, this.lastDashboard.profileId);
        } else {
          callback(this.lastDashboard);
        }
      } catch (e) {
        logger.error('Error in dashboard callback:', e);
      }
    } else if (this.socket && this.socket.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify({ type: 'getDashboard' }));
    }
    return () => this.dashboardUpdateCallbacks.delete(callback);
  }

  reloadDashboard(): void {
    if (this.socket && this.socket.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify({ type: 'reloadDashboard' }));
    }
  }

  saveDashboard(dashboard: any, options?: any): void {
    if (this.socket && this.socket.readyState === WebSocket.OPEN) {
      this.socket.send(
        JSON.stringify({ type: 'saveDashboard', data: { dashboard, options } })
      );
    }
  }

  exportDashboardToFile(): Promise<boolean> {
    // Not supported by component browser
    return Promise.resolve(false);
  }

  importDashboardFromFile(): Promise<null> {
    // Not supported by component browser
    return Promise.resolve(null);
  }

  setAutoStart(): Promise<void> {
    // Not supported by component browser
    return new Promise<void>((resolve) => resolve());
  }

  openLogFolder(): Promise<void> {
    // Not supported by component browser
    return Promise.resolve();
  }

  exportLogFile(): Promise<boolean> {
    // Not supported by component browser
    return Promise.resolve(false);
  }

  async resetDashboard(resetEverything: boolean): Promise<any> {
    return new Promise((resolve) => {
      if (this.socket && this.socket.readyState === WebSocket.OPEN) {
        const requestId = Math.random().toString(36).substring(7);
        const handler = (event: MessageEvent) => {
          try {
            const message = JSON.parse(event.data);
            if (
              message.type === 'resetDashboard' &&
              message.requestId === requestId
            ) {
              this.socket?.removeEventListener('message', handler);
              clearTimeout(timeout);
              resolve(message.data);
            }
          } catch (e) {
            logger.error('Error in resetDashboard callback:', e);
          }
        };
        const timeout = setTimeout(() => {
          this.socket?.removeEventListener('message', handler);
          resolve(null);
        }, 5000);
        this.socket.addEventListener('message', handler);
        this.socket.send(
          JSON.stringify({
            type: 'resetDashboard',
            requestId,
            data: { resetEverything },
          })
        );
      } else {
        resolve(null);
      }
    });
  }

  async toggleLockOverlays(): Promise<boolean> {
    return new Promise((resolve) => {
      if (this.socket && this.socket.readyState === WebSocket.OPEN) {
        const requestId = Math.random().toString(36).substring(7);
        const handler = (event: MessageEvent) => {
          try {
            const message = JSON.parse(event.data);
            if (
              message.type === 'toggleLockOverlays' &&
              message.requestId === requestId
            ) {
              this.socket?.removeEventListener('message', handler);
              clearTimeout(timeout);
              resolve(message.data);
            }
          } catch (e) {
            logger.error('Error in toggleLockOverlays callback:', e);
          }
        };
        const timeout = setTimeout(() => {
          this.socket?.removeEventListener('message', handler);
          resolve(false);
        }, 5000);
        this.socket.addEventListener('message', handler);
        this.socket.send(
          JSON.stringify({ type: 'toggleLockOverlays', requestId })
        );
      } else {
        resolve(false);
      }
    });
  }

  async getAppVersion(): Promise<string> {
    return new Promise((resolve) => {
      if (this.socket && this.socket.readyState === WebSocket.OPEN) {
        const requestId = Math.random().toString(36).substring(7);
        const handler = (event: MessageEvent) => {
          try {
            const message = JSON.parse(event.data);
            if (
              message.type === 'getAppVersion' &&
              message.requestId === requestId
            ) {
              this.socket?.removeEventListener('message', handler);
              clearTimeout(timeout);
              resolve(message.data);
            }
          } catch (e) {
            logger.error('Error in getAppVersion callback:', e);
          }
        };
        const timeout = setTimeout(() => {
          this.socket?.removeEventListener('message', handler);
          resolve('unknown');
        }, 5000);
        this.socket.addEventListener('message', handler);
        this.socket.send(JSON.stringify({ type: 'getAppVersion', requestId }));
      } else {
        resolve('unknown');
      }
    });
  }

  async getGarageCoverImageAsDataUrl(
    imagePath: string
  ): Promise<string | null> {
    return new Promise((resolve) => {
      if (this.socket && this.socket.readyState === WebSocket.OPEN) {
        const requestId = Math.random().toString(36).substring(7);
        const handler = (event: MessageEvent) => {
          try {
            const message = JSON.parse(event.data);
            if (
              message.type === 'getGarageCoverImageAsDataUrl' &&
              message.requestId === requestId
            ) {
              this.socket?.removeEventListener('message', handler);
              clearTimeout(timeout);
              resolve(validateImageDataUrl(message.data));
            }
          } catch (e) {
            logger.error('Error in getGarageCoverImageAsDataUrl callback:', e);
          }
        };
        const timeout = setTimeout(() => {
          this.socket?.removeEventListener('message', handler);
          resolve(null);
        }, 5000);
        this.socket.addEventListener('message', handler);
        this.socket.send(
          JSON.stringify({
            type: 'getGarageCoverImageAsDataUrl',
            requestId,
            data: { imagePath },
          })
        );
      } else {
        resolve(null);
      }
    });
  }

  toggleDemoMode(value: boolean): void {
    if (this.socket && this.socket.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify({ type: 'toggleDemoMode', data: value }));
    }
  }

  private publishWidgetToggle(widgetId: string, hide: boolean) {
    if (hide) this.hiddenWidgets.add(widgetId);
    else this.hiddenWidgets.delete(widgetId);
    this.widgetToggleCallbacks.forEach((cb) => {
      try {
        cb(widgetId, hide);
      } catch (e) {
        logger.error('Error in widget toggle callback:', e);
      }
    });
  }

  private publishLanguage(language: unknown) {
    if (typeof language !== 'string' || language === this.currentLanguage)
      return;
    this.currentLanguage = language;
    this.languageCallbacks.forEach((cb) => {
      try {
        cb(language);
      } catch (e) {
        logger.error('Error in language callback:', e);
      }
    });
  }

  /** The app's overlay language: now, once the server has sent it, and later. */
  onLanguage(callback: (language: string) => void): () => void {
    this.languageCallbacks.add(callback);
    if (this.currentLanguage) callback(this.currentLanguage);
    return () => {
      this.languageCallbacks.delete(callback);
    };
  }

  /** Per-widget hotkey hide/show, mirroring the overlay windows. */
  onWidgetToggle(callback: (widgetId: string, hide: boolean) => void) {
    this.widgetToggleCallbacks.add(callback);
    this.hiddenWidgets.forEach((id) => callback(id, true));
    return () => {
      this.widgetToggleCallbacks.delete(callback);
    };
  }

  onDemoModeChanged(
    callback: (value: boolean) => void
  ): (() => void) | undefined {
    this.demoModeCallbacks.add(callback);
    if (this.currentIsDemoMode !== undefined) {
      try {
        callback(this.currentIsDemoMode);
      } catch (e) {
        logger.error('Error in demo mode callback:', e);
      }
    }
    return () => this.demoModeCallbacks.delete(callback);
  }

  // Profile management methods
  async listProfiles(): Promise<any[]> {
    return new Promise((resolve) => {
      if (this.socket && this.socket.readyState === WebSocket.OPEN) {
        const requestId = Math.random().toString(36).substring(7);
        const handler = (event: MessageEvent) => {
          try {
            const message = JSON.parse(event.data);
            if (
              message.type === 'listProfiles' &&
              message.requestId === requestId
            ) {
              this.socket?.removeEventListener('message', handler);
              clearTimeout(timeout);
              resolve(message.data || []);
            }
          } catch (e) {
            logger.error('Error in listProfiles callback:', e);
          }
        };
        const timeout = setTimeout(() => {
          this.socket?.removeEventListener('message', handler);
          resolve([{ id: 'default', name: 'Default' }]);
        }, 5000);
        this.socket.addEventListener('message', handler);
        this.socket.send(JSON.stringify({ type: 'listProfiles', requestId }));
      } else {
        resolve([{ id: 'default', name: 'Default' }]);
      }
    });
  }

  async createProfile(): Promise<any> {
    return { id: 'new', name: 'New Profile' };
  }

  async cloneProfile(): Promise<any> {
    return { id: 'new-clone', name: 'New Profile - cloned' };
  }

  async deleteProfile(): Promise<void> {
    return;
  }

  async renameProfile(): Promise<void> {
    return;
  }

  async switchProfile(): Promise<void> {
    return;
  }

  async getCurrentProfile(): Promise<any> {
    return new Promise((resolve) => {
      if (this.socket && this.socket.readyState === WebSocket.OPEN) {
        const requestId = Math.random().toString(36).substring(7);
        const handler = (event: MessageEvent) => {
          try {
            const message = JSON.parse(event.data);
            if (
              message.type === 'getCurrentProfile' &&
              message.requestId === requestId
            ) {
              this.socket?.removeEventListener('message', handler);
              clearTimeout(timeout);
              resolve(message.data);
            }
          } catch (e) {
            logger.error('Error in getCurrentProfile callback:', e);
          }
        };
        const timeout = setTimeout(() => {
          this.socket?.removeEventListener('message', handler);
          resolve({ id: 'default', name: 'Default' });
        }, 5000);
        this.socket.addEventListener('message', handler);
        this.socket.send(
          JSON.stringify({ type: 'getCurrentProfile', requestId })
        );
      } else {
        resolve({ id: 'default', name: 'Default' });
      }
    });
  }

  async updateProfileTheme(
    profileId: string,
    themeSettings: any
  ): Promise<void> {
    return new Promise((resolve) => {
      if (this.socket && this.socket.readyState === WebSocket.OPEN) {
        const requestId = Math.random().toString(36).substring(7);
        const handler = (event: MessageEvent) => {
          try {
            const message = JSON.parse(event.data);
            if (
              message.type === 'updateProfileTheme' &&
              message.requestId === requestId
            ) {
              this.socket?.removeEventListener('message', handler);
              clearTimeout(timeout);
              resolve();
            }
          } catch (e) {
            logger.error('Error in updateProfileTheme callback:', e);
          }
        };
        const timeout = setTimeout(() => {
          this.socket?.removeEventListener('message', handler);
          resolve();
        }, 5000);
        this.socket.addEventListener('message', handler);
        this.socket.send(
          JSON.stringify({
            type: 'updateProfileTheme',
            requestId,
            data: { profileId, themeSettings },
          })
        );
      } else {
        resolve();
      }
    });
  }

  async getDashboardForProfile(profileId: string): Promise<any> {
    return new Promise((resolve) => {
      if (this.socket && this.socket.readyState === WebSocket.OPEN) {
        const requestId = Math.random().toString(36).substring(7);
        const handler = (event: MessageEvent) => {
          try {
            const message = JSON.parse(event.data);
            if (
              message.type === 'getDashboardForProfile' &&
              message.requestId === requestId
            ) {
              this.socket?.removeEventListener('message', handler);
              clearTimeout(timeout);
              resolve(message.data);
            }
          } catch (e) {
            logger.error('Error in getDashboardForProfile callback:', e);
          }
        };
        const timeout = setTimeout(() => {
          this.socket?.removeEventListener('message', handler);
          resolve(null);
        }, 5000);
        this.socket.addEventListener('message', handler);
        this.socket.send(
          JSON.stringify({
            type: 'getDashboardForProfile',
            requestId,
            data: { profileId },
          })
        );
      } else {
        resolve(null);
      }
    });
  }

  // Additional DashboardBridge methods
  getCurrentDashboard(): any | null {
    return this.lastDashboard;
  }

  async saveGarageCoverImage(buffer: Uint8Array): Promise<string> {
    return new Promise((resolve) => {
      if (this.socket && this.socket.readyState === WebSocket.OPEN) {
        const requestId = Math.random().toString(36).substring(7);
        const handler = (event: MessageEvent) => {
          try {
            const message = JSON.parse(event.data);
            if (
              message.type === 'saveGarageCoverImage' &&
              message.requestId === requestId
            ) {
              this.socket?.removeEventListener('message', handler);
              clearTimeout(timeout);
              resolve(message.data);
            }
          } catch (e) {
            logger.error('Error in saveGarageCoverImage callback:', e);
          }
        };
        const timeout = setTimeout(() => {
          this.socket?.removeEventListener('message', handler);
          resolve('');
        }, 5000);
        this.socket.addEventListener('message', handler);
        this.socket.send(
          JSON.stringify({
            type: 'saveGarageCoverImage',
            requestId,
            data: { buffer: Array.from(buffer) },
          })
        );
      } else {
        resolve('');
      }
    });
  }

  async getAnalyticsOptOut(): Promise<boolean> {
    return new Promise((resolve) => {
      if (this.socket && this.socket.readyState === WebSocket.OPEN) {
        const requestId = Math.random().toString(36).substring(7);
        const handler = (event: MessageEvent) => {
          try {
            const message = JSON.parse(event.data);
            if (
              message.type === 'getAnalyticsOptOut' &&
              message.requestId === requestId
            ) {
              this.socket?.removeEventListener('message', handler);
              clearTimeout(timeout);
              resolve(message.data);
            }
          } catch (e) {
            logger.error('Error in getAnalyticsOptOut callback:', e);
          }
        };
        const timeout = setTimeout(() => {
          this.socket?.removeEventListener('message', handler);
          resolve(false);
        }, 5000);
        this.socket.addEventListener('message', handler);
        this.socket.send(
          JSON.stringify({ type: 'getAnalyticsOptOut', requestId })
        );
      } else {
        resolve(false);
      }
    });
  }

  async setAnalyticsOptOut(optOut: boolean): Promise<void> {
    return new Promise((resolve) => {
      if (this.socket && this.socket.readyState === WebSocket.OPEN) {
        const requestId = Math.random().toString(36).substring(7);
        const handler = (event: MessageEvent) => {
          try {
            const message = JSON.parse(event.data);
            if (
              message.type === 'setAnalyticsOptOut' &&
              message.requestId === requestId
            ) {
              this.socket?.removeEventListener('message', handler);
              clearTimeout(timeout);
              resolve();
            }
          } catch (e) {
            logger.error('Error in setAnalyticsOptOut callback:', e);
          }
        };
        const timeout = setTimeout(() => {
          this.socket?.removeEventListener('message', handler);
          resolve();
        }, 5000);
        this.socket.addEventListener('message', handler);
        this.socket.send(
          JSON.stringify({
            type: 'setAnalyticsOptOut',
            requestId,
            data: { optOut },
          })
        );
      } else {
        resolve();
      }
    });
  }

  async savePlayerIconImage(buffer: Uint8Array): Promise<string> {
    return new Promise((resolve) => {
      if (this.socket && this.socket.readyState === WebSocket.OPEN) {
        const requestId = Math.random().toString(36).substring(7);
        const handler = (event: MessageEvent) => {
          try {
            const message = JSON.parse(event.data);
            if (
              message.type === 'savePlayerIconImage' &&
              message.requestId === requestId
            ) {
              this.socket?.removeEventListener('message', handler);
              clearTimeout(timeout);
              resolve(message.data);
            }
          } catch (e) {
            logger.error('Error in savePlayerIconImage callback:', e);
          }
        };
        const timeout = setTimeout(() => {
          this.socket?.removeEventListener('message', handler);
          resolve('');
        }, 5000);
        this.socket.addEventListener('message', handler);
        this.socket.send(
          JSON.stringify({
            type: 'savePlayerIconImage',
            requestId,
            data: { buffer: Array.from(buffer) },
          })
        );
      } else {
        resolve('');
      }
    });
  }

  getWheelImageAsDataUrl = (filename: string): Promise<string | null> =>
    this.request<string | null>('getWheelImageAsDataUrl', null, {
      filename,
      profileId: this.profileId,
    });

  onConnectionOpened = (callback: () => void): (() => void) => {
    this.connectionOpenedCallbacks.add(callback);
    return () => {
      this.connectionOpenedCallbacks.delete(callback);
    };
  };

  async getPlayerIconImageAsDataUrl(imagePath: string): Promise<string | null> {
    return new Promise((resolve) => {
      if (this.socket && this.socket.readyState === WebSocket.OPEN) {
        const requestId = Math.random().toString(36).substring(7);
        const handler = (event: MessageEvent) => {
          try {
            const message = JSON.parse(event.data);
            if (
              message.type === 'getPlayerIconImageAsDataUrl' &&
              message.requestId === requestId
            ) {
              this.socket?.removeEventListener('message', handler);
              clearTimeout(timeout);
              resolve(validateImageDataUrl(message.data));
            }
          } catch (e) {
            logger.error('Error in getPlayerIconImageAsDataUrl callback:', e);
          }
        };
        const timeout = setTimeout(() => {
          this.socket?.removeEventListener('message', handler);
          resolve(null);
        }, 5000);
        this.socket.addEventListener('message', handler);
        this.socket.send(
          JSON.stringify({
            type: 'getPlayerIconImageAsDataUrl',
            requestId,
            data: { imagePath },
          })
        );
      } else {
        resolve(null);
      }
    });
  }

  // Broadcast commands drive the local iRacing client, which a remote browser
  // component has no access to. Present but inert to satisfy IrSdkBridge.
  /* eslint-disable @typescript-eslint/no-unused-vars */
  changeCameraNumber(
    _carNumber: string,
    _group: number,
    _camera: number
  ): void {
    // Not supported in browser component mode
  }

  changeReplayPosition(_position: number, _frame: number): void {
    // Not supported in browser component mode
  }

  changeReplaySpeed(_speed: number, _slowMotion: boolean): void {
    // Not supported in browser component mode
  }

  triggerReplaySessionSearch(
    _sessionNum: number,
    _sessionTimeMs: number
  ): void {
    // Not supported in browser component mode
  }
  /* eslint-enable @typescript-eslint/no-unused-vars */
}
