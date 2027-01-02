import { classifySessionDrivers } from './classifySessionDrivers';
import { nonnegativeCarReading, wheelCompoundsFor } from './carReadings';
import { SessionResults, Driver, TrackLocation } from '@irdashies/types';
import type { LmuDriverRating } from '@irdashies/types';
import {
  lmuFinishStateFromCode,
  lmuPenaltyBadge,
  lmuPitRequested,
  type LmuFinishState,
  type LmuPenaltyKind,
} from '@irdashies/types';
import {
  calculateIRatingGain,
  RaceResult,
  CalculationResult,
} from '@irdashies/utils/iratingGain';
import {
  calculateDriverRankGain,
  driverRankVisualScore,
} from '@irdashies/utils/driverRankGain';
import { GlobalFlags } from '@irdashies/types';
import { useReferenceLapStore } from '@irdashies/context';
import {
  calculateClassEstimatedGap,
  calculateReferenceGap,
  getStats,
} from './relativeGapHelpers';

export type LastTimeState = 'session-fastest' | 'personal-best' | undefined;

export interface Gap {
  value: number | undefined;
  laps: number;
}

export interface Standings {
  carIdx: number;
  position?: number;
  classPosition?: number;
  lap?: number;
  lappedState?: 'ahead' | 'behind' | 'same';
  delta?: number;
  gap?: Gap;
  interval?: number | Gap;
  isPlayer: boolean;
  driver: {
    name: string;
    carNum: string;
    license: string;
    rating: number;
    flairId?: number;
    /** Set only when the running sim is LMU; see Driver.LmuRating. */
    lmuRating?: LmuDriverRating;
    teamName?: string;
    /**
     * Whether the sim drives this entry rather than a person.
     *
     * Undefined where the sim does not say, which is not the same as false:
     * the badge only names an AI when the sim has stated it is one.
     */
    isAI?: boolean;
  };
  fastestTime: number;
  hasFastestTime: boolean;
  lastTime: number;
  lastTimeState?: LastTimeState;
  onPitRoad: boolean;
  tireCompound: number;
  /**
   * LMU's four wheel compounds, FL, FR, RL, RR, or undefined where the sim
   * reports only one per car. -1 for a wheel with no reading.
   */
  wheelCompounds?: number[];
  /**
   * LMU's track-limits penalty points, or undefined where the sim has none.
   * 0 is a clean car; a car with no reading is undefined, not 0.
   */
  trackLimitsPoints?: number;
  /**
   * Virtual energy or fuel remaining, 0..1, or undefined where neither reads.
   * Which of the two it is depends on the car; only one limits it.
   */
  energyRemaining?: number;
  /**
   * The penalty this driver is serving, where it can be told apart.
   *
   * From LMU's UI websocket for any car while it answers. Without it, only the
   * player's own car gets a kind, derived from its pit-stop estimate; every
   * other car has a count and no more. See types/lmu/penalty.ts.
   */
  penaltyKind?: LmuPenaltyKind;
  /**
   * LMU's finish status: a checkered flag once the car has finished, DNF or
   * DQ otherwise. Drawn where the penalty badge is, and in its place.
   */
  finishState?: LmuFinishState;
  /** Seconds a time penalty will add, for the `TIME` kind. */
  penaltySeconds?: number;
  onTrack: boolean;
  carClass: {
    id: number;
    color: number;
    name: string;
    relativeSpeed: number;
    estLapTime: number;
  };
  radioActive?: boolean;
  iratingChange?: number;
  carId?: number;
  lapTimeDeltas?: number[]; // Array of deltas vs player's recent laps, most recent last
  lastPitLap?: number;
  lastLap?: number;
  prevCarTrackSurface?: number;
  carTrackSurface?: number;
  currentSessionType?: string;
  dnf: boolean;
  pitRequested?: boolean;
  repair: boolean;
  penalty: boolean;
  slowdown: boolean;
  relativePct: number;
  positionChange?: number;
}

const calculateDelta = (
  carIdx: number,
  carFastestTime: number,
  carIdxF2Time: number[], // map of car index and race time behind leader
  sessionType: string | undefined,
  leaderFastestTime: number | undefined
): number | undefined => {
  // race delta
  if (sessionType === 'Race') {
    return carIdxF2Time?.[carIdx];
  }

  // non-race delta
  let delta = leaderFastestTime
    ? carFastestTime - leaderFastestTime
    : undefined;

  // if delta is negative, set it to undefined then hide from UI
  if (delta && delta <= 0) delta = undefined;

  return delta;
};

const getLastTimeState = (
  lastTime: number | undefined,
  fastestTime: number | undefined,
  hasFastestTime: boolean
): LastTimeState => {
  if (
    lastTime !== undefined &&
    fastestTime !== undefined &&
    lastTime > 0 &&
    lastTime === fastestTime
  ) {
    return hasFastestTime ? 'session-fastest' : 'personal-best';
  }
  return undefined;
};

/**
 * This method will create the driver standings for the current session
 * It will calculate the delta to the leader
 * It will also determine if the driver has the fastest time
 */
export const lapForProgress = (
  lap: number | undefined,
  lapDistPct: number | undefined
): number => {
  if (!lap) return 1;
  if (lap < 0 && lapDistPct !== undefined && lapDistPct >= 0) return lap + 1;
  return lap;
};

/** The per-car flags a standings row shows, from that car's session flags. */
const carFlagState = (flags = 0) => ({
  dnf: !!(flags & GlobalFlags.Disqualify),
  repair: !!(flags & GlobalFlags.Repair),
  penalty: !!(flags & GlobalFlags.Black),
  slowdown: !!(flags & GlobalFlags.Furled),
});

