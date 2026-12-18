import type {
  Session,
  SessionLifecycleEvent,
  StandingsSnapshot,
  Telemetry,
} from '@irdashies/types';
import { SessionState, TrackLocation } from '../../types/irSdk/enums';
import type { TelemetryProcessor } from './TelemetryProcessor';
import { RaceFinishTracker } from './RaceFinishTracker';

const numberValue = (frame: Telemetry, key: keyof Telemetry): number | null => {
  const value = frame[key]?.value?.[0];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
};

const copyNumberArray = (
  frame: Telemetry,
  key: keyof Telemetry,
  target: number[]
): void => {
  const value = frame[key]?.value;
  if (!Array.isArray(value)) {
    target.length = 0;
    return;
  }
  target.length = value.length;
  for (let index = 0; index < value.length; index += 1) {
    const entry = value[index];
    target[index] =
      typeof entry === 'number' && Number.isFinite(entry) ? entry : 0;
  }
};

const copyBooleanArray = (
  frame: Telemetry,
  key: keyof Telemetry,
  target: boolean[]
): void => {
  const value = frame[key]?.value;
  if (!Array.isArray(value)) {
    target.length = 0;
    return;
  }
  target.length = value.length;
  for (let index = 0; index < value.length; index += 1) {
    target[index] = Boolean(value[index]);
  }
};

export class StandingsProcessor implements TelemetryProcessor<StandingsSnapshot> {
  readonly channel = 'standings.snapshot';
  readonly tickRateHz = 5;

  private driverCarIdx: number | null = null;
  private session?: Session;
  private lastUpdateTime: number | null = null;
  private enabled = true;
  private readonly actualTrackSurface: number[] = [];
  private readonly classBuffers = new Map<number, number[]>();
  private readonly activeClassIds: number[] = [];
  private readonly leagueHiddenCarIdxs = new Set<number>();
  private readonly resultClassPosition: number[] = [];
  private readonly resultLapsComplete: number[] = [];
  /**
   * Which session the results snapshot below was taken from.
   *
   * The unique id as well as the session number, because a sim can reuse the
   * number: LMU numbers by session *type*, so a track change kept the same
   * number and this held the previous event's finishing order.
   */
  private resultsSessionKey: string | null = null;
  private readonly effectiveProgress: number[] = [];
  private readonly lastProgress: number[] = [];
  private readonly livePreviousSurface: (number | undefined)[] = [];
  private readonly checkeredLapSnapshot: (number | undefined)[] = [];
  private checkeredSnapshotActive = false;
  private p1CarIdx: number | null = null;
  private readonly simPositions: number[] = [];
  private readonly simClassPositions: number[] = [];
  private p1LapAtCheckered: number | null = null;
  private sortLaps: unknown[] = [];
  private sortSessionState = 0;
  private readonly raceFinish = new RaceFinishTracker();
  private latest: StandingsSnapshot = this.emptySnapshot();

  init(session: Session): void {
    this.session = session;
    this.resultsSessionKey = null;
    this.leagueHiddenCarIdxs.clear();
    for (const driver of session.DriverInfo?.LeagueHiddenDrivers ?? [])
      this.leagueHiddenCarIdxs.add(driver.CarIdx);
    const driverCarIdx = session.DriverInfo?.DriverCarIdx;
    this.driverCarIdx =
      typeof driverCarIdx === 'number' && driverCarIdx >= 0
        ? driverCarIdx
        : null;
  }

