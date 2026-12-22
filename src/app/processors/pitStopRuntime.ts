import type {
  PitStopRecord,
  TyreHistorySnapshot,
  CompoundConfig,
  DashboardLayout,
  PitStopSessionKey,
  Session,
  Telemetry,
} from '@irdashies/types';
import { needsTyreHistory } from '@irdashies/types';
import type { ChannelBus } from '../bridge/channelBus';
import type { SessionLifecycle } from '../sessionLifecycle';
import { PitStopProcessor } from './PitStopProcessor';
import logger from '../logger';
import type { PerformanceSections } from '../perfMetrics';

export interface PitStopPersistence {
  load(key: PitStopSessionKey): Promise<PitStopRecord[] | null>;
  save(key: PitStopSessionKey, stops: readonly PitStopRecord[]): void;
}

const CHANNEL = 'pit-stops.snapshot';

export function shouldRecordPitStops(layout?: DashboardLayout): boolean {
  return (
    layout?.widgets.some((widget) => {
      if (!widget.enabled) return false;
      const type = widget.type ?? widget.id;
      if (type === 'gantry') return true;
      if (type !== 'standings' && type !== 'relative') return false;
      const order = widget.config?.displayOrder;
      return needsTyreHistory(
        widget.config?.compound as CompoundConfig | undefined,
        Array.isArray(order) ? order : undefined
      );
    }) ?? false
  );
}

/**
 * An enabled Gantry or tyre history keeps recording while hidden. Finished stops are saved per
 * session so a restart mid-race keeps them.
 */
export class PitStopRuntime {
  private readonly processor = new PitStopProcessor();
  private dashboardEnabled = true;
  private enabled = true;
  private replayPaused = false;
  private lastPublishedVersion = -1;
  private lastSavedVersion = -1;
  private subscribers = 0;
  private tyreSubscribers = 0;
  private lastTyres?: TyreHistorySnapshot;
  /** The session a restore was last started for. */
  private restoreKey = '';
  private restorePending = false;
  private readonly disconnects: (() => void)[];

  constructor(
    private readonly bus: ChannelBus,
    lifecycle: SessionLifecycle,
    private readonly metrics: PerformanceSections,
    private readonly persistence: PitStopPersistence
  ) {
    this.tyreSubscribers = bus.subscriberCount('tyre-history.snapshot');
    this.subscribers = bus.subscriberCount(CHANNEL);
    this.disconnects = [
      lifecycle.onDisconnect(() => {
        this.processor.onLifecycle({ type: 'disconnect' });
        this.publish(false);
      }),
      bus.onSubscriberCountChanged((channel, count) => {
        if (channel === 'tyre-history.snapshot') {
          this.tyreSubscribers = count;
          this.updateDemand();
          if (!count) this.lastTyres = undefined;
          else this.publishTyres();
          return;
        }
        if (channel !== CHANNEL) return;
        const gained = count > 0 && this.subscribers === 0;
        this.subscribers = count;
        this.updateDemand();
        if (gained) this.publish(true);
      }),
    ];
  }

  onSession(session: Session): void {
    const previous = this.processor.snapshot().subSessionId;
    this.processor.init(session);
    if (this.processor.snapshot().subSessionId !== previous) {
      // A restore still loading belongs to the previous event.
      this.restoreKey = '';
      this.restorePending = false;
    }
    this.publish(false);
  }

  onFrame(frame: Telemetry): void {
    if (!this.enabled || this.replayPaused) return;
    this.metrics.markStart('pitStopProcessing');
    this.processor.onFrame(frame);
    this.metrics.markEnd('pitStopProcessing');
    this.restoreIfNewSession();
    this.publish(false);
  }

  updateEnabled(enabled: boolean): void {
    this.dashboardEnabled = enabled;
    this.updateDemand();
  }

  // Browser sources can display a widget disabled on the desktop.
  private updateDemand(): void {
    const enabled =
      this.dashboardEnabled || this.tyreSubscribers > 0 || this.subscribers > 0;
    if (enabled === this.enabled) return;
    this.enabled = enabled;
    // Re-baseline: cars moved on while recording was off.
    this.processor.onLifecycle({ type: 'enter', replay: false });
  }

  /** Pauses while an iRacing replay file is loaded; scrubbing is not racing. */
  updateReplayPaused(paused: boolean): void {
    if (paused === this.replayPaused) return;
    this.replayPaused = paused;
    if (!paused) this.processor.onLifecycle({ type: 'enter', replay: false });
  }

  dispose(): void {
    this.disconnects.forEach((disconnect) => disconnect());
    this.disconnects.length = 0;
  }

  private currentKey(): PitStopSessionKey | null {
    const { subSessionId, sessionNum } = this.processor.snapshot();
    return subSessionId !== null && sessionNum !== null
      ? { subSessionId, sessionNum }
      : null;
  }

  private currentKeyId(): string | null {
    const key = this.currentKey();
    return key ? `${key.subSessionId}:${key.sessionNum}` : null;
  }

  private restoreIfNewSession(): void {
    const key = this.currentKey();
    const id = this.currentKeyId();
    if (!key || !id || id === this.restoreKey) return;
    this.restoreKey = id;
    this.restorePending = true;
    this.persistence
      .load(key)
      .then((stops) => {
        if (id !== this.restoreKey || id !== this.currentKeyId() || !stops)
          return;
        if (this.processor.restore(stops)) {
          logger.info(
            `[PitStops] restored ${stops.length} stops for session ${id}`
          );
          this.publish(true);
        }
      })
      .catch((err) =>
        logger.warn('[PitStops] Failed to read stored pit stops:', err)
      )
      .finally(() => {
        if (id !== this.restoreKey) return;
        this.restorePending = false;
        this.save();
      });
  }

  private publishTyres(): void {
    const history = this.processor.tyreHistory();
    if (!this.tyreSubscribers || this.lastTyres === history) return;
    this.lastTyres = history;
    this.bus.publish('tyre-history.snapshot', history);
  }

  private publish(force: boolean): void {
    const snapshot = this.processor.snapshot();
    if (!force && snapshot.version === this.lastPublishedVersion) return;
    this.lastPublishedVersion = snapshot.version;
    this.metrics.markStart('pitStopPublication');
    this.bus.publish(CHANNEL, snapshot);
    this.publishTyres();
    this.metrics.markEnd('pitStopPublication');
    this.save();
  }

  /** Writes on any change; the store debounces and drops stops in progress. */
  private save(): void {
    if (this.restorePending) return;
    const key = this.currentKey();
    if (!key) return;
    const { stops, version } = this.processor.snapshot();
    if (version === this.lastSavedVersion) return;
    this.lastSavedVersion = version;
    if (stops.some((stop) => stop.exitTime !== null))
      this.persistence.save(key, stops);
  }
}
