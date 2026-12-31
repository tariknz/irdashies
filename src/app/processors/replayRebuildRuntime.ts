import { RebuildBatch } from '../storage/rebuildArchive';
import type {
  ActiveSimulator,
  Incident,
  IncidentThresholds,
  LapHistorySnapshot,
  PitStopRecord,
  Session,
  Telemetry,
} from '@irdashies/types';
import { ReplayPositionCommand, isSameIncident } from '@irdashies/types';
import type { ChannelBus } from '../bridge/channelBus';
import type { IrSdkSourceBridge } from '@irdashies/types';
import { IncidentProcessor } from './IncidentProcessor';
import { LapHistoryProcessor } from './LapHistoryProcessor';
import { ReferenceLapProcessor } from './ReferenceLapProcessor';
import { PitStopProcessor } from './PitStopProcessor';
import { MAX_INCIDENTS_PER_SESSION } from '../eventHistory';
import { REBUILD_SPEEDS } from './rebuildSpeeds';
import type { ReplayRebuildRecord } from '../storage/replayRebuilds';
import { isArchivableSubSessionId } from './ReplayContextProcessor';
import logger from '../logger';
import type {
  ReplayRebuildSnapshot,
  ReplayRebuildStatus,
} from '../../types/replayRebuild';

/** Frame number jump (absolute delta) that signals a scrub. */
const FRAME_JUMP_TOLERANCE = 150;
const SEEK_TIMEOUT_MS = 5000;
/** Minimum wall-clock interval between channel publishes (ms). */
const PUBLISH_INTERVAL_MS = 500;

interface RebuildProgress {
  startFrames: Map<number, number>;
  thresholds?: IncidentThresholds;
  incidents: Incident[];
  byCar: Map<number, Incident[]>;
  lapSnapshots: Map<number, LapHistorySnapshot>;
  pitStops: Map<number, PitStopRecord[]>;
}

type RebuildState =
  | { kind: 'idle' }
  | { kind: 'preparing' }
  | {
      kind: 'running';
      sessionNums: number[];
      currentSessionIdx: number;
      progress: RebuildProgress;
      sessionStartFrame: number | null;
      staleFrame?: number;
    }
  | {
      kind: 'interrupted';
      retry?: 'finish';
      sessionNums: number[];
      currentSessionIdx: number;
      progress: RebuildProgress;
    }
  | { kind: 'writing'; detached: boolean };

export class ReplayRebuildRuntime {
  private state: RebuildState = { kind: 'idle' };
  private version = 0;
  private lastPublishMs = 0;
  private lastReplayFrame: number | null = null;
  private observedReplayFrame: number | null = null;
  private observedSession: number | null = null;
  private pendingSeek: {
    sessionNum: number;
    sessionTime: number;
    fromFrame: number | null;
    fromSession: number | null;
    timer: ReturnType<typeof setTimeout>;
  } | null = null;
  private observedSpeed = 1;
  private observedSlow = false;
  private bookmark?: {
    session: number | null;
    frame: number | null;
    speed: number;
    slow: boolean;
  };
  private restoring?: {
    frame: number;
    deadline: number;
    speed: number;
    slow: boolean;
  };
  private completed?: ReplayRebuildStatus;
  private captureReplay() {
    this.restoring = undefined;
    this.bookmark = {
      session: this.observedSession,
      frame: this.observedReplayFrame,
      speed: this.observedSpeed,
      slow: this.observedSlow,
    };
  }
  private currentSession: Session | null = null;
  // Frame callbacks cannot await completion. Keep the outcome for shutdown
  // without turning an interactive retry into an unhandled rejection.
  private finishing?: Promise<Error | undefined>;
  private eventId = '';
  private sweepLapProc: LapHistoryProcessor | null = null;
  private sweepReferences: ReferenceLapProcessor | null = null;
  private sweepPitProc: PitStopProcessor | null = null;
  private sweepIncidentProc: IncidentProcessor | null = null;