  /**
   * Copies one frame's per-car standings data into the snapshot, starting over
   * first when the session changes or restarts, or its clock runs backwards.
   */
  onFrame(frame: Telemetry): void {
    if (!this.enabled) return;
    const sessionTime = numberValue(frame, 'SessionTime');
    if (sessionTime === null) return;
    const cameraCarIdx = numberValue(frame, 'CamCarIdx');
    const focusCarIdx =
      cameraCarIdx !== null && cameraCarIdx >= 0
        ? cameraCarIdx
        : this.driverCarIdx;
    const sessionNum = numberValue(frame, 'SessionNum');
    const sessionState = numberValue(frame, 'SessionState') ?? 0;
    const sessionUniqueId = numberValue(frame, 'SessionUniqueID') ?? 0;
    const lifecycleChanged =
      this.latest.sessionNum !== null && sessionNum !== this.latest.sessionNum;
    const timeWentBackwards =
      this.lastUpdateTime !== null && sessionTime < this.lastUpdateTime;
    const raceRestarted =
      this.latest.sessionState >= SessionState.Checkered &&
      sessionState < SessionState.Checkered;
    const identityChanged =
      this.latest.sessionUniqueId !== 0 &&
      sessionUniqueId !== 0 &&
      sessionUniqueId !== this.latest.sessionUniqueId;
    if (
      lifecycleChanged ||
      timeWentBackwards ||
      raceRestarted ||
      identityChanged
    )
      this.reset(sessionNum);
    this.lastUpdateTime = sessionTime;

    copyBooleanArray(frame, 'CarIdxOnPitRoad', this.latest.carIdxOnPitRoad);
    copyNumberArray(frame, 'CarIdxLap', this.latest.carIdxLap);
    copyNumberArray(
      frame,
      'CarIdxLapCompleted',
      this.latest.carIdxLapCompleted
    );
    copyNumberArray(
      frame,
      'CarIdxTrackSurface',
      this.latest.carIdxTrackSurface
    );
    copyNumberArray(frame, 'CarIdxF2Time', this.latest.carIdxF2Time);
    copyNumberArray(frame, 'CarIdxPosition', this.latest.carIdxPosition);
    copyNumberArray(
      frame,
      'CarIdxClassPosition',
      this.latest.carIdxClassPosition
    );
    copyNumberArray(frame, 'CarIdxBestLapTime', this.latest.carIdxBestLapTime);
    copyNumberArray(frame, 'CarIdxLastLapTime', this.latest.carIdxLastLapTime);
    copyNumberArray(frame, 'CarIdxEstTime', this.latest.carIdxEstTime);
    copyNumberArray(frame, 'CarIdxLapDistPct', this.latest.carIdxLapDistPct);
    copyNumberArray(
      frame,
      'CarIdxTireCompound',
      this.latest.carIdxTireCompound
    );
    copyNumberArray(
      frame,
      'CarIdxSessionFlags',
      this.latest.carIdxSessionFlags
    );
    // LMU only, and flat: four entries per car. Absent under iRacing, which
    // reports one compound per car, so the copy leaves it empty there and the
    // renderer falls back to the single value.
    copyNumberArray(
      frame,
      'LmuCarIdxWheelCompounds',
      this.latest.carIdxWheelCompounds
    );
    // LMU only. Already in points rather than the sim's infringement steps,
    // and -1 where a car has no reading -- 0 is a clean car.
    copyNumberArray(
      frame,
      'LmuCarIdxTrackLimitsPoints',
      this.latest.carIdxTrackLimitsPoints
    );
    this.latest.trackLimitsPointsMax =
      numberValue(frame, 'LmuTrackLimitsPointsMax') ?? 0;
    // LMU only. Already one figure per car -- virtual energy or fuel,
    // whichever limits that car -- with -1 for no reading.
    copyNumberArray(
      frame,
      'LmuCarIdxEnergyRemaining',
      this.latest.carIdxEnergyRemaining
    );
    copyNumberArray(frame, 'LmuCarIdxPenalties', this.latest.carIdxPenalties);
    // LMU only, and only while its UI websocket is answering. The kind, as a
    // code; the count above says nothing about which penalty it is.
    copyNumberArray(
      frame,
      'LmuCarIdxPenaltyKind',
      this.latest.carIdxPenaltyKind
    );
    copyNumberArray(
      frame,
      'LmuCarIdxPenaltySeconds',
      this.latest.carIdxPenaltySeconds
    );
    // LMU only: the sim's per-car finished / DNF / DQ.
    copyNumberArray(
      frame,
      'LmuCarIdxFinishStatus',
      this.latest.carIdxFinishStatus
    );
    copyNumberArray(frame, 'LmuCarIdxPitState', this.latest.carIdxPitState);
    this.latest.penaltySeconds =
      numberValue(frame, 'LmuPenaltySeconds') ?? undefined;
    copyBooleanArray(frame, 'CarIdxP2P_Status', this.latest.carIdxP2PStatus);
    copyNumberArray(frame, 'CarIdxP2P_Count', this.latest.carIdxP2PCount);
    this.latest.sessionUniqueId = sessionUniqueId;
    this.latest.sessionTime = sessionTime;
    this.latest.sessionState = sessionState;
    this.latest.sessionNum = sessionNum;
    copyNumberArray(
      frame,
      'LeagueSimCarIdxClassPosition',
      this.simClassPositions
    );
    if (this.simClassPositions.length > 0)
      this.latest.carIdxSimClassPosition = this.simClassPositions;
    else if (this.latest.carIdxSimClassPosition)
      delete this.latest.carIdxSimClassPosition;
    copyNumberArray(frame, 'LeagueSimCarIdxPosition', this.simPositions);
    if (this.simPositions.length > 0)
      this.latest.carIdxSimPosition = this.simPositions;
    else if (this.latest.carIdxSimPosition)
      delete this.latest.carIdxSimPosition;
    this.raceFinish.update(
      this.latest,
      frame.CarIdxLapCompleted?.value,
      this.session,
      this.simPositions.length > 0 ? this.simPositions : undefined
    );
    if (this.raceFinish.timings.length > 0)
      this.latest.finalRaceTiming = this.raceFinish.timings;
    this.updateLiveClassPositions(frame, sessionNum, sessionState);
    const carIdxOnPitRoad = this.latest.carIdxOnPitRoad;
    const carIdxLap = this.latest.carIdxLap;
    const carIdxTrackSurface = this.latest.carIdxTrackSurface;
    const maxLength = Math.max(
      carIdxOnPitRoad.length,
      carIdxLap.length,
      carIdxTrackSurface.length
    );
    this.latest.lastPitLap.length = maxLength;
    this.latest.firstObservedLap.length = maxLength;
    this.latest.previousCarTrackSurface.length = maxLength;
    this.actualTrackSurface.length = maxLength;
    for (let carIdx = 0; carIdx < maxLength; carIdx += 1) {
      const lap = carIdxLap[carIdx];
      const surface = carIdxTrackSurface[carIdx] ?? -1;
      if (
        surface > TrackLocation.NotInWorld &&
        this.latest.firstObservedLap[carIdx] === undefined &&
        lap >= 0
      ) {
        this.latest.firstObservedLap[carIdx] = lap;
      }
      if (carIdxOnPitRoad[carIdx]) {
        this.latest.lastPitLap[carIdx] = lap;
      }
      if (
        surface >= 0 &&
        sessionState < SessionState.Checkered &&
        this.actualTrackSurface[carIdx] !== surface
      ) {
        this.latest.previousCarTrackSurface[carIdx] =
          this.actualTrackSurface[carIdx];
        this.actualTrackSurface[carIdx] = surface;
      }
    }

    this.latest.focusCarIdx = focusCarIdx;
    this.latest.sessionNum = sessionNum;
    this.latest.version += 1;
  }

