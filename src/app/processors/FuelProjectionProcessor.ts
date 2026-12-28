import { isGreenFlag } from '../../shared/fuel/lapValidity';
import {
  hasTimeLimit,
  isPreGreen,
  raceStartTimeRemaining,
} from '../../shared/fuel/raceDistance';
import { SessionState } from '../../types/irSdk/enums';
import type {
  Driver,
  FuelLapData,
  FuelProjectionSnapshot,
  Session,
  SessionLifecycleEvent,
  Telemetry,
} from '@irdashies/types';
import {
  FuelProjectionEngine,
  type FuelEngineCommand,
} from '@irdashies/shared';
import type { TelemetryProcessor } from './TelemetryProcessor';

const MAX_LAP_HISTORY = 50;
const CLASS_PACE_HISTORY = 5;
const CLASS_PACE_OUTLIER_SECONDS = 2;

export interface FuelProjectionPersistence {
  lapCompleted(lap: FuelLapData): void;
  saveLap(lap: FuelLapData): void;
}

export interface FuelProjectionSeed {
  laps: readonly FuelLapData[];
  lapStart: { lastLap: number; lapStartFuel: number; lapCrossingTime: number };
}

export interface FuelProjectionProcessorOptions {
  /** Completed laps preceding the first frame of a recorded clip, newest first. */
  initialFuel?: FuelProjectionSeed;
  persistence?: FuelProjectionPersistence;
  persistLaps?: boolean;
  clock?: () => number;
  sourceReplay?: boolean;
}

const noPersistence: FuelProjectionPersistence = {
  lapCompleted: () => undefined,
  saveLap: () => undefined,
};

const value = (
  frame: Telemetry,
  key: keyof Telemetry,
  fallback = 0
): number => {
  const candidate = frame[key]?.value?.[0];
  return typeof candidate === 'number' ? candidate : fallback;
};

const booleanValue = (frame: Telemetry, key: keyof Telemetry): boolean => {
  const candidate = frame[key]?.value?.[0];
  return candidate === true || candidate === 1;
};

const values = (frame: Telemetry, key: keyof Telemetry): readonly number[] => {
  const candidates = frame[key]?.value;
  return Array.isArray(candidates)
    ? candidates.map((candidate) =>
        typeof candidate === 'number' && Number.isFinite(candidate)
          ? candidate
          : 0
      )
    : [];
};

export class FuelProjectionProcessor implements TelemetryProcessor<FuelProjectionSnapshot> {
  readonly channel = 'fuel.projection';
  readonly tickRateHz = 5;

  private clockMilliseconds = 0;
  private readonly engine: FuelProjectionEngine;
  private readonly laps: FuelLapData[] = [];
  private initialFuel?: FuelProjectionSeed;
  private readonly persistence: FuelProjectionPersistence;
  private readonly persistLaps: boolean;
  private lastCommands: readonly FuelEngineCommand[] = [];
  private readonly classLapTimes = new Map<number, number[]>();
  private lastLapTimesByCarIdx: number[] = [];
  private aggregationEnabled = true;
  private session?: Session;
  private sourceReplay: boolean;
  private latest: FuelProjectionSnapshot;

  constructor(options: FuelProjectionProcessorOptions = {}) {
    this.initialFuel = options.initialFuel;
    this.persistence = options.persistence ?? noPersistence;
    this.persistLaps = options.persistLaps ?? false;
    this.sourceReplay = options.sourceReplay ?? false;
    this.engine = new FuelProjectionEngine(
      { now: options.clock ?? (() => this.clockMilliseconds) },
      { debug: () => undefined }
    );
    this.latest = this.emptySnapshot();
  }

  init(session: Session): void {
    this.session = session;
  }

  setSourceReplay(replay: boolean): void {
    this.sourceReplay = replay;
    this.latest = { ...this.latest, isReplay: replay };
  }

