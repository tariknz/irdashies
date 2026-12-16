import type { LapHistorySnapshot, Session, Telemetry } from '@irdashies/types';
import {
  HistoryEvent,
  copySnapshot,
  isArchivableSubSessionId,
  isTemporaryEvent,
  MAX_HISTORY_SESSIONS,
} from '../eventHistory';
import type { ChannelBus } from '../bridge/channelBus';
import type { SessionLifecycle } from '../sessionLifecycle';
import { LapHistoryProcessor } from './LapHistoryProcessor';
import logger from '../logger';
import type { PerformanceSections } from '../perfMetrics';

/** Writes stored crossings into a snapshot. Returns false when they do not fit. */
export type LapHistoryRestore = (target: LapHistorySnapshot) => boolean;

export interface StoredLapHistory {
  /** Session numbers the event has stored crossings for. */
  sessionNums: readonly number[];
  /** Restores the stored crossings for the target's own session. */
  apply: LapHistoryRestore;
}

export interface LapHistoryPersistence {
  /** Saves the session being recorded, under its session number. */
  save(sessionId: string, snapshot: LapHistorySnapshot): void;
  /** Copies a finished session now, before its buffers are reused. */
  seal(sessionId: string, snapshot: LapHistorySnapshot): void;
  /** Reads stored crossings. The runtime decides when to apply them. */
  load(sessionId: string): Promise<StoredLapHistory | null>;
}

const CHANNEL = 'lap-history.snapshot';

const hasCrossings = (snapshot: LapHistorySnapshot): boolean =>
  snapshot.count.some((count) => count > 0);

export class LapHistoryRuntime {
  private readonly processor: LapHistoryProcessor;
  private enabled = true;
  private replayPaused = false;
  // Replay context switches before onSession. The outgoing buffers still
  // belong to the previous mode until we have had a chance to seal them.
  private sessionWasReplay = false;
  private tapeReplay = false;
  private readonly event = new HistoryEvent();
  private readonly temporarySessions = new Map<number, LapHistorySnapshot>();
  private lastPublishedVersion = -1;
  private subscribers = 0;
  /** Bumped per session change so a late disk read cannot land on a new race. */
  private restoreToken = 0;
  private restorePending = false;
  private pendingRestore: StoredLapHistory | null = null;
  private readonly sessionIdChangeListeners = new Set<(id: string) => void>();
  private readonly disconnects: (() => void)[];

  constructor(
    private readonly bus: ChannelBus,
    lifecycle: SessionLifecycle,
    private readonly metrics: PerformanceSections,
    private readonly persistence: LapHistoryPersistence
  ) {
    // Subscriber count does not gate this processor: an enabled Gantry keeps
    // recording laps when its window is closed. The dashboard enabled state is
    // handled separately so users who never enable Gantry pay no frame cost.
    // Delivery stays demand-gated - the bus only sends to subscribed windows.
    this.processor = new LapHistoryProcessor();
    this.disconnects = [
      lifecycle.onEnter((event) => {
        this.resetEvent();
        this.tapeReplay = event.replay;
        this.processor.onLifecycle({ type: 'enter', replay: event.replay });
      }),
      lifecycle.onSessionNumChange((change) => {
        const action = this.tapeReplay
          ? 'advance'
          : this.event.onPhaseChange(change);
        if (action === 'seek') return;
        if (action === 'resume') {
          this.processor.resumeAfterSeek();
          return;
        }
        if (action === 'restart') this.restartTemporaryEvent();
        else {
          this.sealCurrentSession();
          this.processor.onLifecycle({ type: 'sessionNumChange' });
        }
      }),
      lifecycle.onDisconnect(() => this.onDisconnect()),
      bus.onSubscriberCountChanged((channel, count) => {
        if (channel !== CHANNEL) return;
        const gained = count > 0 && this.subscribers === 0;
        this.subscribers = count;
        if (gained) this.resend();
      }),
    ];
  }

  onSession(session: Session): void {
    const previous = this.event.id;
    const sessionId = this.event.resolve(session);
    if (sessionId === previous && this.sessionWasReplay === this.replayPaused)
      return;
    // A new event can start at the same SessionNum without a disconnect.
    if (isArchivableSubSessionId(previous)) this.sealCurrentSession(previous);
    this.sessionWasReplay = this.replayPaused;
    this.temporarySessions.clear();
    this.processor.onLifecycle({ type: 'enter', replay: this.tapeReplay });
    this.processor.init(session);
    logger.info(
      `[LapHistory] session changed: ${previous || '(none)'} -> ${sessionId || '(none)'}`
    );
    this.load(sessionId);
    this.sessionIdChangeListeners.forEach((cb) => cb(sessionId));
  }

  private restartTemporaryEvent(): void {
    this.temporarySessions.clear();
    this.processor.onLifecycle({ type: 'sessionNumChange' });
    this.sessionIdChangeListeners.forEach((cb) => cb(this.event.id));
  }

  onFrame(frame: Telemetry): void {
    if (this.event.seeking) {
      if (!this.event.confirmRestart(frame)) return;
      this.restartTemporaryEvent();
    }
    if (!this.enabled || (this.replayPaused && !this.tapeReplay)) return;
    this.metrics.markStart('lapHistoryProcessing');
    this.processor.onFrame(frame);
    this.metrics.markEnd('lapHistoryProcessing');
    this.applyPendingRestore();
    this.publish(false);
  }

  updateEnabled(enabled: boolean): void {
    if (enabled === this.enabled) return;
    this.enabled = enabled;
    // Re-baseline without overriding the source's lifecycle replay state.
    this.processor.rebaseline();
  }