  constructor(
    private readonly bus: ChannelBus,
    private readonly getSimulator: () => ActiveSimulator | undefined,
    private readonly getSourceBridge: () => IrSdkSourceBridge | undefined,
    private readonly replaceIncidents: (
      subSessionId: string,
      incidents: readonly Incident[],
      batch: RebuildBatch
    ) => Promise<void>,
    private readonly replaceLaps: (
      id: string,
      snapshots: ReadonlyMap<number, LapHistorySnapshot>,
      batch: RebuildBatch
    ) => Promise<void>,
    private readonly replaceStops: (
      id: number,
      sessions: ReadonlyMap<number, readonly PitStopRecord[]>,
      batch: RebuildBatch
    ) => Promise<void>,
    private readonly onRebuildComplete: (
      record: ReplayRebuildRecord,
      batch: RebuildBatch
    ) => Promise<void>,
    private readonly onReplayContextRefresh: () => void | Promise<void>,
    private readonly getThresholds?: () => IncidentThresholds | undefined,
    private readonly canFinishEarly: () => boolean = () => true
  ) {}

  ownsPlayback() {
    return (
      this.state.kind === 'running' ||
      this.state.kind === 'preparing' ||
      this.state.kind === 'writing' ||
      (this.restoring !== undefined && Date.now() < this.restoring.deadline)
    );
  }

  watchSubscribers() {
    let active = false;
    return this.bus.onSubscriberCountChanged((name, count) => {
      if (name !== 'replay.rebuild') return;
      const gained = !active && count > 0;
      active = count > 0;
      if (gained) this.bus.publish(name, this.getSnapshot());
    });
  }

  onArchiveRemoval(id: string): void {
    if (id !== this.eventId) return;
    this.eventId = '';
    this.completed = undefined;
    if (this.state.kind !== 'writing') this.reset();
  }

  onSourceChanged(): void {
    // Finish saving the old capture, but never change the new replay's
    // selection or offer it a retry, even if it has the same event ID.
    if (this.state.kind === 'writing') this.state.detached = true;
    this.currentSession = null;
    this.restoring = undefined;
    this.bookmark = undefined;
    this.observedSpeed = 1;
    this.observedSlow = false;
    this.completed = undefined;
    this.observedReplayFrame = null;
    this.observedSession = null;
    if (
      this.state.kind === 'running' ||
      this.state.kind === 'interrupted' ||
      this.state.kind === 'preparing'
    ) {
      this.reset();
    } else this.publish();
  }

  onSession(session: Session): void {
    if (
      this.currentSession &&
      this.currentSession.WeekendInfo?.SubSessionID !==
        session.WeekendInfo?.SubSessionID
    )
      this.onSourceChanged();
    this.currentSession = session;
    if (this.sweepLapProc) this.sweepLapProc.init(session);
    this.sweepReferences?.init(session);
    if (this.sweepPitProc) this.sweepPitProc.init(session);
    if (this.sweepIncidentProc) this.sweepIncidentProc.init(session);
  }