  onFrame(frame: Telemetry): void {
    if (!this.aggregationEnabled) return;
    const sessionTime = value(frame, 'SessionTime');
    this.clockMilliseconds = Math.round(sessionTime * 1000);
    const fuelLevel = value(frame, 'FuelLevel');
    const lap = value(frame, 'Lap');
    const lapDistPct = value(frame, 'LapDistPct');
    const sessionNum = value(frame, 'SessionNum');
    if (this.initialFuel) {
      const { laps, lapStart } = this.initialFuel;
      // A refuel before the clip started makes this partial lap unusable.
      if (
        lapStart.lastLap === lap &&
        lapStart.lapCrossingTime <= sessionTime &&
        lapStart.lapStartFuel >= fuelLevel
      ) {
        this.engine.reset({ ...lapStart, lastLapDistPct: lapDistPct });
      } else {
        this.engine.discardPartialLap();
      }
      for (const completed of laps) {
        if (completed.sessionNum === sessionNum && completed.lapNumber < lap)
          this.laps.push(completed);
        if (this.laps.length >= MAX_LAP_HISTORY) break;
      }
      this.initialFuel = undefined;
    }
    const sessionInfo = this.session?.SessionInfo?.Sessions?.find(
      (candidate) => candidate.SessionNum === sessionNum
    );
    const driverInfo = this.session?.DriverInfo;
    const maxFuel = driverInfo?.DriverCarFuelMaxLtr;
    const maxFuelPct = driverInfo?.DriverCarMaxFuelPct;
    // The pit-menu flag is the capability source; fuel-only cars can still
    // expose a positive REST maxVirtualEnergy.
    const hasVirtualEnergyBudget = booleanValue(
      frame,
      'LmuRefuelTargetIsVirtualEnergy'
    );
    const veFraction = frame.LmuVirtualEnergy?.value?.[0];
    const virtualEnergyPct =
      typeof veFraction === 'number' &&
      Number.isFinite(veFraction) &&
      veFraction >= 0 &&
      veFraction <= 1
        ? veFraction * 100
        : undefined;
    this.updateClassLapTimes(frame);
    const raceProjection = this.calculateRaceProjection(
      frame,
      sessionInfo?.SessionType,
      sessionInfo?.SessionLaps
    );
    const commands = this.engine.onFrame(
      {
        fuelLevel,
        lap,
        lapDistPct,
        onPitRoad: booleanValue(frame, 'OnPitRoad'),
        playerCarTowTime: value(frame, 'PlayerCarTowTime'),
        sessionFlags: value(frame, 'SessionFlags'),
        sessionNum,
        sessionTime,
        virtualEnergy: virtualEnergyPct,
      },
      { getRecentLaps: (count) => this.laps.slice(0, count) },
      { persistLaps: this.persistLaps }
    );
    this.lastCommands = commands;
    this.execute(commands);

    const engine = this.engine.snapshot();
    const currentLapUsage =
      engine.lapStartFuel > 0
        ? Math.max(0, engine.lapStartFuel - fuelLevel)
        : 0;
    const validLaps = this.laps.filter((completed) => completed.isValidForCalc);
    const average = validLaps.length
      ? validLaps.reduce((sum, completed) => sum + completed.fuelUsed, 0) /
        validLaps.length
      : 0;
    this.latest = {
      isReplay: this.sourceReplay,
      fuelLevel,
      fuelLevelPct: value(frame, 'FuelLevelPct'),
      currentLap: lap,
      lapDistPct,
      currentLapUsage,
      projectedLapUsage: this.engine.project({
        avgConsumption: average,
        currentFuel: fuelLevel,
        currentLapUsage,
        lap,
        lapDistPct,
        lapStartFuel: engine.lapStartFuel,
        lastLapUsage: this.laps[0]?.fuelUsed ?? 0,
        qualifyConsumption: null,
      }),
      lastLapUsage: this.laps[0]?.fuelUsed ?? 0,
      sessionLapsRemain: value(frame, 'SessionLapsRemain'),
      sessionTimeRemain: value(frame, 'SessionTimeRemain'),
      sessionTimeTotal: value(frame, 'SessionTimeTotal'),
      sessionFlags: value(frame, 'SessionFlags'),
      sessionState: value(frame, 'SessionState'),
      sessionNum,
      sessionLaps: sessionInfo?.SessionLaps ?? 0,
      calculatedTotalRaceLaps: raceProjection.totalRaceLaps,
      estimatedLapsRemaining: raceProjection.lapsRemaining,
      hasValidRaceEstimate: raceProjection.hasValidEstimate,
      isFixedLapRace: raceProjection.isFixedLapRace,
      sessionType: sessionInfo?.SessionType,
      isOnTrack: booleanValue(frame, 'IsOnTrack'),
      trackId:
        this.session?.WeekendInfo?.TrackName ??
        this.session?.WeekendInfo?.TrackID,
      carName: this.driver(driverInfo?.DriverCarIdx ?? -1)?.CarPath,
      fuelTankCapacity:
        maxFuel !== undefined && maxFuelPct !== undefined
          ? maxFuel * maxFuelPct
          : maxFuel,
      completedLaps: this.laps,
      engine,
      virtualEnergyPct,
      maxVirtualEnergy: hasVirtualEnergyBudget ? 100 : undefined,
      fuelRatio: this.session?.LmuRest?.fuelRatio,
      currentLapVirtualEnergyUsage:
        engine.lapStartVirtualEnergy > 0 && virtualEnergyPct !== undefined
          ? Math.max(
              0,
              engine.lapStartVirtualEnergy +
                engine.accumulatedEnergyRefill -
                virtualEnergyPct
            )
          : undefined,
      lastLapVirtualEnergyUsage: this.laps[0]?.virtualEnergyUsed,
    };
  }