export const createDriverStandings = (
  session: {
    playerIdx?: number;
    /**
     * The local player's own car, which `penaltySeconds` describes.
     *
     * Not `playerIdx`: that is the focused car, and while spectating it is
     * someone else's, whose penalty the player's pit estimate says nothing
     * about.
     */
    ownCarIdx?: number;
    drivers?: Driver[];
    qualifyingResults?: SessionResults[];
    excludedCarIdxs?: ReadonlySet<number>;
  },
  telemetry: {
    carIdxLastLapTime?: (number | undefined)[];
    carIdxBestLapTime?: (number | undefined)[];
    carIdxF2TimeValue?: number[];
    carIdxOnPitRoadValue?: boolean[];
    carIdxTrackSurfaceValue?: TrackLocation[];
    radioTransmitCarIdx?: number[];
    carIdxTireCompoundValue?: number[];
    /** Flat, four per car at carIdx * 4 + wheel. Empty under iRacing. */
    carIdxWheelCompoundsValue?: number[];
    /** Points per car. -1 is unknown. Empty under iRacing. */
    carIdxTrackLimitsPointsValue?: number[];
    /** 0..1 per car, -1 unavailable. Empty under iRacing. */
    carIdxEnergyRemainingValue?: number[];
    /** Outstanding penalties per car. A count, not a kind. */
    carIdxPenaltiesValue?: number[];
    /**
     * Which penalty each car is serving, as an LMU_PENALTY_CODE. Empty under
     * iRacing, and under LMU when the sim's UI websocket is not answering.
     */
    carIdxPenaltyKindValue?: number[];
    /** Seconds a time penalty will add, per car. Same source as the kind. */
    carIdxPenaltySecondsValue?: number[];
    /** Each car's finish status, as LMU_FINISH_STATUS. Empty under iRacing. */
    carIdxFinishStatusValue?: number[];
    carIdxPitStateValue?: number[];
    /** Seconds the player's next stop spends serving penalties. */
    penaltySeconds?: number;
    isOnTrack?: boolean;
    carIdxSessionFlags?: number[];
  },
  currentSession: {
    resultsPositions?: SessionResults[];
    resultsFastestLap?: {
      CarIdx: number;
      FastestLap: number;
      FastestTime: number;
    }[];
    sessionType?: string;
  },
  lastPitLap: (number | undefined)[],
  lastLap: number[],
  prevCarTrackSurface: (number | undefined)[],
  numLapsToShow?: number,
  lapDeltasVsPlayer?: number[][] // NEW: Pre-calculated deltas from LapTimesStore
): Standings[] => {
  const classification = classifySessionDrivers(
    currentSession,
    session.drivers,
    session.qualifyingResults,
    session.excludedCarIdxs
  );

  // Build a per-class fastest time map for qualifying/practice delta calculations.
  // resultsFastestLap is session-wide only (no class info), so we derive class
  // leaders from results + driver class info instead.
  const classFastestTimeMap = new Map<number, number>();
  classification.forEach(({ driver, result }) => {
    if (!result || result.FastestTime <= 0) return;
    const classId = driver.CarClassID;
    const current = classFastestTimeMap.get(classId);
    if (current === undefined || result.FastestTime < current) {
      classFastestTimeMap.set(classId, result.FastestTime);
    }
  });

  const classFastestCarIdxMap = new Map<number, number>();
  classification.forEach(({ driver, result }) => {
    if (!result || result.FastestTime <= 0) return;
    const classId = driver.CarClassID;
    const classBest = classFastestTimeMap.get(classId);
    if (result.FastestTime === classBest) {
      if (!classFastestCarIdxMap.has(classId)) {
        classFastestCarIdxMap.set(classId, result.CarIdx);
      }
    }
  });

  return Array.from(
    classification.values(),
    ({ driver, result, position, classPosition }): Standings => {
      if (result) {
        const classLeaderFastestTime = classFastestTimeMap.get(
          driver.CarClassID
        );
        const classFastestCarIdx = classFastestCarIdxMap.get(driver.CarClassID);
        const isClassFastest = result.CarIdx === classFastestCarIdx;

        const bestLapTime = telemetry?.carIdxBestLapTime?.[result.CarIdx] ?? 0;
        const computedBestTime =
          bestLapTime > 1 ? bestLapTime : (result.FastestTime ?? -1);

        const lastLapTime = telemetry?.carIdxLastLapTime?.[result.CarIdx] ?? 0;
        const computedLastTime =
          lastLapTime > 1 ? lastLapTime : (result.LastTime ?? -1);

        return {
          carIdx: result.CarIdx,
          position,
          classPosition,
          delta: calculateDelta(
            result.CarIdx,
            result.FastestTime,
            telemetry.carIdxF2TimeValue ?? [],
            currentSession?.sessionType,
            classLeaderFastestTime
          ),
          isPlayer: result.CarIdx === session.playerIdx,
          driver: {
            name: driver.UserName,
            carNum: driver.CarNumber,
            license: driver.LicString,
            rating: driver.IRating,
            flairId: driver.FlairID,
            lmuRating: driver.LmuRating,
            teamName: driver.TeamName,
            isAI: driver.CarIsAIControlled,
          },
          fastestTime: computedBestTime,
          hasFastestTime: isClassFastest,
          lastTime: computedLastTime,
          lastTimeState: getLastTimeState(
            computedLastTime,
            result.FastestTime,
            isClassFastest
          ),
          onPitRoad: telemetry?.carIdxOnPitRoadValue?.[result.CarIdx] ?? false,
          onTrack:
            (telemetry?.carIdxTrackSurfaceValue?.[result.CarIdx] ??
              TrackLocation.NotInWorld) > TrackLocation.NotInWorld,
          tireCompound:
            telemetry?.carIdxTireCompoundValue?.[result.CarIdx] ?? 0,
          wheelCompounds: wheelCompoundsFor(
            telemetry?.carIdxWheelCompoundsValue,
            result.CarIdx
          ),
          trackLimitsPoints: nonnegativeCarReading(
            telemetry?.carIdxTrackLimitsPointsValue,
            result.CarIdx
          ),
          energyRemaining: nonnegativeCarReading(
            telemetry?.carIdxEnergyRemainingValue,
            result.CarIdx
          ),
          penaltyKind: lmuPenaltyBadge(
            telemetry?.carIdxPenaltyKindValue?.[result.CarIdx],
            result.CarIdx === session?.ownCarIdx,
            telemetry?.carIdxPenaltiesValue?.[result.CarIdx],
            telemetry?.penaltySeconds
          ),
          penaltySeconds: telemetry?.carIdxPenaltySecondsValue?.[result.CarIdx],
          finishState: lmuFinishStateFromCode(
            telemetry?.carIdxFinishStatusValue?.[result.CarIdx]
          ),
          carClass: {
            id: driver.CarClassID,
            color: driver.CarClassColor,
            name: driver.CarClassShortName,
            relativeSpeed: driver.CarClassRelSpeed,
            estLapTime: driver.CarClassEstLapTime,
          },
          radioActive: telemetry.radioTransmitCarIdx?.includes(result.CarIdx),
          carId: driver.CarID,
          lapTimeDeltas:
            result.CarIdx === session.playerIdx
              ? undefined // Don't show deltas for player (comparing to themselves)
              : lapDeltasVsPlayer &&
                  lapDeltasVsPlayer[result.CarIdx] &&
                  lapDeltasVsPlayer[result.CarIdx].length > 0
                ? lapDeltasVsPlayer[result.CarIdx].slice(
                    -(numLapsToShow ?? lapDeltasVsPlayer[result.CarIdx].length)
                  ) // Use most recent laps
                : undefined,
          lastPitLap: lastPitLap[result.CarIdx] ?? undefined,
          lastLap: lastLap[result.CarIdx] ?? undefined,
          prevCarTrackSurface: prevCarTrackSurface[result.CarIdx] ?? undefined,
          carTrackSurface:
            telemetry?.carIdxTrackSurfaceValue?.[result.CarIdx] ?? undefined,
          currentSessionType: currentSession.sessionType,
          ...carFlagState(telemetry?.carIdxSessionFlags?.[result.CarIdx]),
          pitRequested: lmuPitRequested(
            telemetry?.carIdxPitStateValue?.[result.CarIdx]
          ),
          relativePct: 0,
        };
      }

      return {
        carIdx: driver.CarIdx,
        position,
        classPosition,
        isPlayer: driver.CarIdx === session.playerIdx,
        driver: {
          name: driver.UserName,
          carNum: driver.CarNumber,
          license: driver.LicString,
          rating: driver.IRating,
          flairId: driver.FlairID,
          lmuRating: driver.LmuRating,
          teamName: driver.TeamName,
          isAI: driver.CarIsAIControlled,
        },
        fastestTime: -1,
        hasFastestTime: false,
        lastTime: -1,
        lastTimeState: undefined as LastTimeState,
        onPitRoad: telemetry?.carIdxOnPitRoadValue?.[driver.CarIdx] ?? false,
        onTrack:
          (telemetry?.carIdxTrackSurfaceValue?.[driver.CarIdx] ??
            TrackLocation.NotInWorld) > TrackLocation.NotInWorld,
        tireCompound: telemetry?.carIdxTireCompoundValue?.[driver.CarIdx] ?? 0,
        wheelCompounds: wheelCompoundsFor(
          telemetry?.carIdxWheelCompoundsValue,
          driver.CarIdx
        ),
        trackLimitsPoints: nonnegativeCarReading(
          telemetry?.carIdxTrackLimitsPointsValue,
          driver.CarIdx
        ),
        energyRemaining: nonnegativeCarReading(
          telemetry?.carIdxEnergyRemainingValue,
          driver.CarIdx
        ),
        penaltyKind: lmuPenaltyBadge(
          telemetry?.carIdxPenaltyKindValue?.[driver.CarIdx],
          driver.CarIdx === session?.ownCarIdx,
          telemetry?.carIdxPenaltiesValue?.[driver.CarIdx],
          telemetry?.penaltySeconds
        ),
        penaltySeconds: telemetry?.carIdxPenaltySecondsValue?.[driver.CarIdx],
        finishState: lmuFinishStateFromCode(
          telemetry?.carIdxFinishStatusValue?.[driver.CarIdx]
        ),
        carClass: {
          id: driver.CarClassID,
          color: driver.CarClassColor,
          name: driver.CarClassShortName,
          relativeSpeed: driver.CarClassRelSpeed,
          estLapTime: driver.CarClassEstLapTime,
        },
        radioActive: telemetry.radioTransmitCarIdx?.includes(driver.CarIdx),
        carId: driver.CarID,
        lapTimeDeltas: undefined,
        lastPitLap: lastPitLap[driver.CarIdx] ?? undefined,
        lastLap: lastLap[driver.CarIdx] ?? undefined,
        prevCarTrackSurface: prevCarTrackSurface[driver.CarIdx] ?? undefined,
        carTrackSurface:
          telemetry?.carIdxTrackSurfaceValue?.[driver.CarIdx] ?? undefined,
        currentSessionType: currentSession.sessionType,
        // A driver without a timed lap yet can still be flagged (practice).
        ...carFlagState(telemetry?.carIdxSessionFlags?.[driver.CarIdx]),
        pitRequested: lmuPitRequested(
          telemetry?.carIdxPitStateValue?.[driver.CarIdx]
        ),
        relativePct: 0,
      };
    }
  );
};

