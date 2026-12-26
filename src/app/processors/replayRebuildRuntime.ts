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
  private savedReplayFrame: number | null = null;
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
    private readonly onReplayContextRefresh: () => void
  ) {}

  onSourceChanged(): void {
    this.currentSession = null;
    this.savedReplayFrame = null;
    this.observedReplayFrame = null;
    if (this.state.kind === 'running' || this.state.kind === 'interrupted') {
      void this.savePendingIncidents();
      this.reset();
    }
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
    this.observedReplayFrame = frame.ReplayFrameNum?.value?.[0] ?? null;
    if (this.state.kind !== 'running') return;
    const st = this.state;

    const replayFrame = frame.ReplayFrameNum?.value?.[0] ?? 0;
    const replaySpeed = frame.ReplayPlaySpeed?.value?.[0] ?? 0;
    const sessionNum = frame.SessionNum?.value?.[0] ?? 0;
    const sessionTime = frame.SessionTime?.value?.[0] ?? 0;
    const replayFrameEnd = frame.ReplayFrameNumEnd?.value?.[0] ?? 0;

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
      if (sessionNum !== targetSession || !arrived) return;
      this.pendingSeek = null;
      this.lastReplayFrame = null;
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
        this.interrupt('scrub detected');
        return;
      }
    }
    this.lastReplayFrame = replayFrame;

    this.runSweepFrame(frame, st, replayFrame, replayFrameEnd, sessionNum);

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
    this.checkpointSubSessionId = subSessionId;
    this.pendingIncidentSaves = [];
    this.incidentSaveError = null;
    this.state = { kind: 'preparing' };
    this.publish();

    this.savedReplayFrame = this.observedReplayFrame;
    this.startSweep(sessionNums, 0, {
      incidents: [],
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
    if (this.pendingIncidentSaves.length > 0) this.scheduleIncidentSave();
    const { sessionNums, currentSessionIdx, progress } = this.state;
    this.startSweep(sessionNums, currentSessionIdx, progress);
  }

  async cancel(): Promise<void> {
    if (this.state.kind === 'idle' || this.state.kind === 'writing') return;
    logger.info('[ReplayRebuild] Cancelled');
    try {
      await this.savePendingIncidents();
    } finally {
      this.reset();
    }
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
    return { status: this.buildStatus(), version: this.version };
  }

  async flushOnShutdown(): Promise<void> {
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
    replayFrameEnd: number,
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
      }
    }

    const sweepDone =
      sessionNum !== targetSession && st.sessionStartFrame !== null;
    const atEnd =
      st.sessionStartFrame !== null &&
      replayFrameEnd > 0 &&
      replayFrame >= replayFrameEnd - 10;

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
    const duplicate = progress.incidents.some((existing) =>
      isSameIncident(existing, incident)
    );
    if (duplicate) return;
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
        this.interrupt('incident archive write failed');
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
    logger.info(`[ReplayRebuild] Writing results for ${subSessionId}`);

    try {
      await this.savePendingIncidents();
      if (this.incidentSaveError) {
        throw new Error('Failed to save incident checkpoint', {
          cause: this.incidentSaveError,
        });
      }
      await this.mergeIncidents(subSessionId, progress.incidents);

      for (const lapSnapshot of progress.lapSnapshots.values()) {
        await this.mergeLaps(subSessionId, lapSnapshot);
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
      this.onReplayContextRefresh();

      this.state = { kind: 'idle' };
      this.version++;
      this.bus.publish('replay.rebuild', {
        status: {
          kind: 'done',
          incidentsTotal: progress.incidents.length,
          lapsTotal,
          completedAt: record.completedAt,
        },
        version: this.version,
      });
    } catch (err) {
      logger.error('[ReplayRebuild] Failed to write results:', err);
      this.state = { kind: 'idle' };
      this.publish();
    } finally {
      this.restoreReplay();
    }
  }

  private interrupt(reason: string): void {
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
    const bridge = this.getSourceBridge();
    if (!bridge || this.savedReplayFrame === null) return;
    bridge.changeReplayPosition(
      ReplayPositionCommand.Current,
      this.savedReplayFrame
    );
    bridge.changeReplaySpeed(1, false);
    this.savedReplayFrame = null;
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
      status: this.buildStatus(),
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