  onLifecycle(event: SessionLifecycleEvent): void {
    if (event.type === 'enter') {
      this.reset();
      this.aggregationEnabled = !event.replay;
      return;
    }
    if (event.type === 'sessionNumChange') {
      this.reset({ preserveCompletedLaps: true });
      return;
    }
    this.reset();
    this.session = undefined;
    this.aggregationEnabled = false;
  }

  snapshot(): FuelProjectionSnapshot {
    return this.latest;
  }

  pause(): void {
    this.engine.discardPartialLap();
  }

  validationSnapshot(): {
    commands: readonly FuelEngineCommand[];
    state: ReturnType<FuelProjectionEngine['snapshot']>;
  } {
    return { commands: this.lastCommands, state: this.engine.snapshot() };
  }

  private execute(commands: readonly FuelEngineCommand[]): void {
    for (const command of commands) {
      if (command.type === 'lapCompleted') {
        this.laps.unshift(command.lap);
        if (this.laps.length > MAX_LAP_HISTORY) this.laps.pop();
        this.persistence.lapCompleted(command.lap);
      } else {
        this.persistence.saveLap(command.lap);
      }
    }
  }

  private reset(
    { preserveCompletedLaps }: { preserveCompletedLaps: boolean } = {
      preserveCompletedLaps: false,
    }
  ): void {
    this.engine.reset();
    this.lastCommands = [];
    this.classLapTimes.clear();
    this.lastLapTimesByCarIdx = [];
    if (!preserveCompletedLaps) this.laps.length = 0;
    this.latest = this.emptySnapshot();
  }