/**
 * This method will group the standings by class and sort them by relative speed.
 *
 * Returns `[classId, drivers][]` with string class IDs to preserve the previous
 * Object.entries-shaped output. Uses a Map internally to avoid hash-map allocation
 * churn on the high-frequency standings memo run.
 */
export const groupStandingsByClass = (
  standings: Standings[]
): [string, Standings[]][] => {
  const groupedByClassId = new Map<number, Standings[]>();
  for (const result of standings) {
    if (!result.carClass) continue;
    const classId = result.carClass.id;
    let bucket = groupedByClassId.get(classId);
    if (!bucket) {
      bucket = [];
      groupedByClassId.set(classId, bucket);
    }
    bucket.push(result);
  }

  const sorted: [string, Standings[]][] = [];
  for (const [classId, drivers] of groupedByClassId) {
    sorted.push([String(classId), drivers]);
  }

  sorted.sort(
    ([, a], [, b]) => b[0].carClass.relativeSpeed - a[0].carClass.relativeSpeed
  );

  return sorted;
};

export const groupStandingsBySpeed = (
  standings: Standings[]
): [string, Standings[]][] => {
  const groupedByClassId = new Map<number, Standings[]>();
  for (const result of standings) {
    if (!result.carClass) continue;
    const classId = result.carClass.id;
    let bucket = groupedByClassId.get(classId);
    if (!bucket) {
      bucket = [];
      groupedByClassId.set(classId, bucket);
    }
    bucket.push(result);
  }

  const getTop2Stats = (drivers: Standings[]) => {
    const validDrivers = drivers
      .filter(
        (d) =>
          d.position !== undefined && //Check for valid position
          ((d.fastestTime !== undefined && d.fastestTime > 0) ||
            (d.lastTime !== undefined && d.lastTime > 0))
      )
      .sort((a, b) => (a.position ?? 999) - (b.position ?? 999))
      .slice(0, 1); // Changed .slice(0,2) to .slice(0,1) to only compare leader of each class

    if (validDrivers.length === 0) {
      return undefined;
    }

    const positions = validDrivers.map((d) => d.position ?? 999);

    return {
      bestPosition: positions[0], // lower is better
    };
  };

  const sorted: [string, Standings[]][] = [];
  for (const [classId, drivers] of groupedByClassId) {
    sorted.push([String(classId), drivers]);
  }

  const statsByClass = new Map(
    sorted.map(([id, drivers]) => [id, getTop2Stats(drivers)])
  );

  sorted.sort(([idA, classA], [idB, classB]) => {
    const statsA = statsByClass.get(idA);
    const statsB = statsByClass.get(idB);

    if (statsA && statsB) {
      if (statsA.bestPosition !== statsB.bestPosition) {
        return statsA.bestPosition - statsB.bestPosition;
      }
    } else if (statsA) {
      return -1;
    } else if (statsB) {
      return 1;
    }
    return classB[0].carClass.relativeSpeed - classA[0].carClass.relativeSpeed;
  });
  return sorted;
};