  onLifecycle(event: SessionLifecycleEvent): void {
    if (event.type === 'enter') {
      this.enabled = !event.replay;
      if (event.replay) this.reset(null);
      return;
    }
    this.reset(null);
  }

  snapshot(): StandingsSnapshot {
    return this.latest;
  }

  private reset(sessionNum: number | null): void {
    this.raceFinish.reset();
    delete this.latest.finalRaceTiming;
    const version = this.latest.version + 1;
    this.lastUpdateTime = null;
    this.actualTrackSurface.length = 0;
    this.activeClassIds.length = 0;
    this.classBuffers.forEach((buffer) => {
      buffer.length = 0;
    });
    this.effectiveProgress.length = 0;
    this.lastProgress.length = 0;
    this.livePreviousSurface.length = 0;
    this.checkeredLapSnapshot.length = 0;
    this.checkeredSnapshotActive = false;
    this.p1CarIdx = null;
    this.p1LapAtCheckered = null;
    this.resultsSessionKey = null;
    this.resultClassPosition.length = 0;
    this.resultLapsComplete.length = 0;
    this.latest.focusCarIdx = null;
    this.latest.sessionNum = sessionNum;
    this.latest.carIdxF2Time.length = 0;
    this.latest.carIdxPosition.length = 0;
    this.latest.carIdxClassPosition.length = 0;
    this.simPositions.length = 0;
    this.simClassPositions.length = 0;
    delete this.latest.carIdxSimClassPosition;
    delete this.latest.carIdxSimPosition;
    this.latest.carIdxBestLapTime.length = 0;
    this.latest.carIdxLastLapTime.length = 0;
    this.latest.carIdxEstTime.length = 0;
    this.latest.carIdxOnPitRoad.length = 0;
    this.latest.carIdxLap.length = 0;
    this.latest.carIdxLapCompleted.length = 0;
    this.latest.carIdxLapDistPct.length = 0;
    this.latest.carIdxTrackSurface.length = 0;
    this.latest.carIdxTireCompound.length = 0;
    this.latest.carIdxSessionFlags.length = 0;
    this.latest.carIdxWheelCompounds.length = 0;
    this.latest.carIdxTrackLimitsPoints.length = 0;
    this.latest.carIdxEnergyRemaining.length = 0;
    this.latest.carIdxPenalties.length = 0;
    this.latest.carIdxPenaltyKind.length = 0;
    this.latest.carIdxPenaltySeconds.length = 0;
    this.latest.carIdxFinishStatus.length = 0;
    this.latest.carIdxPitState.length = 0;
    this.latest.penaltySeconds = undefined;
    this.latest.trackLimitsPointsMax = 0;
    this.latest.carIdxP2PStatus.length = 0;
    this.latest.carIdxP2PCount.length = 0;
    this.latest.sessionUniqueId = 0;
    this.latest.sessionTime = 0;
    this.latest.sessionState = 0;
    this.latest.lastPitLap.length = 0;
    this.latest.firstObservedLap.length = 0;
    this.latest.previousCarTrackSurface.length = 0;
    this.latest.liveClassPosition.length = 0;
    this.latest.version = version;
  }