  private emptySnapshot(): FuelProjectionSnapshot {
    return {
      isReplay: this.sourceReplay,
      fuelLevel: 0,
      fuelLevelPct: 0,
      currentLap: 0,
      lapDistPct: 0,
      currentLapUsage: 0,
      projectedLapUsage: 0,
      lastLapUsage: 0,
      sessionLapsRemain: 0,
      sessionTimeRemain: 0,
      sessionTimeTotal: 0,
      sessionFlags: 0,
      sessionState: 0,
      sessionNum: 0,
      sessionLaps: 0,
      calculatedTotalRaceLaps: 0,
      estimatedLapsRemaining: 0,
      hasValidRaceEstimate: false,
      isFixedLapRace: false,
      isOnTrack: false,
      completedLaps: this.laps,
      engine: this.engine.snapshot(),
    };
  }

  private calculateRaceProjection(
    frame: Telemetry,
    sessionType?: string,
    sessionLaps?: string
  ): {
    totalRaceLaps: number;
    lapsRemaining: number;
    hasValidEstimate: boolean;
    isFixedLapRace: boolean;
  } {
    const state = value(frame, 'SessionState');
    const rawTimeRemaining = value(frame, 'SessionTimeRemain');
    const beforeStart = isPreGreen(state);
    const timeRemaining =
      raceStartTimeRemaining(
        sessionType,
        state,
        value(frame, 'Lap'),
        rawTimeRemaining,
        value(frame, 'SessionTimeTotal')
      ) ?? rawTimeRemaining;
    const isFixedLapRace = !hasTimeLimit(timeRemaining);
    const emptyProjection = {
      totalRaceLaps: 0,
      lapsRemaining: 0,
      hasValidEstimate: false,
      isFixedLapRace,
    };
    if (sessionType !== 'Race') return emptyProjection;

    const driverCarIdx = this.session?.DriverInfo?.DriverCarIdx ?? 0;
    const cameraCarIdx = value(frame, 'CamCarIdx', -1);
    const playerCarIdx = cameraCarIdx >= 0 ? cameraCarIdx : driverCarIdx;
    const carLaps = values(frame, 'CarIdxLap');
    const positions = values(
      frame,
      frame.LeagueSimCarIdxPosition
        ? 'LeagueSimCarIdxPosition'
        : 'CarIdxPosition'
    );
    const lapDistances = values(frame, 'CarIdxLapDistPct');
    const playerLap = carLaps[playerCarIdx] ?? value(frame, 'Lap');
    let leaderCarIdx = -1;
    for (let index = 0; index < positions.length; index++) {
      if (positions[index] === 1) {
        leaderCarIdx = index;
        break;
      }
    }
    const paceCarIdx = leaderCarIdx >= 0 ? leaderCarIdx : playerCarIdx;
    const leaderClassEstimate = this.driver(paceCarIdx)?.CarClassEstLapTime;
    const playerClassEstimate = this.driver(playerCarIdx)?.CarClassEstLapTime;
    const bestLapTimes = values(frame, 'CarIdxBestLapTime');
    const leaderLapTime =
      this.classPace(paceCarIdx) ??
      (leaderClassEstimate && leaderClassEstimate > 1
        ? leaderClassEstimate
        : (bestLapTimes[paceCarIdx] ?? 0));
    const playerLapTime =
      this.classPace(playerCarIdx) ??
      (playerClassEstimate && playerClassEstimate > 1
        ? playerClassEstimate
        : (bestLapTimes[playerCarIdx] ?? 0));
    const configuredLaps = Number.parseInt(sessionLaps ?? '0', 10) || 0;

    if (state >= SessionState.Checkered) {
      return {
        totalRaceLaps: playerLap,
        lapsRemaining: 0,
        hasValidEstimate: true,
        isFixedLapRace,
      };
    }
    if (isFixedLapRace) {
      let totalRaceLaps = configuredLaps;
      const leaderLap = carLaps[leaderCarIdx] ?? 0;
      const leaderDistance = lapDistances[leaderCarIdx] ?? 0;
      const playerDistance = value(frame, 'LapDistPct');
      if (!beforeStart && playerLap > 0 && leaderLap > 0) {
        const distanceBehind =
          leaderLap + leaderDistance - (playerLap + playerDistance);
        if (distanceBehind > 0) totalRaceLaps -= Math.floor(distanceBehind);
      }
      const playerProgress =
        beforeStart || playerLap <= 0
          ? 0
          : playerLap - 1 + Math.max(0, playerDistance);
      return {
        totalRaceLaps,
        lapsRemaining: Math.max(0, totalRaceLaps - playerProgress),
        hasValidEstimate: configuredLaps > 0,
        isFixedLapRace,
      };
    }
    if (leaderLapTime < 10 || playerLapTime < 10) return emptyProjection;

    const leaderLap = carLaps[leaderCarIdx] ?? playerLap;
    const leaderDistance = lapDistances[paceCarIdx] ?? 0;
    const playerDistance =
      lapDistances[playerCarIdx] ?? value(frame, 'LapDistPct');
    const leaderProgress =
      beforeStart || leaderLap <= 0 ? 0 : leaderLap - 1 + leaderDistance;
    const playerProgress =
      beforeStart || playerLap <= 0 ? 0 : playerLap - 1 + playerDistance;
    const leaderProgressAtTimeLimit =
      leaderProgress + timeRemaining / leaderLapTime;
    const leaderFinishProgress = Math.ceil(leaderProgressAtTimeLimit);
    const timeUntilLeaderFinishes =
      (leaderFinishProgress - leaderProgress) * leaderLapTime;
    let playerFinishProgress = Math.ceil(
      playerProgress + timeUntilLeaderFinishes / playerLapTime
    );
    if (configuredLaps > 0) {
      playerFinishProgress = Math.min(playerFinishProgress, configuredLaps);
    }
    return {
      totalRaceLaps: playerFinishProgress,
      lapsRemaining: Math.max(0, playerFinishProgress - playerProgress),
      hasValidEstimate: true,
      isFixedLapRace,
    };
  }