/**
 * This method will augment the standings with iRating changes
 */
export interface SimRatingField {
  drivers: readonly Driver[];
  classPositions: readonly number[];
}

const augmentStandingsWithSimRating = (
  groupedStandings: [string, Standings[]][],
  { drivers, classPositions }: SimRatingField
): [string, Standings[]][] => {
  const rankOf = (driver: Driver) => classPositions[driver.CarIdx] ?? 0;
  const bySimClass = new Map<number, Driver[]>();
  for (const driver of drivers) {
    if (driver.CarIsPaceCar || driver.IsSpectator) continue;
    const simClassId = driver.SimCarClassID ?? driver.CarClassID;
    const group = bySimClass.get(simClassId) ?? [];
    group.push(driver);
    bySimClass.set(simClassId, group);
  }
  const changes = new Map<number, number>();
  for (const group of bySimClass.values()) {
    const ranked = group
      .filter((driver) => rankOf(driver) > 0)
      .sort((a, b) => rankOf(a) - rankOf(b));
    if (
      ranked.length === 0 ||
      !ranked.every((driver, index) => rankOf(driver) === index + 1)
    )
      continue;
    const unranked = group
      .filter((driver) => !(rankOf(driver) > 0))
      .sort((a, b) => a.CarIdx - b.CarIdx);
    const results: RaceResult<number>[] = [
      ...ranked.map((driver, index) => ({
        driver: driver.CarIdx,
        finishRank: index + 1,
        startIRating: driver.IRating,
        started: true,
      })),
      ...unranked.map((driver, index) => ({
        driver: driver.CarIdx,
        finishRank: ranked.length + index + 1,
        startIRating: driver.IRating,
        started: false,
      })),
    ];
    for (const result of calculateIRatingGain(results)) {
      changes.set(result.raceResult.driver, result.iratingChange);
    }
  }
  return groupedStandings.map(([classId, classStandings]) => [
    classId,
    classStandings.map((driverStanding) => ({
      ...driverStanding,
      iratingChange: changes.get(driverStanding.carIdx),
    })),
  ]);
};

/**
 * True when this grid carries estimated LMU Driver Rank data to estimate the
 * race's DR change against. Switches the column from iRating to the local
 * estimate for LMU sessions.
 */
export const standingsHaveLmuDriverRanks = (
  groupedStandings: [string, Standings[]][]
): boolean =>
  groupedStandings.some(([, classStandings]) =>
    classStandings.some(
      (standing) =>
        !!standing.driver?.lmuRating?.driverRank &&
        standing.driver.lmuRating.driverProgress !== undefined
    )
  );

/**
 * Approximate LMU Driver Rank change for the current class positions, using
 * the same doX-style Elo expectation as the SimHub overlay. Written into
 * `iratingChange` so the existing Standings/Relative column shows it, with a
 * `%` suffix added by the widgets.
 */