  private emptySnapshot(): StandingsSnapshot {
    return {
      focusCarIdx: null,
      sessionNum: null,
      carIdxF2Time: [],
      carIdxPosition: [],
      carIdxClassPosition: [],
      carIdxBestLapTime: [],
      carIdxLastLapTime: [],
      carIdxEstTime: [],
      carIdxOnPitRoad: [],
      carIdxLap: [],
      carIdxLapCompleted: [],
      carIdxLapDistPct: [],
      carIdxTrackSurface: [],
      carIdxTireCompound: [],
      carIdxSessionFlags: [],
      carIdxWheelCompounds: [],
      carIdxTrackLimitsPoints: [],
      carIdxEnergyRemaining: [],
      carIdxPenalties: [],
      carIdxPenaltyKind: [],
      carIdxPenaltySeconds: [],
      carIdxFinishStatus: [],
      carIdxPitState: [],
      penaltySeconds: undefined,
      trackLimitsPointsMax: 0,
      carIdxP2PStatus: [],
      carIdxP2PCount: [],
      sessionUniqueId: 0,
      sessionTime: 0,
      sessionState: 0,
      lastPitLap: [],
      firstObservedLap: [],
      previousCarTrackSurface: [],
      liveClassPosition: [],
      version: 0,
    };
  }

