import type {
  Incident,
  LapHistorySnapshot,
  PitStopRecord,
  PitStopSessionKey,
  Session,
  Telemetry,
} from '@irdashies/types';
import { ReplayPositionCommand, isSameIncident } from '@irdashies/types';
import type { ChannelBus } from '../bridge/channelBus';
import type { IrSdkSourceBridge } from '@irdashies/types';
import { IncidentProcessor } from './IncidentProcessor';
import { LapHistoryProcessor } from './LapHistoryProcessor';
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
/** Minimum wall-clock interval between channel publishes (ms). */
const PUBLISH_INTERVAL_MS = 500;
const INCIDENT_CHECKPOINT_INTERVAL_MS = 1000;

interface RebuildProgress {
  incidents: Incident[];
  byCar: Map<number, Incident[]>;
  lapSnapshots: Map<number, LapHistorySnapshot>;
  pitStops: Map<string, PitStopRecord[]>;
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
    }
  | {
      kind: 'interrupted';
      retry?: 'finish' | 'cancel';
      sessionNums: number[];
      currentSessionIdx: number;
      progress: RebuildProgress;
    }
  | { kind: 'writing' };

export class ReplayRebuildRuntime {
  private state: RebuildState = { kind: 'idle' };
  private version = 0;
  private lastPublishMs = 0;
  private lastReplayFrame: number | null = null;
  private observedReplayFrame: number | null = null;
  private pendingSeek: {
    sessionNum: number;
    sessionTime: number;
    fromFrame: number | null;
  } | null = null;
  private observedSpeed = 1;
  private observedSlow = false;
  private bookmark?: { frame: number | null; speed: number; slow: boolean };
  private completed?: ReplayRebuildStatus;
  private captureReplay() {
    this.bookmark = {
      frame: this.observedReplayFrame,
      speed: this.observedSpeed,
      slow: this.observedSlow,
    };
  }
  private currentSession: Session | null = null;
  private finishing?: Promise<void>;
  private checkpointSubSessionId = '';
  private pendingIncidentSaves: Incident[] = [];
  private incidentSaveTimer: ReturnType<typeof setTimeout> | null = null;
  private incidentSaveChain: Promise<void> = Promise.resolve();
  private incidentSaveError: unknown = null;

  private sweepLapProc: LapHistoryProcessor | null = null;
  private sweepPitProc: PitStopProcessor | null = null;
  private sweepIncidentProc: IncidentProcessor | null = null;