export const augmentStandingsWithDriverRankGain = (
  groupedStandings: [string, Standings[]][],
  qualifyingResults?: SessionResults[]
): [string, Standings[]][] => {
  const qualiByCarIdx = new Map<number, number>();
  qualifyingResults?.forEach((result) => {
    qualiByCarIdx.set(result.CarIdx, result.ClassPosition + 1);
  });

  return groupedStandings.map(([classId, classStandings]) => {
    const inputs = classStandings.flatMap((standing) => {
      if (!standing.classPosition) return [];
      const rating = standing.driver?.lmuRating;
      const visual = driverRankVisualScore(
        rating?.driverRank,
        rating?.driverTier,
        rating?.driverProgress
      );
      if (visual === undefined) return [];
      return [
        {
          driver: standing.carIdx,
          racePosition: standing.classPosition,
          qualiPosition: qualiByCarIdx.get(standing.carIdx) ?? 0,
          visualScore: visual,
        },
      ];
    });

    if (inputs.length < 2) {
      return [classId, classStandings];
    }

    const gainByCarIdx = new Map<number, number>();
    for (const result of calculateDriverRankGain(inputs)) {
      gainByCarIdx.set(result.driver, result.estimatedGain);
    }

    return [
      classId,
      classStandings.map((standing) => ({
        ...standing,
        iratingChange: gainByCarIdx.get(standing.carIdx),
      })),
    ];
  });
};

export const augmentStandingsWithIRating = (
  groupedStandings: [string, Standings[]][],
  simRatingField?: SimRatingField
): [string, Standings[]][] => {
  if (simRatingField)
    return augmentStandingsWithSimRating(groupedStandings, simRatingField);
  return groupedStandings.map(([classId, classStandings]) => {
    const raceResultsInput: RaceResult<number>[] = classStandings
      .filter((s) => !!s.classPosition) // Only include drivers with a class position, should not happen in races
      .map((driverStanding) => ({
        driver: driverStanding.carIdx,
        finishRank: driverStanding.classPosition ?? 0,
        startIRating: driverStanding.driver.rating,
        started: true, // This is a critical assumption.
      }));

    if (raceResultsInput.length === 0) {
      return [classId, classStandings];
    }

    const iratingCalculationResults = calculateIRatingGain(raceResultsInput);

    const iratingChangeMap = new Map<number, number>();
    iratingCalculationResults.forEach(
      (calcResult: CalculationResult<number>) => {
        iratingChangeMap.set(
          calcResult.raceResult.driver,
          calcResult.iratingChange
        );
      }
    );

    const augmentedClassStandings = classStandings.map((driverStanding) => ({
      ...driverStanding,
      iratingChange: iratingChangeMap.get(driverStanding.carIdx),
    }));
    return [classId, augmentedClassStandings];
  });
};

/**
 * This method will augment the standings with gap calculations to class leader
 * Gap = driver_delta - class_leader_delta (both relative to session leader)
 * Once a race has a live order, gaps are the live intervals added up instead.
 */
export const augmentStandingsWithGap = (
  groupedStandings: [string, Standings[]][],
  carIdxLap: number[],
  carIdxLapDistPct: number[],
  carIdxOnPitRoad: boolean[],
  carIdxEstTime: number[],
  useLivePositionStandings: boolean,
  sessionType?: string,
  hasLiveOrder = false,
  carIdxLapCompleted: number[] = []
): [string, Standings[]][] => {
  const isRace = sessionType === 'Race';

  // Snapshot the reference-lap store once instead of calling getState() per
  // driver per tick. The store's internal getReferenceLap still has its own
  // allocation cost when no reference lap is available — that's owned by the
  // ReferenceLapStore and tracked separately.
  const refLapStore = useLivePositionStandings
    ? useReferenceLapStore.getState()
    : null;

  return groupedStandings.map(([classId, classStandings]) => {
    const classLeader = classStandings[0];
    if (!classLeader) {
      return [classId, classStandings];
    }
    if (isRace && hasLiveOrder && refLapStore) {
      return [
        classId,
        accumulateLiveRaceGaps(
          classStandings,
          carIdxLap,
          carIdxLapDistPct,
          carIdxOnPitRoad,
          refLapStore,
          carIdxLapCompleted
        ),
      ];
    }
    // In race sessions, bail early if the class leader has no delta (no data yet).
    // In qualifying/practice, the class leader always has undefined delta (they're
    // the fastest), so we must not bail — gap for other cars uses their own delta.
    if (isRace && classLeader.delta === undefined) {
      return [classId, classStandings];
    }

    const augmentedClassStandings = classStandings.map((driverStanding) => {
      // Class leader always shows as dash (undefined gap)
      if (driverStanding.carIdx === classLeader.carIdx) {
        return { ...driverStanding, gap: { value: undefined, laps: 0 } };
      }

      if (isRace && (!classLeader.onTrack || !driverStanding.onTrack)) {
        return { ...driverStanding, gap: { value: undefined, laps: 0 } };
      }

      let gapValue: number | undefined;

      if (isRace) {
        const classLeaderTrackPct = carIdxLapDistPct[classLeader.carIdx];
        const driverIdx = driverStanding.carIdx;
        const driverTrackPct = carIdxLapDistPct[driverIdx];

        if (
          useLivePositionStandings &&
          refLapStore &&
          classLeaderTrackPct > -1 &&
          driverTrackPct > -1
        ) {
          const driverClassId = driverStanding.carClass.id;
          const isStartingLap = (driverStanding?.lap ?? -1) <= 1;

          const refLap = refLapStore.getReferenceLap(
            driverIdx,
            driverClassId,
            isStartingLap
          );

          const isOnPitRoadAhead = carIdxOnPitRoad[classLeader.carIdx];
          const isOnPitRoadBehind = carIdxOnPitRoad[driverIdx];
          const isOnPitOrHasNoData =
            isOnPitRoadAhead || isOnPitRoadBehind || refLap.finishTime < 0;

          if (isOnPitOrHasNoData) {
            const classLeaderEstTime = carIdxEstTime[classLeader.carIdx];
            const behindEstTime = carIdxEstTime[driverIdx];
            const driverStats = getStats(behindEstTime, driverStanding);

            gapValue = calculateClassEstimatedGap(
              getStats(classLeaderEstTime, classLeader),
              driverStats
            );
          } else {
            gapValue = calculateReferenceGap(
              refLap,
              classLeaderTrackPct,
              driverTrackPct
            );
          }
        } else {
          gapValue =
            driverStanding.delta !== undefined &&
            classLeader.delta !== undefined
              ? driverStanding.delta - classLeader.delta
              : undefined;
        }

        const classLeaderTrackPctForLaps = carIdxLapDistPct[classLeader.carIdx];
        const driverLapNumber = lapForProgress(
          carIdxLap[driverStanding.carIdx],
          carIdxLapDistPct[driverStanding.carIdx]
        );
        const classLeaderLapNumber = lapForProgress(
          carIdxLap[classLeader.carIdx],
          classLeaderTrackPctForLaps
        );

        const gap = {
          value: gapValue ? Math.abs(gapValue) : undefined,
          // NOTE: iRacing shows laps behind as a negative number. A car passing
          // the leader before the order updates is not a lap ahead.
          laps:
            Math.min(
              0,
              -Math.floor(
                classLeaderLapNumber +
                  classLeaderTrackPctForLaps -
                  (driverLapNumber + carIdxLapDistPct[driverStanding.carIdx])
              )
            ) || 0,
        };

        return { ...driverStanding, gap };
      } else {
        // Practice/Qualifying: gap is purely based on fastest-lap-time delta.
        // driver.delta = driverFastest - leaderFastest (classLeader.delta = 0)
        // onTrack is not required — drivers are often in pits after their hot lap.
        gapValue =
          driverStanding.delta !== undefined ? driverStanding.delta : undefined;

        const gap = {
          value: gapValue !== undefined ? Math.abs(gapValue) : undefined,
          laps: 0,
        };

        return { ...driverStanding, gap };
      }
    });

    return [classId, augmentedClassStandings];
  });
};