  onFrame(frame: Telemetry): void {
    // Suppress the director until the SDK has left the scan position.
    if (this.restoring) {
      const position = frame.ReplayFrameNum?.value?.[0];
      if (
        Date.now() < this.restoring.deadline &&
        (position === undefined ||
          Math.abs(position - this.restoring.frame) > FRAME_JUMP_TOLERANCE)
      )
        return;
      const saved = this.restoring;
      this.restoring = undefined;
      this.getSourceBridge()?.changeReplaySpeed(saved.speed, saved.slow);
      return;
    }
    this.observedSession = frame.SessionNum?.value?.[0] ?? null;
    this.observedSpeed = frame.ReplayPlaySpeed?.value?.[0] ?? 1;
    this.observedSlow = frame.ReplayPlaySlowMotion?.value?.[0] ?? false;
    this.observedReplayFrame = frame.ReplayFrameNum?.value?.[0] ?? null;
    if (this.state.kind !== 'running') return;
    const st = this.state;

    const replayFrame = frame.ReplayFrameNum?.value?.[0] ?? 0;
    const replaySpeed = frame.ReplayPlaySpeed?.value?.[0] ?? 0;
    const sessionNum = frame.SessionNum?.value?.[0];
    if (sessionNum === undefined || sessionNum < 0) return;
    const sessionTime = frame.SessionTime?.value?.[0] ?? 0;
    // The SDK counts back from the end independently of the absolute playhead.
    const remaining = frame.ReplayFrameNumEnd?.value?.[0];
    const atTapeEnd = remaining === 0 || remaining === 1;

    // A saved file may omit whole phases, including between two recorded sessions.
    if (
      !this.pendingSeek &&
      st.sessionStartFrame === null &&
      sessionNum !== st.sessionNums[st.currentSessionIdx]
    ) {
      const idx = st.sessionNums.indexOf(sessionNum, st.currentSessionIdx + 1);
      if (idx >= 0)
        st.sessionNums.splice(st.currentSessionIdx, idx - st.currentSessionIdx);
      else if (atTapeEnd) this.interrupt('missingSession');
      if (idx < 0) return;
    }
    if (this.pendingSeek) {
      const {
        sessionNum: targetSession,
        sessionTime: targetTime,
        fromFrame,
        fromSession,
      } = this.pendingSeek;
      // A clipped file may start well into the session and skip frame zero.
      // Forward progress alone never confirms a seek within the same session.
      const position = frame.ReplayFrameNum?.value?.[0];
      const rewound =
        position !== undefined && fromFrame !== null && position < fromFrame;
      const enteredTarget =
        fromSession !== null && fromSession >= 0 && fromSession < targetSession;
      // On a paused cross-session seek iRacing can report the previous
      // session's clock until playback resumes. Verify the frame instead.
      const knownStart = st.progress.startFrames.get(targetSession);
      const nearStart =
        enteredTarget &&
        knownStart !== undefined &&
        position !== undefined &&
        Math.abs(position - knownStart) <= FRAME_JUMP_TOLERANCE;
      const arrived =
        position === 0 ||
        (!atTapeEnd &&
          sessionNum === targetSession &&
          (rewound ||
            nearStart ||
            ((fromFrame === null || enteredTarget) &&
              Math.abs(sessionTime - targetTime) <= 5)));
      if (!arrived) return;
      if (sessionNum !== targetSession) {
        // Clips can start in a later phase than SessionInfo lists.
        const idx = st.sessionNums.indexOf(
          sessionNum,
          st.currentSessionIdx + 1
        );
        if (idx >= 0) {
          st.sessionNums.splice(
            st.currentSessionIdx,
            idx - st.currentSessionIdx
          );
        } else {
          if (atTapeEnd) this.interrupt('missingSession');
          return;
        }
      }
      this.clearPendingSeek();
      this.lastReplayFrame = null;
      // iRacing can drop a seek if speed is sent in the same SDK tick.
      this.getSourceBridge()?.changeReplaySpeed(REBUILD_SPEEDS.sweep, false);
      // A stale timestamp would suppress incidents until the race clock
      // catches up. Wait for playback to advance before feeding processors.
      if (nearStart && Math.abs(sessionTime - targetTime) > 5) {
        st.staleFrame = replayFrame;
        return;
      }
    }

    if (st.staleFrame === replayFrame) return;
    st.staleFrame = undefined;

    if (
      st.sessionStartFrame !== null &&
      sessionNum < st.sessionNums[st.currentSessionIdx]
    ) {
      this.interrupt('scrub');
      return;
    }
    if (
      this.lastReplayFrame !== null &&
      st.sessionStartFrame !== null &&
      sessionNum === st.sessionNums[st.currentSessionIdx]
    ) {
      const delta = replayFrame - this.lastReplayFrame;
      const expectedDir = replaySpeed > 0 ? 1 : -1;
      if (
        Math.abs(delta) > FRAME_JUMP_TOLERANCE ||
        (delta !== 0 && Math.sign(delta) !== expectedDir)
      ) {
        this.interrupt('scrub');
        return;
      }
    }
    this.lastReplayFrame = replayFrame;

    this.runSweepFrame(frame, st, replayFrame, atTapeEnd, sessionNum);

    this.maybePublish();
  }