  private updateLiveClassPositions(
    frame: Telemetry,
    sessionNum: number | null,
    sessionState: number
  ): void {
    const target = this.latest.liveClassPosition;
    target.length = 0;
    const session = this.session?.SessionInfo?.Sessions?.find(
      (entry) => entry.SessionNum === sessionNum
    );
    if (
      session?.SessionType !== 'Race' ||
      (sessionState !== SessionState.Racing &&
        sessionState !== SessionState.Checkered)
    ) {
      return;
    }
    const resultsKey = `${this.latest.sessionUniqueId}:${sessionNum}`;
    if (this.resultsSessionKey !== resultsKey) {
      this.resultsSessionKey = resultsKey;
      this.resultClassPosition.length = 0;
      this.resultLapsComplete.length = 0;
      this.p1CarIdx = session.LeagueSimLeaderCarIdx ?? null;
      for (const result of session.ResultsPositions ?? []) {
        this.resultClassPosition[result.CarIdx] = result.ClassPosition;
        this.resultLapsComplete[result.CarIdx] = result.LapsComplete;
        if (
          result.Position === 1 &&
          session.LeagueSimLeaderCarIdx === undefined
        )
          this.p1CarIdx = result.CarIdx;
      }
    }

    const laps = frame.CarIdxLapCompleted?.value;
    const distances = frame.CarIdxLapDistPct?.value;
    const classes = frame.CarIdxClass?.value;
    const surfaces = frame.CarIdxTrackSurface?.value;
    if (
      !Array.isArray(laps) ||
      !Array.isArray(distances) ||
      !Array.isArray(classes)
    )
      return;
    const paceCarIdx = this.session?.DriverInfo?.PaceCarIdx ?? -1;
    const p1Lap =
      this.p1CarIdx === null ? null : Number(laps[this.p1CarIdx] ?? 0);
    if (sessionState !== SessionState.Checkered) {
      this.checkeredSnapshotActive = false;
      this.p1LapAtCheckered = null;
    } else if (this.p1LapAtCheckered === null) {
      this.p1LapAtCheckered = p1Lap;
    } else if (
      !this.checkeredSnapshotActive &&
      p1Lap !== null &&
      p1Lap > this.p1LapAtCheckered
    ) {
      this.checkeredLapSnapshot.length = laps.length;
      for (let carIdx = 0; carIdx < laps.length; carIdx += 1)
        this.checkeredLapSnapshot[carIdx] = Number(laps[carIdx] ?? 0);
      if (this.p1CarIdx !== null) {
        this.checkeredLapSnapshot[this.p1CarIdx] =
          (this.checkeredLapSnapshot[this.p1CarIdx] ?? 0) - 1;
      }
      this.checkeredSnapshotActive = true;
    }
    this.activeClassIds.length = 0;
    this.classBuffers.forEach((buffer) => {
      buffer.length = 0;
    });
    for (let carIdx = 0; carIdx < laps.length; carIdx += 1) {
      if (carIdx === paceCarIdx) continue;
      const classId = Number(classes[carIdx] ?? -1);
      const distance = Number(distances[carIdx] ?? 0);
      const surface = Number(surfaces?.[carIdx] ?? TrackLocation.OnTrack);
      const previousSurface = this.livePreviousSurface[carIdx];
      const isTow =
        surface === TrackLocation.InPitStall &&
        previousSurface !== undefined &&
        previousSurface !== TrackLocation.ApproachingPits;
      if (surface !== previousSurface)
        this.livePreviousSurface[carIdx] = surface;
      const rawProgress = Number(laps[carIdx] ?? 0) + distance;
      if (isTow) {
        this.effectiveProgress[carIdx] =
          this.lastProgress[carIdx] ?? rawProgress;
      } else {
        this.lastProgress[carIdx] = rawProgress;
        this.effectiveProgress[carIdx] = rawProgress;
      }
      // Tracked above while hidden too: a car a league shows again must not be
      // judged towed, or held at old progress, from before it was hidden.
      if (this.leagueHiddenCarIdxs.has(carIdx)) continue;
      let drivers = this.classBuffers.get(classId);
      if (!drivers) {
        drivers = [];
        this.classBuffers.set(classId, drivers);
      }
      if (drivers.length === 0) this.activeClassIds.push(classId);
      drivers.push(carIdx);
    }
    if (this.activeClassIds.length === 1 && this.activeClassIds[0] === -1)
      return;

    this.sortLaps = laps;
    this.sortSessionState = sessionState;
    for (const classId of this.activeClassIds) {
      const drivers = this.classBuffers.get(classId);
      if (!drivers) continue;
      drivers.sort(this.compareDrivers);
      for (let index = 0; index < drivers.length; index += 1) {
        target[drivers[index]] = index + 1;
      }
    }
  }

  private readonly compareDrivers = (a: number, b: number): number => {
    const aLap = Number(this.sortLaps[a] ?? -1);
    const bLap = Number(this.sortLaps[b] ?? -1);
    const aCompleted = aLap === -1 ? (this.resultLapsComplete[a] ?? -1) : aLap;
    const bCompleted = bLap === -1 ? (this.resultLapsComplete[b] ?? -1) : bLap;
    if (aCompleted !== bCompleted) return bCompleted - aCompleted;
    if (
      this.sortSessionState === SessionState.Checkered &&
      this.checkeredSnapshotActive
    ) {
      const aFinished = aCompleted > (this.checkeredLapSnapshot[a] ?? 0);
      const bFinished = bCompleted > (this.checkeredLapSnapshot[b] ?? 0);
      if (aFinished !== bFinished) return aFinished ? 1 : -1;
      if (aFinished) {
        const aPosition =
          this.resultClassPosition[a] ?? Number.MAX_SAFE_INTEGER;
        const bPosition =
          this.resultClassPosition[b] ?? Number.MAX_SAFE_INTEGER;
        return aPosition - bPosition;
      }
    }
    return this.effectiveProgress[b] - this.effectiveProgress[a];
  };
}