/**
 * Signed gaps to the focus car, across classes. Race progress determines the
 * direction and whole-lap difference; unlike Relative, this never wraps to the
 * nearest car within half a lap. Called after intervals have been calculated.
 */
export const augmentStandingsWithPlayerGap = (
  groupedStandings: [string, Standings[]][],
  carIdxLap: number[],
  carIdxLapDistPct: number[],
  carIdxOnPitRoad: boolean[],
  carIdxEstTime: number[],
  sessionType?: string
): [string, Standings[]][] => {
  let player: Standings | undefined;
  for (const [, drivers] of groupedStandings) {
    player = drivers.find((driver) => driver.isPlayer);
    if (player) break;
  }
  const refLapStore = useReferenceLapStore.getState();
  const progress = (driver: Standings): number | undefined => {
    const lap = carIdxLap[driver.carIdx];
    const pct = carIdxLapDistPct[driver.carIdx];
    return Number.isFinite(lap) &&
      lap >= -1 &&
      Number.isFinite(pct) &&
      pct >= 0 &&
      pct <= 1
      ? lap + pct
      : undefined;
  };
  const playerProgress = player && progress(player);

  return groupedStandings.map(([classId, drivers]) => [
    classId,
    drivers.map((driver) => {
      let gap: Gap = { value: undefined, laps: 0 };
      if (!player) return { ...driver, gap };
      if (driver.isPlayer) return { ...driver, gap: { value: 0, laps: 0 } };

      if (sessionType !== 'Race') {
        if (driver.fastestTime > 0 && player.fastestTime > 0) {
          gap.value = driver.fastestTime - player.fastestTime;
        }
        return { ...driver, gap };
      }

      const driverProgress = progress(driver);
      if (
        !player.onTrack ||
        !driver.onTrack ||
        playerProgress === undefined ||
        driverProgress === undefined
      )
        return { ...driver, gap };

      const progressDifference = playerProgress - driverProgress;
      // Truncation keeps both cars on the same lap until a full lap separates
      // them, including when just one car has crossed start/finish.
      gap.laps = Math.trunc(progressDifference) || 0;
      const ahead = progressDifference < 0 ? driver : player;
      const behind = progressDifference < 0 ? player : driver;
      const refLap = refLapStore.getReferenceLap(
        behind.carIdx,
        behind.carClass.id,
        (behind.lap ?? -1) <= 1
      );
      let time: number | undefined;
      if (
        !carIdxOnPitRoad[ahead.carIdx] &&
        !carIdxOnPitRoad[behind.carIdx] &&
        refLap.finishTime >= 0
      ) {
        time = calculateReferenceGap(
          refLap,
          carIdxLapDistPct[ahead.carIdx],
          carIdxLapDistPct[behind.carIdx]
        );
      } else if (
        Number.isFinite(carIdxEstTime[ahead.carIdx]) &&
        carIdxEstTime[ahead.carIdx] >= 0 &&
        Number.isFinite(carIdxEstTime[behind.carIdx]) &&
        carIdxEstTime[behind.carIdx] >= 0
      ) {
        time = calculateClassEstimatedGap(
          getStats(carIdxEstTime[ahead.carIdx], ahead),
          getStats(carIdxEstTime[behind.carIdx], behind)
        );
      }
      gap.value =
        time === undefined
          ? undefined
          : Math.sign(progressDifference) * Math.abs(time);
      if (!Number.isFinite(gap.value))
        gap = { value: undefined, laps: gap.laps };
      return { ...driver, gap };
    }),
  ]);
};

