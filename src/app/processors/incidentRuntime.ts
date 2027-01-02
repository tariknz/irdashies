import type {
  Incident,
  IncidentThresholds,
  ReferenceLapsSnapshot,
  Session,
  Telemetry,
} from '@irdashies/types';
import {
  HistoryEvent,
  isArchivableSubSessionId,
  isTemporaryEvent,
  MAX_INCIDENTS_PER_SESSION,
} from '../eventHistory';
import type { ChannelBus } from '../bridge/channelBus';
import type { SessionLifecycle } from '../sessionLifecycle';
import { IncidentProcessor } from './IncidentProcessor';
import logger from '../logger';
import type { PerformanceSections } from '../perfMetrics';

export interface IncidentPersistence {
  save(sessionId: string, incident: Incident): void;
}

export interface IncidentRuntimeOptions {
  isDev?: boolean;
}

export class IncidentRuntime {
  private readonly processor: IncidentProcessor;
  private thresholds?: IncidentThresholds;
  private references?: {
    release(): void;
    read(): ReferenceLapsSnapshot | undefined;
  };
  private enabled = true;
  private replayPaused = false;
  private readonly event = new HistoryEvent();
  private readonly temporaryIncidents: Incident[] = [];
  private tapeReplay = false;
  private readonly sessionIdChangeListeners = new Set<(id: string) => void>();
  private readonly disconnects: (() => void)[];

  constructor(
    private readonly bus: ChannelBus,
    lifecycle: SessionLifecycle,
    private readonly metrics: PerformanceSections,
    private readonly persistence: IncidentPersistence,
    options: IncidentRuntimeOptions = {}
  ) {
    // Subscriber count does not gate this processor: an enabled Gantry keeps
    // collecting when its window is closed. The dashboard enabled state is
    // handled separately so users who never enable Gantry pay no frame cost.
    this.references = bus.retainSnapshot('reference-laps.snapshot');
    this.processor = new IncidentProcessor({
      isDev: options.isDev ?? false,
      referenceLaps: () => this.references?.read(),
    });
    this.disconnects = [
      lifecycle.onEnter((event) => {
        this.tapeReplay = event.replay;
        this.temporaryIncidents.length = 0;
        this.event.reset();
        this.processor.onLifecycle({ type: 'enter', replay: event.replay });
      }),
      lifecycle.onSessionNumChange(() => {
        if (!this.event.temporary || this.tapeReplay) {
          this.processor.onLifecycle({ type: 'sessionNumChange' });
        }
      }),
      lifecycle.onDisconnect(() => this.onDisconnect()),
    ];
  }

  onSession(session: Session): void {
    const previous = this.event.id;
    const sessionId = this.event.resolve(session);
    if (sessionId !== previous) {
      this.temporaryIncidents.length = 0;
      this.processor.onLifecycle({ type: 'disconnect' });
      logger.info(
        `[RaceControl] session changed: ${previous || '(none)'} -> ${sessionId}`
      );
      this.publishEvent();
    }
    this.processor.init(session);
  }

  private restartTemporaryEvent(): void {
    this.temporaryIncidents.length = 0;
    this.processor.onLifecycle({ type: 'enter', replay: false });
    this.publishEvent();
  }

  onFrame(frame: Telemetry): void {
    if (this.event.temporary && !this.tapeReplay) {
      const action = this.event.onFrame(frame);
      if (action === 'seek') return;
      if (action === 'resume') this.processor.resumeAfterSeek();
      else if (action === 'restart') this.restartTemporaryEvent();
      else if (action === 'advance')
        this.processor.onLifecycle({ type: 'sessionNumChange' });
    }
    if (!this.enabled || this.replayPaused) return;
    this.metrics.markStart('incidentProcessing');
    this.processor.onFrame(frame);
    this.metrics.markEnd('incidentProcessing');

    this.metrics.markStart('incidentPublication');
    for (const incident of this.processor.snapshot()) {
      logger.info(
        `[RaceControl] incident emitted type=${incident.type} car=${incident.carIdx} (${incident.driverName} #${incident.carNumber}) lap=${incident.lapNum} lapDistPct=${incident.lapDistPct.toFixed(3)} sessionTime=${incident.sessionTime.toFixed(2)} id=${incident.id}`
      );
      this.bus.publish('raceControl.incidents', incident);
      if (this.tapeReplay) continue;
      if (isArchivableSubSessionId(this.event.id)) {
        this.persistence.save(this.event.id, incident);
      } else if (isTemporaryEvent(this.event.id)) {
        this.temporaryIncidents.push(incident);
        if (this.temporaryIncidents.length > MAX_INCIDENTS_PER_SESSION) {
          this.temporaryIncidents.shift();
        }
      }
    }
    this.metrics.markEnd('incidentPublication');
  }

  getThresholds(): IncidentThresholds | undefined {
    return this.thresholds;
  }

  updateThresholds(thresholds: IncidentThresholds): void {
    this.thresholds = thresholds;
    this.processor.updateThresholds(thresholds);
  }

  updateEnabled(enabled: boolean): void {
    if (enabled === this.enabled) return;
    this.enabled = enabled;
    this.references?.release();
    this.references = enabled
      ? this.bus.retainSnapshot('reference-laps.snapshot')
      : undefined;
    if (enabled) this.processor.resetDetectionHistory();
  }

  /**
   * Pauses detection while an iRacing replay file is loaded. Scrubbing would
   * re-detect incidents under new ids and add them to the archive. Spectating
   * live is not paused.
   */
  updateReplayPaused(paused: boolean): void {
    if (paused === this.replayPaused) return;
    this.replayPaused = paused;
    if (!paused) this.processor.resetDetectionHistory();
  }

  getTemporaryIncidents(): Incident[] {
    return this.replayPaused || this.tapeReplay
      ? []
      : [...this.temporaryIncidents];
  }

  clearTemporaryIncidents(): void {
    this.temporaryIncidents.length = 0;
  }

  getCurrentSessionId(): string {
    return this.event.id;
  }

  onSessionIdChanged(cb: (sessionId: string) => void): () => void {
    this.sessionIdChangeListeners.add(cb);
    return () => this.sessionIdChangeListeners.delete(cb);
  }

  dispose(): void {
    this.references?.release();
    this.disconnects.forEach((disconnect) => disconnect());
  }

  private publishEvent(): void {
    this.bus.publish('raceControl.sessionId', this.event.id);
    this.sessionIdChangeListeners.forEach((cb) => cb(this.event.id));
  }

  private onDisconnect(): void {
    this.processor.onLifecycle({ type: 'disconnect' });
    if (this.event.id) {
      this.event.reset();
      this.temporaryIncidents.length = 0;
      // Channel only — `sessionIdChangeListeners` drives retention pruning,
      // which should run when a session starts, not when the sim goes away.
      this.bus.publish('raceControl.sessionId', '');
    }
  }
}