  constructor(
    private readonly bus: ChannelBus,
    private readonly getSourceBridge: () => IrSdkSourceBridge | undefined,
    private readonly mergeIncidents: (
      subSessionId: string,
      incidents: readonly Incident[]
    ) => Promise<void>,
    private readonly mergeLaps: (
      id: string,
      snapshot: LapHistorySnapshot
    ) => Promise<void>,
    private readonly mergeStops: (
      key: PitStopSessionKey,
      stops: readonly PitStopRecord[]
    ) => Promise<void>,
    private readonly onRebuildComplete: (
      record: ReplayRebuildRecord
    ) => Promise<void>,
    private readonly onReplayContextRefresh: () => void | Promise<void>
  ) {}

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
    if (id !== this.checkpointSubSessionId) return;
    // Invalidate even checkpoints queued behind an earlier asynchronous save.
    // A writer already in storage will finish before the file is removed.
    this.pendingIncidentSaves = [];
    this.incidentSaveError = null;
    this.completed = undefined;
    if (this.state.kind !== 'writing') this.reset();
  }

  onSourceChanged(): void {
    this.currentSession = null;
    this.bookmark = undefined;
    this.observedSpeed = 1;
    this.observedSlow = false;
    this.completed = undefined;
    this.observedReplayFrame = null;
    if (
      this.state.kind === 'running' ||
      this.state.kind === 'interrupted' ||
      this.state.kind === 'preparing'
    ) {
      void this.savePendingIncidents();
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
    if (this.sweepPitProc) this.sweepPitProc.init(session);
    if (this.sweepIncidentProc) this.sweepIncidentProc.init(session);
  }

  onFrame(frame: Telemetry): void {
    this.observedSpeed = frame.ReplayPlaySpeed?.value?.[0] ?? 1;
    this.observedSlow = frame.ReplayPlaySlowMotion?.value?.[0] ?? false;
    this.observedReplayFrame = frame.ReplayFrameNum?.value?.[0] ?? null;
    if (this.state.kind !== 'running') return;
    const st = this.state;

    const replayFrame = frame.ReplayFrameNum?.value?.[0] ?? 0;
    const replaySpeed = frame.ReplayPlaySpeed?.value?.[0] ?? 0;
    const sessionNum = frame.SessionNum?.value?.[0] ?? 0;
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
      } = this.pendingSeek;
      const arrived =
        Math.abs(sessionTime - targetTime) <= 5 ||
        (fromFrame !== null &&
          Math.abs(replayFrame - fromFrame) > FRAME_JUMP_TOLERANCE);
      if (sessionNum !== targetSession) {
        // Clips can start in a later phase than SessionInfo lists.
        const idx = st.sessionNums.indexOf(
          sessionNum,
          st.currentSessionIdx + 1
        );
        if (idx >= 0 && (arrived || atTapeEnd)) {
          st.sessionNums.splice(
            st.currentSessionIdx,
            idx - st.currentSessionIdx
          );
        } else {
          if (atTapeEnd) this.interrupt('missingSession');
          return;
        }
      } else if (!arrived && !atTapeEnd) return;
      this.pendingSeek = null;
      this.lastReplayFrame = null;
    }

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

  async start(sessionNums: number[]): Promise<void> {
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
    this.state = { kind: 'preparing' };
    const preparing = this.state;
    await this.incidentSaveChain;
    if (this.state !== preparing) return;
    if (this.pendingIncidentSaves.length) {
      this.incidentSaveError = null;
      await this.savePendingIncidents();
      if (this.state !== preparing) return;
      if (this.incidentSaveError) {
        this.reset();
        throw new Error('Previous checkpoint could not be saved');
      }
    }
    this.checkpointSubSessionId = subSessionId;
    this.pendingIncidentSaves = [];
    this.incidentSaveError = null;

    this.publish();

    this.captureReplay();
    this.startSweep(sessionNums, 0, {
      incidents: [],
      byCar: new Map(),
      lapSnapshots: new Map(),
      pitStops: new Map(),
    });
  }

  async resume(): Promise<void> {
    if (this.state.kind !== 'interrupted') return;
    const interrupted = this.state;
    await this.incidentSaveChain;
    if (this.state !== interrupted) return;
    this.incidentSaveError = null;
    if (interrupted.retry === 'finish') {
      this.finishing = this.finishRebuild(
        interrupted.sessionNums,
        interrupted.progress
      );
      return this.finishing;
    }
    if (interrupted.retry === 'cancel') return this.cancel();
    this.captureReplay();
    if (this.pendingIncidentSaves.length > 0) this.scheduleIncidentSave();
    const { sessionNums, currentSessionIdx, progress } = this.state;
    this.startSweep(sessionNums, currentSessionIdx, progress);
  }

  async cancel(): Promise<void> {
    const scan = this.state;
    if (scan.kind !== 'running' && scan.kind !== 'interrupted') return;
    this.state = { kind: 'writing' };
    this.publish();
    this.restoreReplay();
    this.incidentSaveError = null;
    await this.savePendingIncidents();
    if (
      this.incidentSaveError &&
      this.currentSession?.WeekendInfo?.SubSessionID?.toString() ===
        this.checkpointSubSessionId
    ) {
      this.state = { ...scan, kind: 'interrupted', retry: 'cancel' };
      this.publish();
      return;
    }
    this.reset();
  }

  finishScan(): void {
    const st = this.state;
    if (st.kind !== 'running' || st.sessionStartFrame === null) {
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
    this.restoreReplay();
    await this.finishing;
    await this.savePendingIncidents();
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
    this.sweepIncidentProc = new IncidentProcessor();

    if (this.currentSession) {
      this.sweepLapProc.init(this.currentSession);
      this.sweepPitProc.init(this.currentSession);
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
        };
        bridge.triggerReplaySessionSearch(sessionNum, 0);
      }
      bridge.changeReplaySpeed(REBUILD_SPEEDS.sweep, false);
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
    }

    if (sessionNum === targetSession) {
      this.sweepLapProc?.onFrame(frame);
      this.sweepPitProc?.onFrame(frame);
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
      const key = `${pitSnapshot.subSessionId}:${pitSnapshot.sessionNum}`;
      st.progress.pitStops.set(key, [...pitSnapshot.stops]);
    }

    logger.info(`[ReplayRebuild] Sweep done session ${targetSession}`);

    this.sweepLapProc = null;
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
    this.pendingIncidentSaves.push(incident);
    this.scheduleIncidentSave();
  }

  private scheduleIncidentSave(): void {
    if (this.incidentSaveTimer !== null) return;
    this.incidentSaveTimer = setTimeout(() => {
      this.incidentSaveTimer = null;
      void this.savePendingIncidents();
    }, INCIDENT_CHECKPOINT_INTERVAL_MS);
  }

  private async savePendingIncidents(): Promise<void> {
    if (this.incidentSaveTimer !== null) {
      clearTimeout(this.incidentSaveTimer);
      this.incidentSaveTimer = null;
    }
    const incidents = this.pendingIncidentSaves.splice(0);
    if (incidents.length === 0) {
      await this.incidentSaveChain;
      return;
    }
    const eventId = this.checkpointSubSessionId;
    const queue = this.pendingIncidentSaves;
    this.incidentSaveChain = this.incidentSaveChain.then(async () => {
      if (queue !== this.pendingIncidentSaves) return;
      try {
        await this.mergeIncidents(eventId, incidents);
      } catch (err) {
        if (queue !== this.pendingIncidentSaves) return;
        this.pendingIncidentSaves.unshift(...incidents);
        this.incidentSaveError = err;
        logger.error(
          '[ReplayRebuild] Failed to save incident checkpoint:',
          err
        );
        this.interrupt('checkpoint');
      }
    });
    await this.incidentSaveChain;
  }

  private async finishRebuild(
    sessionNums: number[],
    progress: RebuildProgress
  ): Promise<void> {
    this.state = { kind: 'writing' };
    this.publish();

    const subSessionId = this.checkpointSubSessionId;
    const queue = this.pendingIncidentSaves;
    logger.info(`[ReplayRebuild] Writing results for ${subSessionId}`);

    try {
      await this.savePendingIncidents();
      if (queue !== this.pendingIncidentSaves) return;
      if (this.incidentSaveError) {
        throw new Error('Failed to save incident checkpoint', {
          cause: this.incidentSaveError,
        });
      }
      await this.mergeIncidents(subSessionId, progress.incidents);
      if (queue !== this.pendingIncidentSaves) return;

      for (const lapSnapshot of progress.lapSnapshots.values()) {
        await this.mergeLaps(subSessionId, lapSnapshot);
        if (queue !== this.pendingIncidentSaves) return;
      }

      for (const [key, stops] of progress.pitStops) {
        const colonIdx = key.indexOf(':');
        if (colonIdx < 0) continue;
        const subNum = parseInt(key.slice(0, colonIdx), 10);
        const sessionNum = parseInt(key.slice(colonIdx + 1), 10);
        if (!isNaN(subNum) && !isNaN(sessionNum)) {
          const pitKey: PitStopSessionKey = {
            subSessionId: subNum,
            sessionNum,
          };
          if (String(subNum) !== subSessionId)
            throw new Error('Pit archive event mismatch');
          await this.mergeStops(pitKey, stops);
          if (queue !== this.pendingIncidentSaves) return;
        }
      }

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
      await this.onRebuildComplete(record);
      if (queue !== this.pendingIncidentSaves) return;
      await this.onReplayContextRefresh();
      if (queue !== this.pendingIncidentSaves) return;
      this.state = { kind: 'idle' };
      if (
        this.currentSession?.WeekendInfo?.SubSessionID?.toString() ===
        subSessionId
      )
        this.completed = {
          kind: 'done',
          incidentsTotal: progress.incidents.length,
          lapsTotal,
          completedAt: record.completedAt,
        };
      this.publish();
    } catch (err) {
      if (queue !== this.pendingIncidentSaves) return;
      logger.error('[ReplayRebuild] Failed to write results:', err);
      this.state =
        this.currentSession?.WeekendInfo?.SubSessionID?.toString() ===
        subSessionId
          ? {
              kind: 'interrupted',
              retry: 'finish',
              sessionNums,
              currentSessionIdx: sessionNums.length - 1,
              progress,
            }
          : { kind: 'idle' };
      this.publish();
    } finally {
      if (queue !== this.pendingIncidentSaves) this.reset();
      else this.restoreReplay();
    }
  }

  private interrupt(
    reason: 'missingSession' | 'scrub' | 'capacity' | 'checkpoint'
  ): void {
    if (this.state.kind !== 'running') return;
    const { sessionNums, currentSessionIdx, progress } = this.state;
    logger.info(`[ReplayRebuild] Interrupted: ${reason}`);
    this.sweepLapProc = null;
    this.sweepPitProc = null;
    this.sweepIncidentProc = null;
    this.pendingSeek = null;
    this.state = {
      kind: 'interrupted',
      sessionNums,
      currentSessionIdx,
      progress,
    };
    if (this.incidentSaveError === null) void this.savePendingIncidents();
    this.publish();
    this.restoreReplay();
  }

  private reset(): void {
    if (this.incidentSaveTimer !== null) {
      clearTimeout(this.incidentSaveTimer);
      this.incidentSaveTimer = null;
    }
    this.sweepLapProc = null;
    this.sweepPitProc = null;
    this.sweepIncidentProc = null;
    this.pendingSeek = null;
    this.state = { kind: 'idle' };
    this.publish();
    this.restoreReplay();
  }

  private restoreReplay(): void {
    const saved = this.bookmark;
    this.bookmark = undefined;
    const bridge = this.getSourceBridge();
    if (!saved || !bridge) return;
    // A quick Resume may precede the next SDK sample. Until then the last
    // observation belongs to the sweep, not the restored playback.
    this.observedReplayFrame = saved.frame;
    this.observedSpeed = saved.speed;
    this.observedSlow = saved.slow;
    if (saved.frame !== null)
      bridge.changeReplayPosition(ReplayPositionCommand.Begin, saved.frame);
    bridge.changeReplaySpeed(saved.speed, saved.slow);
  }

  private buildStatus(): ReplayRebuildStatus {
    const st = this.state;
    switch (st.kind) {
      case 'idle':
        return { kind: 'idle' };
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
          canFinishScan: st.sessionStartFrame !== null,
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