const onStartingLap = (
  lapsCompleted: number | undefined,
  lap: number | undefined
): boolean =>
  lapsCompleted === undefined ? (lap ?? -1) <= 1 : lapsCompleted < 1;

const liveTrackSeparation = (
  ahead: Standings,
  behind: Standings,
  laps: number[],
  pcts: number[]
) => {
  const aheadOnLine = pcts[ahead.carIdx] === 1;
  const behindOnLine = pcts[behind.carIdx] === 1;
  const aheadLap = laps[ahead.carIdx] + (aheadOnLine ? 1 : 0);
  const behindLap = laps[behind.carIdx] + (behindOnLine ? 1 : 0);
  const aheadPct = aheadOnLine ? 0 : pcts[ahead.carIdx];
  const behindPct = behindOnLine ? 0 : pcts[behind.carIdx];
  if (
    !ahead.onTrack ||
    !behind.onTrack ||
    !Number.isInteger(aheadLap) ||
    aheadLap < -1 ||
    !Number.isInteger(behindLap) ||
    behindLap < -1 ||
    !Number.isFinite(aheadPct) ||
    aheadPct < 0 ||
    aheadPct >= 1 ||
    !Number.isFinite(behindPct) ||
    behindPct < 0 ||
    behindPct >= 1
  )
    return undefined;

  const wrapsAtStartFinish = aheadPct < behindPct;
  const wholeLaps = aheadLap - behindLap - (wrapsAtStartFinish ? 1 : 0);
  if (wholeLaps < 0) return undefined;
  return { aheadPct, behindPct, wrapsAtStartFinish, wholeLaps };
};

const calculateLiveRaceInterval = (
  ahead: Standings,
  behind: Standings,
  laps: number[],
  pcts: number[],
  showLapDifferences: boolean,
  carIdxOnPitRoad: boolean[],
  refLapStore: ReturnType<typeof useReferenceLapStore.getState>,
  lapsCompleted: number[]
): number | Gap | undefined => {
  const separation = liveTrackSeparation(ahead, behind, laps, pcts);
  if (!separation) return undefined;
  const { aheadPct, behindPct, wrapsAtStartFinish, wholeLaps } = separation;
  if (showLapDifferences && wholeLaps > 0)
    return { value: undefined, laps: -wholeLaps };

  const refLap = refLapStore.getReferenceLap(
    behind.carIdx,
    behind.carClass.id,
    onStartingLap(lapsCompleted[behind.carIdx], laps[behind.carIdx])
  );
  const refLapTime = refLap.finishTime - refLap.startTime;
  let lapTime: number;
  let fractionTime: number;
  if (
    !carIdxOnPitRoad[ahead.carIdx] &&
    !carIdxOnPitRoad[behind.carIdx] &&
    refLap.finishTime >= 0 &&
    Number.isFinite(refLapTime) &&
    refLapTime > 0
  ) {
    lapTime = refLapTime;
    fractionTime = calculateReferenceGap(refLap, aheadPct, behindPct);
  } else {
    lapTime = behind.carClass.estLapTime;
    if (!Number.isFinite(lapTime) || lapTime <= 0) return undefined;
    const fractionalLap = aheadPct - behindPct + (wrapsAtStartFinish ? 1 : 0);
    fractionTime = fractionalLap * lapTime;
  }
  const interval = wholeLaps * lapTime + fractionTime;
  return Number.isFinite(interval) && interval >= 0 ? interval : undefined;
};

/**
 * Adds up the live intervals from the class leader back to each car. A car
 * without a usable interval stays blank and is skipped, so the next car is
 * measured from the last one that has a gap.
 */
const accumulateLiveRaceGaps = (
  classStandings: Standings[],
  laps: number[],
  pcts: number[],
  carIdxOnPitRoad: boolean[],
  refLapStore: ReturnType<typeof useReferenceLapStore.getState>,
  lapsCompleted: number[]
): Standings[] => {
  const leader = classStandings[0];
  let previous = leader;
  let total = 0;
  return classStandings.map((driver) => {
    if (driver === leader)
      return { ...driver, gap: { value: undefined, laps: 0 } };

    const interval = calculateLiveRaceInterval(
      previous,
      driver,
      laps,
      pcts,
      false,
      carIdxOnPitRoad,
      refLapStore,
      lapsCompleted
    );
    const lapsDown =
      liveTrackSeparation(leader, driver, laps, pcts)?.wholeLaps ?? 0;
    const gap: Gap = { value: undefined, laps: -lapsDown || 0 };
    if (typeof interval === 'number') {
      total += interval;
      previous = driver;
      gap.value = total;
    }
    return { ...driver, gap };
  });
};

/**
 * Interval shows the gap to the preceding car in the same class.
 * When enabled, whole lap differences use the signed class-leader gap convention.
 * The class leader has no interval.
 */