  /**
   * Pauses recording while an iRacing replay file is loaded, so scrubbing it
   * never writes laps into the archive. Spectating live is not paused.
   */
  updateReplayPaused(paused: boolean): void {
    if (paused === this.replayPaused) return;
    this.replayPaused = paused;
    if (!paused) {
      this.processor.rebaseline();
    }
  }

  getCurrentSessionId(): string {
    return this.event.id;
  }

  getTemporaryHistory(sessionNum: number): LapHistorySnapshot | null {
    if (
      !isTemporaryEvent(this.event.id) ||
      this.replayPaused ||
      this.tapeReplay
    )
      return null;
    const live = this.processor.snapshot();
    if (live.sessionNum === sessionNum && hasCrossings(live))
      return copySnapshot(live);
    return this.temporarySessions.get(sessionNum) ?? null;
  }

  snapshot(): LapHistorySnapshot {
    return this.processor.snapshot();
  }

  onSessionIdChanged(cb: (sessionId: string) => void): () => void {
    this.sessionIdChangeListeners.add(cb);
    return () => this.sessionIdChangeListeners.delete(cb);
  }

  dispose(): void {
    this.disconnects.forEach((disconnect) => disconnect());
    this.disconnects.length = 0;
  }

  private load(sessionId: string): void {
    this.restoreToken += 1;
    const token = this.restoreToken;
    this.pendingRestore = null;
    if (
      !isArchivableSubSessionId(sessionId) ||
      this.tapeReplay ||
      this.replayPaused
    ) {
      this.restorePending = false;
      return;
    }
    this.restorePending = true;
    this.persistence
      .load(sessionId)
      .then((stored) => {
        if (token !== this.restoreToken) return;
        this.pendingRestore = stored;
      })
      .catch((err) =>
        logger.warn('[LapHistory] Failed to read stored lap history:', err)
      )
      .finally(() => {
        if (token === this.restoreToken) this.restorePending = false;
      });
  }

  /**
   * Runs after a frame, never before one. The processor rebaselines on its
   * first frame of a session, which would wipe anything restored earlier.
   */
  private applyPendingRestore(): void {
    const stored = this.pendingRestore;
    if (!stored) return;
    this.pendingRestore = null;

    const snapshot = this.processor.snapshot();
    // Laps recorded while the read was in flight win over the file.
    if (hasCrossings(snapshot)) return;
    if (
      snapshot.sessionNum === null ||
      !stored.sessionNums.includes(snapshot.sessionNum)
    ) {
      return;
    }

    const liveSessionNum = snapshot.sessionNum;
    if (!stored.apply(snapshot)) return;
    snapshot.sessionNum = liveSessionNum;
    logger.info(
      `[LapHistory] restored recorded laps for session ${this.event.id}`
    );
    this.publish(true);
  }

  private publish(force: boolean): void {
    const snapshot = this.processor.snapshot();
    if (!force && snapshot.version === this.lastPublishedVersion) return;
    this.lastPublishedVersion = snapshot.version;

    this.metrics.markStart('lapHistoryPublication');
    this.bus.publish(CHANNEL, snapshot);
    // An empty snapshot would erase a race the app is about to reload, so a
    // reset never reaches disk and a pending read is left to finish first.
    if (
      isArchivableSubSessionId(this.event.id) &&
      !this.tapeReplay &&
      !this.restorePending &&
      hasCrossings(snapshot)
    ) {
      this.persistence.save(this.event.id, snapshot);
    }
    this.metrics.markEnd('lapHistoryPublication');
  }

  /**
   * Pushes the recorded race to a window that has just subscribed.
   *
   * The bus drops its cached snapshot once the last subscriber leaves, and this
   * channel only publishes when a lap is completed. After the last car
   * finishes, no further publish is ever due - so a window that resubscribes,
   * such as the Gantry returning to the Lap Graph tab, would otherwise wait
   * forever for the race it just recorded. Deliberately does not touch
   * lastPublishedVersion or write to disk: nothing has changed, this is a
   * redelivery of what the bus already had.
   */
  private resend(): void {
    const snapshot = this.processor.snapshot();
    if (!hasCrossings(snapshot)) return;
    this.metrics.markStart('lapHistoryPublication');
    this.bus.publish(CHANNEL, snapshot);
    this.metrics.markEnd('lapHistoryPublication');
  }

  /**
   * The processor reuses its buffers for the next session, so the finished
   * one is copied to storage first.
   */
  private sealCurrentSession(sessionId = this.event.id): void {
    if (this.restorePending || this.tapeReplay || this.sessionWasReplay) return;
    const snapshot = this.processor.snapshot();
    if (snapshot.sessionNum === null || !hasCrossings(snapshot)) return;
    if (isArchivableSubSessionId(sessionId)) {
      this.persistence.seal(sessionId, snapshot);
    } else if (isTemporaryEvent(sessionId)) {
      this.temporarySessions.set(snapshot.sessionNum, copySnapshot(snapshot));
      if (this.temporarySessions.size > MAX_HISTORY_SESSIONS) {
        this.temporarySessions.delete(
          Math.min(...this.temporarySessions.keys())
        );
      }
    }
  }

  private onDisconnect(): void {
    if (isArchivableSubSessionId(this.event.id)) this.sealCurrentSession();
    this.resetEvent();
    this.processor.onLifecycle({ type: 'disconnect' });
  }

  private resetEvent(): void {
    this.sessionWasReplay = false;
    this.event.reset();
    this.temporarySessions.clear();
    this.restoreToken += 1;
    this.restorePending = false;
    this.pendingRestore = null;
  }
}