  private requireIRacing(): void {
    // LMU exposes the same bridge methods but cannot seek or control playback.
    if (this.getSimulator() !== 'iracing')
      throw new Error('Replay rebuild requires iRacing');
  }

  async start(sessionNums: number[]): Promise<void> {
    this.requireIRacing();
    if (this.state.kind !== 'idle') {
      throw new Error('Rebuild already in progress');
    }
    if (sessionNums.length === 0) {
      throw new Error('No sessions selected for rebuild');
    }
    if (!this.currentSession) {
      throw new Error('No session loaded');
    }
    const subSessionId =
      this.currentSession.WeekendInfo?.SubSessionID?.toString() ?? '';
    if (!isArchivableSubSessionId(subSessionId)) {
      throw new Error('SubSessionID 0 cannot be persisted');
    }

    logger.info(
      `[ReplayRebuild] Starting rebuild for sessions ${sessionNums.join(', ')}`
    );
    this.completed = undefined;
    this.finishing = undefined;
    this.state = { kind: 'preparing' };
    const preparing = this.state;
    await Promise.resolve();
    if (this.state !== preparing) return;
    this.eventId = subSessionId;
    this.publish();

    this.captureReplay();
    this.startSweep(sessionNums, 0, {
      startFrames: new Map(),
      thresholds: this.getThresholds?.(),
      incidents: [],
      byCar: new Map(),
      lapSnapshots: new Map(),
      pitStops: new Map(),
    });
  }

  async resume(): Promise<void> {
    this.requireIRacing();
    if (this.state.kind !== 'interrupted') return;
    const interrupted = this.state;
    await Promise.resolve();
    if (this.state !== interrupted) return;
    if (interrupted.retry === 'finish') {
      this.finishing = this.finishRebuild(
        interrupted.sessionNums,
        interrupted.progress
      );
      await this.finishing;
      return;
    }
    this.captureReplay();
    const { sessionNums, currentSessionIdx, progress } = this.state;
    // Resume keeps incidents from the interrupted pass. Finishing earlier
    // can leave incidents beyond the last rebuilt lap. Rescan from the start
    // to rebuild all three histories over the same interval.
    this.startSweep(sessionNums, currentSessionIdx, progress);
  }

  async cancel(): Promise<void> {
    const scan = this.state;
    if (scan.kind !== 'running' && scan.kind !== 'interrupted') return;
    this.reset();
  }

  finishScan(): void {
    const st = this.state;
    if (
      st.kind !== 'running' ||
      st.sessionStartFrame === null ||
      !this.canFinishEarly()
    ) {
      return;
    }
    st.sessionNums = st.sessionNums.slice(0, st.currentSessionIdx + 1);
    this.finishSweep(st, true);
    this.publish();
  }

  getSnapshot(): ReplayRebuildSnapshot {
    return {
      status: this.completed ?? this.buildStatus(),
      version: this.version,
    };
  }