export const augmentStandingsWithInterval = (
  groupedStandings: [string, Standings[]][],
  carIdxLap: number[] = [],
  carIdxLapDistPct: number[] = [],
  showLapDifferences = false,
  carIdxOnPitRoad?: boolean[],
  carIdxLapCompleted: number[] = []
): [string, Standings[]][] => {
  const refLapStore = carIdxOnPitRoad
    ? useReferenceLapStore.getState()
    : undefined;
  return groupedStandings.map(([classId, classStandings]) => {
    const augmentedClassStandings = classStandings.map(
      (driverStanding, index) => {
        const driverAhead = classStandings[index - 1];

        let interval: number | Gap | undefined = undefined;

        const isRace = driverStanding.currentSessionType === 'Race';
        const aheadPct = driverAhead
          ? carIdxLapDistPct[driverAhead.carIdx]
          : undefined;
        const driverPct = carIdxLapDistPct[driverStanding.carIdx];
        const lapsBehind =
          driverAhead &&
          isRace &&
          showLapDifferences &&
          aheadPct !== undefined &&
          aheadPct >= 0 &&
          driverPct >= 0
            ? Math.floor(
                lapForProgress(carIdxLap[driverAhead.carIdx], aheadPct) +
                  aheadPct -
                  (lapForProgress(carIdxLap[driverStanding.carIdx], driverPct) +
                    driverPct)
              )
            : 0;

        if (!driverAhead) {
          interval = undefined;
        } else if (isRace && refLapStore && carIdxOnPitRoad) {
          interval = calculateLiveRaceInterval(
            driverAhead,
            driverStanding,
            carIdxLap,
            carIdxLapDistPct,
            showLapDifferences,
            carIdxOnPitRoad,
            refLapStore,
            carIdxLapCompleted
          );
        } else if (
          lapsBehind > 0 &&
          driverStanding.onTrack &&
          driverAhead.onTrack
        ) {
          interval = { value: undefined, laps: -lapsBehind };
        }
        // If the car ahead is the leader (who has no gap value),
        // the interval for P2 is simply their own gap to the leader.
        // For race sessions, onTrack is still required.
        else if (driverAhead.gap?.value === undefined) {
          if (!isRace || driverStanding.onTrack) {
            interval = driverStanding.gap?.value;
          }
        }
        // onTrack is only required for race sessions — in practice/qualifying
        // gaps are based on static fastest-lap times so onTrack doesn't matter.
        else if (
          driverStanding.gap?.value !== undefined &&
          (driverStanding.currentSessionType !== 'Race' ||
            driverStanding.onTrack)
        ) {
          // We use Math.abs to handle edge cases where deltas and positions
          // are slightly out of sync in a telemetry frame.
          interval = Math.abs(driverStanding.gap.value - driverAhead.gap.value);
        }

        return {
          ...driverStanding,
          interval,
        };
      }
    );

    return [classId, augmentedClassStandings];
  });
};

/**
 * This method will slice up the standings and return only the relevant drivers
 * Top 3 drivers are always included for each class
 * Within the player's class it will include the player and 5 drivers before and after
 *
 * @param groupedStandings - The grouped standings to slice
 * @param driverClass - The class of the player
 * @param options.buffer - The number of drivers to include before and after the player
 * @param options.numNonClassDrivers - The number of drivers to include in classes outside of the player's class
 * @param options.minPlayerClassDrivers - The minimum number of drivers to include in the player's class
 * @param options.numTopDrivers - The number of top drivers to always include in the player's class
 * @returns The sliced standings
 */
export const sliceRelevantDrivers = <T extends { isPlayer?: boolean }>(
  groupedStandings: [string, T[]][],
  driverClass: string | number | undefined,
  {
    buffer = 3,
    numNonClassDrivers = 3,
    minPlayerClassDrivers = 10,
    numTopDrivers = 3,
  } = {}
): [string, T[]][] => {
  return groupedStandings.map(([classIdx, standings]) => {
    const playerIndex = standings.findIndex((driver) => driver.isPlayer);
    if (String(driverClass) !== classIdx) {
      return [classIdx, standings.slice(0, numNonClassDrivers)];
    }

    if (standings.length <= minPlayerClassDrivers) {
      return [classIdx, standings];
    }

    if (playerIndex === -1) {
      return [classIdx, standings.slice(0, minPlayerClassDrivers)];
    }

    const relevantDrivers = new Set<T>();

    for (let i = 0; i < numTopDrivers; i++) {
      if (standings[i]) {
        relevantDrivers.add(standings[i]);
      }
    }

    const start = Math.max(0, playerIndex - buffer);
    const end = Math.min(standings.length, playerIndex + buffer + 1);
    for (let i = start; i < end; i++) {
      if (standings[i]) {
        relevantDrivers.add(standings[i]);
      }
    }

    let expandBefore = start - 1;
    let expandAfter = end;
    while (relevantDrivers.size < minPlayerClassDrivers) {
      let added = false;

      if (expandBefore >= 0 && standings[expandBefore]) {
        relevantDrivers.add(standings[expandBefore]);
        expandBefore--;
        added = true;
      }

      if (expandAfter < standings.length && standings[expandAfter]) {
        relevantDrivers.add(standings[expandAfter]);
        expandAfter++;
        added = true;
      }

      if (!added) break;
    }

    const sortedDrivers = standings.filter((driver) =>
      relevantDrivers.has(driver)
    );

    return [classIdx, sortedDrivers];
  });
};

/**
 * Augments standings with the number of positions gained or lost compared to
 * the driver's qualifying grid position. Positive = gained positions,
 * negative = lost positions. Only meaningful for race sessions.
 */
export const augmentStandingsWithPositionChange = (
  groupedStandings: [string, Standings[]][],
  qualifyingResults: SessionResults[] | undefined
): [string, Standings[]][] => {
  if (!qualifyingResults || qualifyingResults.length === 0) {
    return groupedStandings;
  }

  const qualifyingClassPositionByCarIdx = new Map<number, number>();
  qualifyingResults.forEach((result) => {
    qualifyingClassPositionByCarIdx.set(
      result.CarIdx,
      result.ClassPosition + 1
    );
  });

  return groupedStandings.map(([classId, classStandings]) => {
    const augmented = classStandings.map((standing) => {
      const qualifyingClassPos = qualifyingClassPositionByCarIdx.get(
        standing.carIdx
      );
      if (
        qualifyingClassPos === undefined ||
        standing.classPosition === undefined
      ) {
        return standing;
      }
      // Positive = moved up (e.g. started P5, now P3 → +2)
      const positionChange = qualifyingClassPos - standing.classPosition;
      return { ...standing, positionChange };
    });
    return [classId, augmented];
  });
};