  private updateClassLapTimes(frame: Telemetry): void {
    const lapTimes = values(frame, 'CarIdxLastLapTime');
    if (lapTimes.length === 0 || !isGreenFlag(value(frame, 'SessionFlags'))) {
      return;
    }
    const classPositions = values(
      frame,
      frame.LeagueSimCarIdxClassPosition
        ? 'LeagueSimCarIdxClassPosition'
        : 'CarIdxClassPosition'
    );
    lapTimes.forEach((lapTime, carIdx) => {
      const previous = this.lastLapTimesByCarIdx[carIdx];
      this.lastLapTimesByCarIdx[carIdx] = lapTime;
      if (
        lapTime < 10 ||
        lapTime === previous ||
        classPositions[carIdx] !== 1
      ) {
        return;
      }
      const classId = this.simClassId(carIdx);
      if (classId === undefined) return;
      const history = [
        ...(this.classLapTimes.get(classId) ?? []),
        lapTime,
      ].slice(-CLASS_PACE_HISTORY);
      this.classLapTimes.set(classId, history);
    });
  }

  private driver(carIdx: number): Driver | undefined {
    const info = this.session?.DriverInfo;
    return (
      info?.Drivers?.find((driver) => driver.CarIdx === carIdx) ??
      info?.LeagueHiddenDrivers?.find((driver) => driver.CarIdx === carIdx)
    );
  }

  private simClassId(carIdx: number): number | undefined {
    const driver = this.driver(carIdx);
    return driver ? (driver.SimCarClassID ?? driver.CarClassID) : undefined;
  }

  private classPace(carIdx: number): number | undefined {
    const classId = this.simClassId(carIdx);
    if (classId === undefined) return undefined;
    const history = this.classLapTimes.get(classId) ?? [];
    if (history.length === 0) return undefined;
    const fastest = Math.min(...history);
    const valid = history.filter(
      (lapTime) => lapTime <= fastest + CLASS_PACE_OUTLIER_SECONDS
    );
    return valid.reduce((sum, lapTime) => sum + lapTime, 0) / valid.length;
  }
}