  async flushOnShutdown(): Promise<void> {
    // Invalidate pending playback commands before restoring the bookmark.
    if (this.state.kind !== 'writing') this.state = { kind: 'idle' };
    this.restoreReplay();
    // Shutdown has detached the telemetry listener. Allow the position command
    // to reach the simulator before restoring speed without a frame callback.
    const restore = this.restoring;
    if (restore) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      if (this.restoring === restore) {
        this.restoring = undefined;
        this.getSourceBridge()?.changeReplaySpeed(restore.speed, restore.slow);
      }
    }
    const failure = await this.finishing;
    if (failure !== undefined) throw failure;
  }

  private startSweep(
    sessionNums: number[],
    sessionIdx: number,
    progress: RebuildProgress,
    seek = true
  ): void {
    if (sessionIdx >= sessionNums.length) {
      this.finishing = this.finishRebuild(sessionNums, progress);
      return;
    }

    const sessionNum = sessionNums[sessionIdx];
    logger.info(
      `[ReplayRebuild] Sweeping session ${sessionNum} at ${REBUILD_SPEEDS.sweep}x`
    );

    this.sweepLapProc = new LapHistoryProcessor();
    this.sweepPitProc = new PitStopProcessor();
    // Rebuild from the swept session only. Never read or replace live laps.
    this.sweepReferences = new ReferenceLapProcessor({
      load: () => null,
      save: () => undefined,
    });
    this.sweepIncidentProc = new IncidentProcessor({
      referenceLaps: () => this.sweepReferences?.snapshot(),
      thresholds: progress.thresholds,
    });

    if (this.currentSession) {
      this.sweepLapProc.init(this.currentSession);
      this.sweepPitProc.init(this.currentSession);
      this.sweepReferences.init(this.currentSession);
      this.sweepIncidentProc.init(this.currentSession);
    }

    this.state = {
      kind: 'running',
      sessionNums,
      currentSessionIdx: sessionIdx,
      progress,
      sessionStartFrame: null,
    };

    const bridge = this.getSourceBridge();
    if (bridge) {
      if (seek) {
        this.pendingSeek = {
          sessionNum,
          sessionTime: 0,
          fromFrame: this.observedReplayFrame,
          fromSession: this.observedSession,
          // A missing phase can leave the SDK parked with no further frames.
          timer: setTimeout(
            () => this.interrupt('missingSession'),
            SEEK_TIMEOUT_MS
          ),
        };
        bridge.triggerReplaySessionSearch(sessionNum, 0);
      } else bridge.changeReplaySpeed(REBUILD_SPEEDS.sweep, false);
    }
    this.publish();
  }

  private runSweepFrame(
    frame: Telemetry,
    st: Extract<RebuildState, { kind: 'running' }>,
    replayFrame: number,
    atTapeEnd: boolean,
    sessionNum: number
  ): void {
    const targetSession = st.sessionNums[st.currentSessionIdx];

    if (st.sessionStartFrame === null && sessionNum === targetSession) {
      st.sessionStartFrame = replayFrame;
      if (!st.progress.startFrames.has(targetSession))
        st.progress.startFrames.set(targetSession, replayFrame);
    }

    if (sessionNum === targetSession) {
      this.sweepLapProc?.onFrame(frame);
      this.sweepPitProc?.onFrame(frame);
      this.sweepReferences?.onFrame(frame);
      this.sweepIncidentProc?.onFrame(frame);
      for (const incident of this.sweepIncidentProc?.snapshot() ?? []) {
        this.recordIncident(st.progress, incident);
        if (this.state !== st) return;
      }
    }

    const sweepDone =
      sessionNum !== targetSession && st.sessionStartFrame !== null;
    const atEnd = st.sessionStartFrame !== null && atTapeEnd && !sweepDone;

    if (sweepDone || atEnd) {
      if (atEnd) {
        st.sessionNums = st.sessionNums.slice(0, st.currentSessionIdx + 1);
      }
      this.finishSweep(st, atEnd);
      if (sweepDone && this.state.kind === 'running') {
        this.onFrame(frame);
      }
    }
  }

  private finishSweep(
    st: Extract<RebuildState, { kind: 'running' }>,
    seekNext: boolean
  ): void {
    const targetSession = st.sessionNums[st.currentSessionIdx];

    const lapSnapshot = this.sweepLapProc?.snapshot();
    if (lapSnapshot) {
      st.progress.lapSnapshots.set(targetSession, lapSnapshot);
    }

    const pitSnapshot = this.sweepPitProc?.snapshot();
    if (
      pitSnapshot &&
      pitSnapshot.subSessionId !== null &&
      pitSnapshot.sessionNum !== null
    ) {
      if (
        String(pitSnapshot.subSessionId) === this.eventId &&
        pitSnapshot.sessionNum === targetSession
      )
        st.progress.pitStops.set(targetSession, [...pitSnapshot.stops]);
    }

    logger.info(`[ReplayRebuild] Sweep done session ${targetSession}`);

    this.sweepLapProc = null;
    this.sweepReferences = null;
    this.sweepPitProc = null;
    this.sweepIncidentProc = null;
    this.advanceToNextSession(st, seekNext);
  }

  private advanceToNextSession(
    st: Extract<RebuildState, { kind: 'running' }>,
    seek: boolean
  ): void {
    const nextIdx = st.currentSessionIdx + 1;
    this.startSweep(st.sessionNums, nextIdx, st.progress, seek);
  }

  private recordIncident(progress: RebuildProgress, incident: Incident): void {
    const car = progress.byCar.get(incident.carIdx) ?? [];
    const duplicate = car.some((existing) =>
      isSameIncident(existing, incident)
    );
    if (duplicate) return;
    if (progress.incidents.length >= MAX_INCIDENTS_PER_SESSION) {
      this.interrupt('capacity');
      return;
    }
    car.push(incident);
    progress.byCar.set(incident.carIdx, car);
    progress.incidents.push(incident);
    this.bus.publish('replay.rebuild.incident', incident);
  }

  private async finishRebuild(
    sessionNums: number[],
    progress: RebuildProgress
  ): Promise<Error | undefined> {
    const writing = { kind: 'writing' as const, detached: false };
    this.state = writing;
    this.publish();

    const subSessionId = this.eventId;

    logger.info(`[ReplayRebuild] Writing results for ${subSessionId}`);

    const batch = new RebuildBatch();
    try {
      await this.replaceStops(Number(subSessionId), progress.pitStops, batch);
      if (subSessionId !== this.eventId) return;
      await this.replaceLaps(subSessionId, progress.lapSnapshots, batch);
      if (subSessionId !== this.eventId) return;
      await this.replaceIncidents(subSessionId, progress.incidents, batch);
      if (subSessionId !== this.eventId) return;
      let lapsTotal = 0;
      for (const snap of progress.lapSnapshots.values()) {
        lapsTotal += snap.count.reduce((a, b) => a + b, 0);
      }

      const record: ReplayRebuildRecord = {
        subSessionId,
        sessionNums,
        completedAt: Date.now(),
        sweepSpeed: REBUILD_SPEEDS.sweep,
        coverage: sessionNums.map((sn) => {
          const snap = progress.lapSnapshots.get(sn);
          const laps = snap ? snap.count.reduce((a, b) => a + b, 0) : 0;
          return { sessionNum: sn, lapsFound: laps, lapsInResults: laps };
        }),
      };
      await this.onRebuildComplete(record, batch);
      await batch.commit(() => subSessionId === this.eventId);
      // Refresh reads the same files through their queues.
      batch.release();
      if (subSessionId !== this.eventId) return;
      if (!writing.detached) await this.onReplayContextRefresh();
      if (subSessionId !== this.eventId) return;
      this.state = { kind: 'idle' };
      if (!writing.detached)
        this.completed = {
          kind: 'done',
          incidentsTotal: progress.incidents.length,
          lapsTotal,
          completedAt: record.completedAt,
        };
      this.publish();
    } catch (err) {
      if (subSessionId !== this.eventId) return;
      logger.error('[ReplayRebuild] Failed to write results:', err);
      this.state = !writing.detached
        ? {
            kind: 'interrupted',
            retry: 'finish',
            sessionNums,
            currentSessionIdx: sessionNums.length - 1,
            progress,
          }
        : { kind: 'idle' };
      this.publish();
      return err instanceof Error
        ? err
        : new Error('Failed to persist replay results', { cause: err });
    } finally {
      batch.release();
      if (subSessionId !== this.eventId) this.reset();
      else this.restoreReplay();
    }
  }

  private interrupt(reason: 'missingSession' | 'scrub' | 'capacity'): void {
    if (this.state.kind !== 'running') return;
    const { sessionNums, currentSessionIdx, progress } = this.state;
    logger.info(`[ReplayRebuild] Interrupted: ${reason}`);
    this.sweepLapProc = null;
    this.sweepReferences = null;
    this.sweepPitProc = null;
    this.sweepIncidentProc = null;
    this.state = {
      kind: 'interrupted',
      sessionNums,
      currentSessionIdx,
      progress,
    };

    this.publish();
    this.restoreReplay();
  }

  private reset(): void {
    this.finishing = undefined;
    this.sweepLapProc = null;
    this.sweepReferences = null;
    this.sweepPitProc = null;
    this.sweepIncidentProc = null;
    this.state = { kind: 'idle' };
    this.publish();
    this.restoreReplay();
  }

  private clearPendingSeek(): void {
    if (this.pendingSeek) clearTimeout(this.pendingSeek.timer);
    this.pendingSeek = null;
  }

  private restoreReplay(): void {
    this.clearPendingSeek();
    const saved = this.bookmark;
    this.bookmark = undefined;
    const bridge = this.getSourceBridge();
    if (!saved || !bridge) return;
    // A quick Resume may precede the next SDK sample. Until then the last
    // observation belongs to the sweep, not the restored playback.
    this.observedReplayFrame = saved.frame;
    this.observedSession = saved.session;
    this.observedSpeed = saved.speed;
    this.observedSlow = saved.slow;
    if (saved.frame !== null) {
      this.restoring = {
        ...saved,
        frame: saved.frame,
        deadline: Date.now() + SEEK_TIMEOUT_MS,
      };
      bridge.changeReplayPosition(ReplayPositionCommand.Begin, saved.frame);
      return;
    }
    bridge.changeReplaySpeed(saved.speed, saved.slow);
  }

  private buildStatus(): ReplayRebuildStatus {
    const st = this.state;
    switch (st.kind) {
      case 'idle':
        return this.currentSession
          ? { kind: 'idle' }
          : { kind: 'idle', disconnected: true };
      case 'preparing':
        return { kind: 'preparing' };
      case 'writing':
        return { kind: 'writing' };
      case 'interrupted':
        return {
          kind: 'interrupted',
          retry: st.retry,
          sessionIndex: st.currentSessionIdx,
          totalSessions: st.sessionNums.length,
        };
      case 'running': {
        const total = st.sessionNums.length;
        const idx = st.currentSessionIdx;
        const sessionNum = st.sessionNums[idx];
        let lapsFound = 0;
        for (const snap of st.progress.lapSnapshots.values()) {
          lapsFound += snap.count.reduce((a, b) => a + b, 0);
        }
        return {
          kind: 'sweeping',
          sessionNum,
          sessionIndex: idx,
          totalSessions: total,
          canFinishScan: st.sessionStartFrame !== null && this.canFinishEarly(),
          lapsFound,
        };
      }
    }
  }

  private publish(): void {
    this.version++;
    this.bus.publish('replay.rebuild', {
      status: this.completed ?? this.buildStatus(),
      version: this.version,
    });
  }

  private maybePublish(): void {
    const now = Date.now();
    if (now - this.lastPublishMs < PUBLISH_INTERVAL_MS) return;
    this.lastPublishMs = now;
    this.publish();
  }
}
