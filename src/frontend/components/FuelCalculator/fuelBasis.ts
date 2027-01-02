/* eslint-disable no-useless-assignment */
import { useFuelStore } from '@irdashies/context';
import {
  hasTimeLimit,
  raceStartTimeRemaining,
} from '@irdashies/shared/fuel/raceDistance';
import {
  TIMED_SESSION_LAPS,
  type FuelBasis,
  type FuelLapData,
  type FuelProjectionSnapshot,
} from '@irdashies/types';
import { gallonsToLiters } from '@irdashies/domain/units/fuel';
import logger from '@irdashies/utils/logger';
import type { FuelCalculation, FuelCalculatorSettings } from './types';
import {
  calculateSimpleAverage,
  calculateAvgLapTime,
  findFuelMinMax,
  getGreenFlagLaps,
  isFinalLap,
  isCheckeredFlag,
} from './fuelCalculations';

/** Enable debug logging (set to true for testing/troubleshooting) */
const DEBUG_LOGGING = false;

/** Default fuel tank capacity when unable to calculate */
const DEFAULT_TANK_CAPACITY = 60;

/** Maximum reasonable laps remaining (sanity check) */
const MAX_REASONABLE_LAPS = 5000;

/** Intrinsic safety margin value (0.25 units) */
const INTRINSIC_MARGIN_VALUE = 0.25;

/**
 * Works out everything about the fuel state that does not depend on a Fuel
 * Calculator instance's settings: the inputs, and the statistics of the laps
 * in the projection and the stored history.
 */
export const buildFuelBasis = (
  projection: FuelProjectionSnapshot | undefined,
  storedLaps: readonly FuelLapData[],
  qualifyConsumption: number | null,
  community?: FuelBasis['community']
): FuelBasis => {
  const fuelLevel = projection?.fuelLevel;
  const fuelLevelPct = projection?.fuelLevelPct;
  const lap = projection?.currentLap;
  const sessionLapsRemain = projection?.sessionLapsRemain;
  const sessionLaps = projection?.sessionLaps;
  const fuelTankCapacityFromSession = projection?.fuelTankCapacity;
  const lapStartFuel = projection?.engine.lapStartFuel ?? 0;

  const basis: FuelBasis = {
    fuelLevel,
    fuelLevelPct,
    lap,
    lapDistPct: projection?.lapDistPct,
    sessionLapsRemain,
    sessionTimeRemain: projection?.sessionTimeRemain,
    sessionTimeTotal: projection?.sessionTimeTotal,
    sessionFlags: projection?.sessionFlags,
    sessionLaps,
    sessionType: projection?.sessionType,
    isRace: projection?.sessionType === 'Race',
    raceStartTimeRemaining:
      projection &&
      raceStartTimeRemaining(
        projection.sessionType,
        projection.sessionState,
        projection.currentLap,
        projection.sessionTimeRemain,
        projection.sessionTimeTotal
      ),
    hasValidRaceEstimate: projection?.hasValidRaceEstimate ?? false,
    calculatedTotalRaceLaps: projection?.calculatedTotalRaceLaps ?? 0,
    estimatedLapsRemaining: projection?.estimatedLapsRemaining ?? 0,
    fuelTankCapacityFromSession,
    lapStartFuel,
    qualifyConsumption,
    projectedLapUsage: projection?.projectedLapUsage ?? 0,
    isLapDistPctReset: projection?.engine.isLapDistPctReset ?? false,
    currentLapUsage:
      lapStartFuel > 0 && fuelLevel ? Math.max(0, lapStartFuel - fuelLevel) : 0,
    virtualEnergyPct: projection?.virtualEnergyPct,
    maxVirtualEnergy: projection?.maxVirtualEnergy,
    fuelRatio: projection?.fuelRatio,
    lastLapVirtualEnergyUsage: projection?.lastLapVirtualEnergyUsage,
  };

  if (
    fuelLevel === undefined ||
    fuelLevelPct === undefined ||
    lap === undefined ||
    sessionLapsRemain === undefined ||
    sessionLaps === undefined
  ) {
    return basis;
  }

  if (!projection?.isReplay && community) basis.community = community;

  const liveLapNumbers = new Set(
    projection?.completedLaps.map((completed) => completed.lapNumber) ?? []
  );
  const historicalLaps = storedLaps.filter(
    (completed) =>
      completed.isHistorical && !liveLapNumbers.has(completed.lapNumber)
  );
  const lapHistory = [
    ...(projection?.completedLaps ?? []),
    ...historicalLaps,
  ].sort(
    (a, b) =>
      (b.timestamp ?? 0) - (a.timestamp ?? 0) || b.lapNumber - a.lapNumber
  );

  if (lapHistory.length < 1) {
    return basis;
  }

  const currentLapUsage =
    lapStartFuel > 0 ? Math.max(0, lapStartFuel - fuelLevel) : 0;

  const validLaps = lapHistory.filter((l) => l.isValidForCalc);
  if (validLaps.length === 0) return { ...basis, currentLapUsage };

  // Get tank capacity - SOLUTION 1 + 5
  const calculateRealTankCapacity = () => {
    // Priority 1: Session data
    if (fuelTankCapacityFromSession && fuelTankCapacityFromSession > 0) {
      return fuelTankCapacityFromSession;
    }

    // Priority 2: Use fuelLevelPct with verification
    if (fuelLevelPct && fuelLevelPct > 0.01 && fuelLevelPct < 0.99) {
      const calculated = fuelLevel / fuelLevelPct;
      if (calculated > fuelLevel * 1.1 && calculated < fuelLevel * 50) {
        // Sanity check (Solution 5)
        return Math.min(200, calculated);
      }
    }

    return DEFAULT_TANK_CAPACITY;
  };

  const fuelTankCapacity = calculateRealTankCapacity();

  // Exclude out-laps AND in-laps
  const fullLaps = validLaps.filter((l) => !l.isOutLap && !l.isInLap);
  const lapsToUse = fullLaps.length > 0 ? fullLaps : validLaps;

  const greenLaps = getGreenFlagLaps(lapsToUse);
  const last10 = lapsToUse.slice(0, 10);

  const lastLapUsage =
    projection?.lastLapUsage ??
    (lapHistory.length > 0 ? lapHistory[0].fuelUsed : 0);

  const avg10Laps = calculateSimpleAverage(last10);
  const avgAllGreenLaps =
    greenLaps.length > 0 ? calculateSimpleAverage(greenLaps) : avg10Laps;

  // Calculate min and max
  const validSessionLaps = validLaps.filter((l) => !l.isHistorical);
  const maxSourceLaps =
    validSessionLaps.length > 0 ? validSessionLaps : validLaps;
  const { min: minLapUsage, max: maxLapUsage } = findFuelMinMax(maxSourceLaps);

  // Calculate average lap time
  let avgLapTime = calculateAvgLapTime(lapsToUse);

  if (avgLapTime <= 0) {
    const historicalFullLaps = lapHistory.filter(
      (l) => l.isHistorical && !l.isOutLap && !l.isInLap
    );
    if (historicalFullLaps.length > 0) {
      avgLapTime = calculateAvgLapTime(historicalFullLaps.slice(0, 5));
    }
  }

  // Calculate consumption trend
  const getConsumptionTrend = () => {
    if (lapsToUse.length < 4) return 0;
    const recent = lapsToUse.slice(0, 3);
    const older = lapsToUse.slice(3, 6);
    if (older.length === 0) return 0;
    const recentAvg = calculateSimpleAverage(recent);
    const olderAvg = calculateSimpleAverage(older);
    return ((recentAvg - olderAvg) / olderAvg) * 100;
  };

  return {
    ...basis,
    currentLapUsage,
    laps: {
      lapsToUse,
      validLapCount: validLaps.length,
      lastLapUsage,
      avg10Laps,
      avgAllGreenLaps,
      minLapUsage,
      maxLapUsage,
      fuelTankCapacity,
      avgLapTime,
      consumptionTrend: getConsumptionTrend(),
    },
  };
};

type InstanceFuelSettings = Pick<
  FuelCalculatorSettings,
  | 'avgLapsCount'
  | 'fuelUnits'
  | 'fuelStatusThresholds'
  | 'fuelStatusBasis'
  | 'fuelStatusRedLaps'
>;

/** Applies one Fuel Calculator instance's settings to the shared basis. */
export const applyFuelSettings = (
  basis: FuelBasis,
  safetyMargin: number,
  settings?: Partial<InstanceFuelSettings>
): FuelCalculation | null => {
  const {
    fuelLevel,
    fuelLevelPct,
    lap,
    lapDistPct,
    sessionLapsRemain,
    sessionTimeRemain,
    sessionTimeTotal,
    sessionFlags,
    sessionLaps,
    isRace,
    hasValidRaceEstimate,
    calculatedTotalRaceLaps,
    estimatedLapsRemaining,
    fuelTankCapacityFromSession,
    qualifyConsumption,
    currentLapUsage,
    virtualEnergyPct,
    maxVirtualEnergy,
    fuelRatio,
    laps,
  } = basis;

  const hasRaceDistance =
    isRace && hasValidRaceEstimate && calculatedTotalRaceLaps > 0;
  const configuredLaps =
    typeof sessionLaps === 'string'
      ? Number.parseInt(sessionLaps, 10) || 0
      : (sessionLaps ?? 0);
  const emptyEnergyLimited =
    maxVirtualEnergy !== undefined ||
    (virtualEnergyPct !== undefined && virtualEnergyPct > 0);
  const emptyCalculation: FuelCalculation = {
    fuelLevel: fuelLevel ?? 0,
    lastLapUsage: 0,
    currentLapUsage,
    avgLaps: 0,
    avg10Laps: 0,
    avgAllGreenLaps: 0,
    minLapUsage: 0,
    maxLapUsage: 0,
    lapsWithFuel: 0,
    lapsWithBudget: emptyEnergyLimited ? undefined : 0,
    lapsRemaining: hasRaceDistance
      ? estimatedLapsRemaining
      : basis.raceStartTimeRemaining !== undefined
        ? configuredLaps
        : (sessionLapsRemain ?? 0),
    totalLaps: hasRaceDistance
      ? Math.ceil(calculatedTotalRaceLaps)
      : configuredLaps,
    currentLap: lap ?? 0,
    fuelToFinish: 0,
    fuelToAdd: 0,
    pitWindowOpen: 0,
    pitWindowClose: 0,
    canFinish: false,
    targetConsumption: 0,
    confidence: 'low',
    fuelAtFinish: 0,
    avgLapTime: 0,
    sessionTimeTotal: sessionTimeTotal ?? 0,
    stopsRemaining: emptyEnergyLimited ? undefined : 0,
    lapsPerStint: 0,
    targetScenarios: [],
    earliestPitLap: undefined,
    // The session's own capacity, when it has one. This is returned before a
    // valid lap exists -- which is every session until the first lap is
    // complete -- so hardcoding 60 here reported a 60 L tank for a car that
    // had already told us it holds 100.
    fuelTankCapacity:
      fuelTankCapacityFromSession && fuelTankCapacityFromSession > 0
        ? fuelTankCapacityFromSession
        : DEFAULT_TANK_CAPACITY,
    fuelStatus: 'safe',
    maxQualify: qualifyConsumption,
    virtualEnergy: virtualEnergyPct,
    maxVirtualEnergy:
      maxVirtualEnergy ?? (virtualEnergyPct !== undefined ? 100 : undefined),
    isEnergyLimited: emptyEnergyLimited,
    energyUnverified: emptyEnergyLimited,
    currentFuelRatio: fuelRatio && fuelRatio > 0 ? fuelRatio : undefined,
  };

  const energyOnly =
    !laps &&
    !basis.community?.fuel &&
    emptyEnergyLimited &&
    virtualEnergyPct !== undefined &&
    !!basis.community?.energy;
  if (
    (!laps && !basis.community?.fuel && !energyOnly) ||
    fuelLevel === undefined ||
    lap === undefined ||
    sessionLapsRemain === undefined
  ) {
    return emptyCalculation;
  }

  const {
    lapsToUse,
    validLapCount,
    lastLapUsage,
    avg10Laps,
    avgAllGreenLaps,
    minLapUsage,
    maxLapUsage,
    fuelTankCapacity,
    avgLapTime,
    consumptionTrend,
  } = laps ?? {
    lapsToUse: [],
    validLapCount: 0,
    lastLapUsage: 0,
    avg10Laps: 0,
    avgAllGreenLaps: 0,
    minLapUsage: 0,
    maxLapUsage: 0,
    fuelTankCapacity:
      emptyCalculation.fuelTankCapacity ?? DEFAULT_TANK_CAPACITY,
    avgLapTime: 0,
    consumptionTrend: 0,
  };

  const avgLapsCount = settings?.avgLapsCount || 3;
  const lastLapsForAvg = lapsToUse.slice(0, avgLapsCount);

  const avgLaps =
    lastLapsForAvg.length > 0
      ? calculateSimpleAverage(lastLapsForAvg)
      : lastLapUsage || qualifyConsumption || basis.community?.fuel || 0;

  // Use customizable average as primary metric
  let avgFuelPerLapBase = avgLaps;
  let avgFuelPerLapForConsumption = avgLaps;

  // FALLBACK: If no valid laps yet
  if (avgFuelPerLapBase <= 0) {
    if (qualifyConsumption && qualifyConsumption > 0) {
      avgFuelPerLapBase = qualifyConsumption;
      avgFuelPerLapForConsumption = qualifyConsumption;
    } else if (lapsToUse.length > 0 && lapsToUse[0].isHistorical) {
      const historicalAvg = calculateSimpleAverage(lapsToUse.slice(0, 5));
      if (historicalAvg > 0) {
        avgFuelPerLapBase = historicalAvg;
        avgFuelPerLapForConsumption = historicalAvg;
      }
    }
  }

  if (avgFuelPerLapBase <= 0 && !energyOnly) {
    // Emergency Live Estimation (First Lap)
    // Allow early estimation if we have traveled at least 5% of the lap and used some fuel
    if (currentLapUsage > 0 && (lapDistPct || 0) > 0.05) {
      let liveProj = currentLapUsage / (lapDistPct || 1);
      // Loose sanity clamps (0.5L to 20L per lap)
      liveProj = Math.max(0.5, Math.min(20.0, liveProj));

      avgFuelPerLapBase = liveProj;
      avgFuelPerLapForConsumption = liveProj;

      if (DEBUG_LOGGING) {
        logger.info(
          `[FuelCalculator] Using LIVE estimation: ${liveProj.toFixed(3)} L/Lap`
        );
      }
    } else {
      return null;
    }
  }

  // Apply trend-based adjustment to consumption estimate
  const trendAdjustedConsumption =
    avgFuelPerLapForConsumption * (1 + Math.max(0, consumptionTrend) / 100); // Only apply positive trends

  // Calculate laps possible with current fuel - use trend-adjusted for safety
  const lapsWithFuel =
    trendAdjustedConsumption > 0 ? fuelLevel / trendAdjustedConsumption : 0;

  // Virtual energy (LMU energy-limited cars). Their stint ends when either
  // budget runs out, so once VE data exists every strategy figure below
  // uses the tighter of the two.
  const veLapsWithData = lapsToUse.filter(
    (l) => typeof l.virtualEnergyUsed === 'number' && l.virtualEnergyUsed > 0
  );
  const measuredVeLaps = veLapsWithData.filter(
    (l) => typeof l.fuelUsed === 'number' && l.fuelUsed > 0
  );
  const isEnergyLimited =
    maxVirtualEnergy !== undefined ||
    (virtualEnergyPct !== undefined && virtualEnergyPct > 0) ||
    veLapsWithData.length > 0;

  const recentVeLaps = measuredVeLaps.slice(0, avgLapsCount);
  const avgVirtualEnergyPerLap =
    recentVeLaps.length > 0
      ? recentVeLaps.reduce((sum, l) => sum + (l.virtualEnergyUsed ?? 0), 0) /
        recentVeLaps.length
      : isEnergyLimited
        ? (basis.community?.energy ?? 0)
        : 0;
  const avgMeasuredFuelPerLap =
    recentVeLaps.length > 0
      ? recentVeLaps.reduce((sum, l) => sum + l.fuelUsed, 0) /
        recentVeLaps.length
      : avgFuelPerLapForConsumption;

  const energyBudgetPct =
    isEnergyLimited && avgVirtualEnergyPerLap > 0
      ? virtualEnergyPct
      : undefined;
  const useEnergyBudget = energyBudgetPct !== undefined;
  const energyUnverified = isEnergyLimited && !useEnergyBudget;

  const lapsWithEnergy = useEnergyBudget
    ? energyBudgetPct / avgVirtualEnergyPerLap
    : undefined;

  // The ratio at which fuel and virtual energy run out on the same lap
  const recommendedFuelRatio = useEnergyBudget
    ? avgMeasuredFuelPerLap / avgVirtualEnergyPerLap
    : undefined;

  // Calculate fuel status with trend awareness
  const statusThresholds = settings?.fuelStatusThresholds || {
    green: 60,
    amber: 30,
    red: 10,
  };
  const statusBasis = settings?.fuelStatusBasis || 'avg';
  const redLapsThreshold = settings?.fuelStatusRedLaps ?? 3;

  let fuelStatus: 'safe' | 'caution' | 'danger' = 'safe';

  const currentFuelPctValue = (fuelLevelPct ?? 0) * 100;
  const { sessionType } = basis;

  const isQualifyingOrPractice =
    sessionType &&
    [
      'Lone Qualify',
      'Private Qualify',
      'Open Qualify',
      'Practice',
      'Offline Testing',
    ].includes(sessionType);

  const effectiveStatusThresholds = isQualifyingOrPractice
    ? { green: 20, amber: 10, red: 5 }
    : statusThresholds;

  if (currentFuelPctValue >= effectiveStatusThresholds.green) {
    fuelStatus = 'safe';
  } else if (currentFuelPctValue >= effectiveStatusThresholds.amber) {
    fuelStatus = 'caution';
  } else {
    fuelStatus = 'danger';
  }

  // Laps remaining override with trend-adjusted consumption
  const basisUsageValue = !laps
    ? trendAdjustedConsumption
    : statusBasis === 'max'
      ? maxLapUsage
      : statusBasis === 'min'
        ? minLapUsage
        : statusBasis === 'last'
          ? lastLapUsage
          : trendAdjustedConsumption;

  const lapsLeftOnBasisFuel =
    basisUsageValue > 0 ? fuelLevel / basisUsageValue : 0;
  const lapsLeftOnBasis = energyOnly
    ? (lapsWithEnergy ?? 0)
    : useEnergyBudget
      ? Math.min(lapsLeftOnBasisFuel, lapsWithEnergy ?? 0)
      : lapsLeftOnBasisFuel;

  const effectiveRedLaps = isQualifyingOrPractice
    ? Math.min(redLapsThreshold, 1)
    : redLapsThreshold;

  if (
    lapsLeftOnBasis < effectiveRedLaps &&
    (lapsLeftOnBasis > 0 || useEnergyBudget)
  ) {
    fuelStatus = 'danger';
  } else if (
    isQualifyingOrPractice &&
    lapsLeftOnBasis < 2 &&
    fuelStatus === 'safe'
  ) {
    fuelStatus = 'caution';
  }

  const finalLap = sessionFlags !== undefined && isFinalLap(sessionFlags);
  if (
    energyOnly ||
    (!laps &&
      !finalLap &&
      !hasRaceDistance &&
      sessionLapsRemain === TIMED_SESSION_LAPS)
  ) {
    // Community consumption gives tank range, never pace. Keep the strategy
    // unknown until a session projection or a measured lap supplies distance.
    return {
      ...emptyCalculation,
      rangeOnly: true,
      fuelStatus,
      avgLaps,
      lapsWithFuel,
      lapsWithEnergy,
      lapsWithBudget:
        energyOnly || energyUnverified
          ? undefined
          : Math.min(lapsWithFuel, lapsWithEnergy ?? Infinity),
      avgVirtualEnergyPerLap: useEnergyBudget
        ? avgVirtualEnergyPerLap
        : undefined,
      energyUnverified,
      lapsRemaining: 0,
      totalLaps: 0,
      stopsRemaining: undefined,
      confidence: 'very-low',
    };
  }

  // Calculate remaining distance in current lap
  const currentLapRemainingPct = Math.max(0, 1 - (lapDistPct || 0));

  // Determine laps remaining
  // sessionLapsRemain counts COMPLETE laps remaining after finishing current
  // For fuel calculation, we need to add the remaining portion of THIS lap
  let lapsRemaining = (sessionLapsRemain || 0) + currentLapRemainingPct;
  // Separate variable for Refuel calculations (adds safety buffer)
  let lapsRemainingRefuel = (sessionLapsRemain || 0) + currentLapRemainingPct;

  let totalLaps = configuredLaps;

  // Check for white/checkered flag
  if (finalLap) {
    const remainingDistance = Math.max(0, 1 - (lapDistPct || 0));
    lapsRemaining = remainingDistance;
    lapsRemainingRefuel = remainingDistance;
    totalLaps = lap + 1;

    if (DEBUG_LOGGING) {
      logger.info(
        `[FuelCalculator] ${isCheckeredFlag(sessionFlags) ? 'Checkered' : 'White'} flag - final lap, remaining: ${lapsRemaining.toFixed(2)}`
      );
    }
  } else if (hasRaceDistance) {
    // Use the active session's race distance for both lap-limited and timed
    // heats. Raw remaining-lap telemetry can disagree with the heat limit.
    totalLaps = Math.ceil(calculatedTotalRaceLaps);
    lapsRemaining = estimatedLapsRemaining;
    lapsRemainingRefuel = lapsRemaining;
  } else if (basis.raceStartTimeRemaining !== undefined) {
    // Stored laps can supply pace before the simulator has a class estimate.
    // Neither the grid countdown nor the range of the tank is a race limit.
    if (hasTimeLimit(basis.raceStartTimeRemaining) && avgLapTime >= 10) {
      const timedLaps = Math.ceil(basis.raceStartTimeRemaining / avgLapTime);
      totalLaps =
        configuredLaps > 0 ? Math.min(timedLaps, configuredLaps) : timedLaps;
    }
    if (totalLaps <= 0) return emptyCalculation;
    lapsRemaining = totalLaps;
    lapsRemainingRefuel = totalLaps;
  } else if (sessionLapsRemain === TIMED_SESSION_LAPS) {
    // Use centralized useTotalRaceLaps hook for timed race calculations
    if (hasValidRaceEstimate && calculatedTotalRaceLaps > 0) {
      // Use the hook's result directly
      totalLaps = Math.ceil(calculatedTotalRaceLaps);
      lapsRemaining = estimatedLapsRemaining;

      lapsRemainingRefuel = lapsRemaining;

      if (DEBUG_LOGGING) {
        logger.info(
          `[FuelCalculator] Timed race (via useTotalRaceLaps): totalLaps=${totalLaps}, lapsRemaining=${lapsRemaining.toFixed(2)}, refuel=${lapsRemainingRefuel.toFixed(2)}`
        );
      }
    } else if (sessionTimeRemain !== undefined && sessionTimeRemain > 0) {
      // Fallback to local calculation if hook didn't return a valid value
      let projectionLapTime = avgLapTime;

      if (lapsToUse.length >= 3) {
        const recentLapsForProj = lapsToUse.slice(0, 3);
        const recentAvg = calculateAvgLapTime(recentLapsForProj);
        if (recentAvg > 0 && recentAvg < projectionLapTime) {
          projectionLapTime = recentAvg;
        }
      }

      if (projectionLapTime > 0) {
        const pctRemainingInLap = Math.max(0, 1 - (lapDistPct || 0));
        const timeToFinishLap = projectionLapTime * pctRemainingInLap;
        const timeAtLine = sessionTimeRemain - timeToFinishLap;
        const TIME_PADDING_SECONDS = 0.5;

        let futureLaps = 0;

        if (timeAtLine < -TIME_PADDING_SECONDS) {
          lapsRemaining = 1;
          futureLaps = 0;
        } else {
          futureLaps = Math.ceil(
            (timeAtLine + TIME_PADDING_SECONDS) / projectionLapTime
          );
          futureLaps = Math.max(0, futureLaps);
          lapsRemaining = 1 + futureLaps;
        }
        totalLaps = lap + futureLaps;

        lapsRemainingRefuel = lapsRemaining;
      } else {
        const estimatedLapsFromFuel =
          trendAdjustedConsumption > 0
            ? Math.floor(fuelLevel / trendAdjustedConsumption)
            : 0;
        lapsRemaining = Math.max(1, Math.min(estimatedLapsFromFuel, 50));
        lapsRemainingRefuel = lapsRemaining;
      }

      if (avgLapTime <= 0) {
        totalLaps = lap + lapsRemaining;
      }

      if (DEBUG_LOGGING) {
        logger.info(
          `[FuelCalculator] Timed race (fallback): estimated laps: ${lapsRemaining}, refuel laps: ${lapsRemainingRefuel}`
        );
      }
    } else {
      if (sessionTimeRemain === -1) {
        const estimatedLapsFromFuel =
          trendAdjustedConsumption > 0
            ? Math.floor(fuelLevel / trendAdjustedConsumption)
            : 0;
        lapsRemaining = Math.max(1, Math.min(estimatedLapsFromFuel, 50));
        lapsRemainingRefuel = lapsRemaining;
        totalLaps = lap + lapsRemaining;

        if (DEBUG_LOGGING) {
          logger.info(
            `[FuelCalculator] Timed race (Time=-1), fallback to fuel est: ${lapsRemaining}`
          );
        }
      } else {
        const remainingDistance = Math.max(0, 1 - (lapDistPct || 0));
        lapsRemaining = remainingDistance;
        lapsRemainingRefuel = lapsRemaining;
        totalLaps = lap + 1;

        if (DEBUG_LOGGING) {
          logger.info(
            `[FuelCalculator] Timed race ended (Time<=0), completing current lap. Rem: ${lapsRemaining.toFixed(2)}`
          );
        }
      }
    }
  } else {
    // Not a timed race, sync refuel count
    lapsRemainingRefuel = lapsRemaining;
  }

  // Guard against invalid lapsRemaining - SOLUTION 5
  // Sanity check para lapsRemaining
  if (lapsRemaining > 1000) {
    logger.debug(
      `[FuelCalculator] Unrealistic lapsRemaining (${lapsRemaining}) capped at 1000`
    );
    lapsRemaining = 1000;
    lapsRemainingRefuel = 1000;
  }

  if (
    !Number.isFinite(lapsRemaining) ||
    lapsRemaining < 0 ||
    lapsRemaining > MAX_REASONABLE_LAPS
  ) {
    if (sessionLapsRemain !== TIMED_SESSION_LAPS) {
      lapsRemaining = sessionLapsRemain;
      lapsRemainingRefuel = sessionLapsRemain;
    } else {
      return null;
    }
  }

  const calculateConfidence = () => {
    if (validLapCount >= 8) return 'high';
    if (validLapCount >= 4) return 'medium';
    if (validLapCount >= 2) return 'low';
    // If we have <= 1 valid lap (or are using live estimate), it is very-low
    // This covers the "Live Estimate" case we enabled above
    return 'very-low';
  };

  const confidence =
    useEnergyBudget && !recentVeLaps.length
      ? 'very-low'
      : calculateConfidence();

  // Adjust safety margin based on confidence
  const confidenceMultiplier =
    {
      'very-low': 1.5,
      low: 1.3,
      medium: 1.15,
      high: 1.0,
    }[confidence] || 1.0;

  // Calculate fuel needed with dynamic safety margin
  const marginAmount =
    settings?.fuelUnits === 'gal'
      ? gallonsToLiters(safetyMargin)
      : safetyMargin;
  const intrinsicMargin =
    settings?.fuelUnits === 'gal'
      ? gallonsToLiters(INTRINSIC_MARGIN_VALUE)
      : INTRINSIC_MARGIN_VALUE;

  const adjustedMargin =
    (marginAmount + intrinsicMargin) * confidenceMultiplier;

  // CRITICAL FIX: Use lapsRemainingRefuel (Optimistic) for fuel calculation
  const fuelNeeded =
    lapsRemainingRefuel * trendAdjustedConsumption + adjustedMargin;

  // Same margin expressed in laps, so the energy budget can carry it too
  const marginLaps =
    trendAdjustedConsumption > 0
      ? adjustedMargin / trendAdjustedConsumption
      : 0;
  const energyNeeded = useEnergyBudget
    ? (lapsRemainingRefuel + marginLaps) * avgVirtualEnergyPerLap
    : 0;
  const fuelDeficit = Math.max(0, fuelNeeded - fuelLevel);
  const ratio = fuelRatio && fuelRatio > 0 ? fuelRatio : recommendedFuelRatio;
  const energyDeficit = Math.max(0, energyNeeded - (energyBudgetPct ?? 0));
  const energyRefillNeeded = useEnergyBudget
    ? Math.max(energyDeficit, ratio && ratio > 0 ? fuelDeficit / ratio : 0)
    : 0;
  const plannedEnergyStopLaps = useEnergyBudget
    ? Math.max(1, Math.floor(Math.min(lapsWithFuel, lapsWithEnergy ?? 0) * 0.8))
    : 0;
  const energyAtPlannedStop = useEnergyBudget
    ? Math.max(
        0,
        energyBudgetPct - plannedEnergyStopLaps * avgVirtualEnergyPerLap
      )
    : 0;
  const energyToAdd = useEnergyBudget
    ? Math.min(
        energyRefillNeeded,
        Math.max(0, (maxVirtualEnergy ?? 100) - energyAtPlannedStop)
      )
    : undefined;
  const plannedStopFuel = useEnergyBudget
    ? Math.max(0, fuelLevel - plannedEnergyStopLaps * trendAdjustedConsumption)
    : undefined;

  const canFinish =
    !energyUnverified &&
    fuelLevel >= fuelNeeded &&
    (!useEnergyBudget || energyBudgetPct >= energyNeeded);

  // Calculate pit window with trend adjustment
  const lapsWithBudget = useEnergyBudget
    ? Math.min(lapsWithFuel, lapsWithEnergy ?? 0)
    : lapsWithFuel;
  const pitWindowOpen = lap + 1;
  const pitWindowClose = Math.max(
    pitWindowOpen,
    lap + Math.floor(lapsWithBudget * 0.8)
  ); // 80% of estimated laps

  // Target consumption for fuel saving (Use realistic lapsRemaining)
  const targetConsumption = lapsRemaining > 0 ? fuelLevel / lapsRemaining : 0;

  // Calculate fuel at finish
  const fuelAtFinish = fuelLevel - lapsRemaining * trendAdjustedConsumption;

  const { projectedLapUsage } = basis;

  // Detailed log for debug
  if (DEBUG_LOGGING) {
    if (basis.isLapDistPctReset) {
      logger.info(
        `[FuelCalculator] RESET STATE - lapDistPct: ${lapDistPct?.toFixed(4)}, ` +
          `Projection: ${projectedLapUsage.toFixed(3)}L, ` +
          `Using lastLapUsage: ${lastLapUsage.toFixed(3)}L`
      );
    } else if (lap !== useFuelStore.getState().lastLap) {
      logger.info(`[FuelCalculator] DEBUG:`, {
        fuelLevel,
        fuelLevelPct,
        tankCapacity: fuelTankCapacity,
        calculatedFromPct:
          fuelLevelPct && fuelLevelPct > 0 ? fuelLevel / fuelLevelPct : 'N/A',
        fuelTankCapacityFromSession,
        sessionLapsRemain,
        sessionTimeRemain,
        avgLapTime,
        lapsRemaining: lapsRemaining,
        calculatedProjection: projectedLapUsage,
      });
    }
  }

  // Calculate laps range with trend adjustment
  const lapsRange: [number, number] = [
    Math.max(0, Math.floor(lapsRemaining * 0.9)), // -10%
    Math.ceil(lapsRemaining * 1.1) + 1, // +10%
  ];

  // Calculate stops remaining with trend adjustment
  let stopsRemaining: number | undefined;
  let lapsPerStint: number | undefined;

  if (fuelTankCapacity > 0 && trendAdjustedConsumption > 0) {
    lapsPerStint = fuelTankCapacity / trendAdjustedConsumption;
  }

  if (
    !energyUnverified &&
    lapsRemaining > 0 &&
    fuelTankCapacity > 0 &&
    trendAdjustedConsumption > 0 &&
    fuelLevel >= 0
  ) {
    if (canFinish) {
      stopsRemaining = 0;
    } else {
      const fuelDeficit = Math.max(0, fuelNeeded - fuelLevel);
      stopsRemaining = Math.ceil(fuelDeficit / fuelTankCapacity);
      if (useEnergyBudget) {
        const maxEnergy = maxVirtualEnergy ?? 100;
        const targetLaps = lapsRemainingRefuel + marginLaps;
        let fuel = fuelLevel;
        let energy = energyBudgetPct ?? 0;
        let coveredLaps = 0;
        let energyStops = 0;
        let firstPostStopStint: number | undefined;
        let feasiblePlan = true;
        let firstStint = true;
        while (coveredLaps < targetLaps && energyStops < 100) {
          const available = Math.max(
            0,
            Math.min(
              fuel / trendAdjustedConsumption,
              energy / avgVirtualEnergyPerLap
            )
          );
          const stint = firstStint
            ? Math.min(available, plannedEnergyStopLaps)
            : available;
          firstStint = false;
          coveredLaps += stint;
          fuel = Math.max(0, fuel - stint * trendAdjustedConsumption);
          energy = Math.max(0, energy - stint * avgVirtualEnergyPerLap);
          if (coveredLaps >= targetLaps) break;
          energyStops += 1;
          const energyAdded = Math.max(0, maxEnergy - energy);
          energy += energyAdded;
          fuel = Math.min(fuelTankCapacity, fuel + energyAdded * (ratio ?? 0));
          firstPostStopStint ??= Math.min(
            fuel / trendAdjustedConsumption,
            energy / avgVirtualEnergyPerLap
          );
        }
        feasiblePlan = coveredLaps >= targetLaps;
        stopsRemaining = feasiblePlan
          ? Math.max(stopsRemaining, energyStops)
          : undefined;
        lapsPerStint = firstPostStopStint ?? lapsPerStint;
      }
    }
  }

  // Calculate fuel to add
  let fuelToAdd = 0;
  if (useEnergyBudget) {
    fuelToAdd = Math.min(
      Math.max(0, fuelTankCapacity - (plannedStopFuel ?? 0)),
      (energyToAdd ?? 0) * (ratio ?? 0)
    );
  } else if (stopsRemaining !== undefined && stopsRemaining > 1) {
    fuelToAdd = Math.max(0, fuelTankCapacity - fuelLevel);
  } else {
    fuelToAdd = Math.max(0, fuelNeeded - fuelLevel);
  }

  // Calculate target scenarios
  const targetScenarios: FuelCalculation['targetScenarios'] = [];
  if (!energyUnverified && lapsWithBudget >= 0.5) {
    const currentLapTarget = Math.floor(lapsWithBudget);
    const scenarios: number[] = [];

    if (currentLapTarget > 1) {
      scenarios.push(currentLapTarget - 1);
    }
    scenarios.push(currentLapTarget);
    scenarios.push(currentLapTarget + 1);

    for (const lapCount of scenarios) {
      if (lapCount > 0) {
        let fuelPerLap = fuelLevel / lapCount;
        if (
          isEnergyLimited &&
          avgVirtualEnergyPerLap > 0 &&
          ratio &&
          energyBudgetPct !== undefined
        ) {
          const energyPerLap = energyBudgetPct / lapCount;
          fuelPerLap = Math.max(fuelPerLap, energyPerLap * ratio);
        }
        targetScenarios.push({
          laps: lapCount,
          fuelPerLap,
          isCurrentTarget: lapCount === currentLapTarget,
        });
      }
    }
  }

  // Calculate earliest pit lap
  let earliestPitLap: number | undefined;
  if (
    stopsRemaining !== undefined &&
    stopsRemaining > 0 &&
    lapsPerStint !== undefined &&
    lapsPerStint > 0
  ) {
    const maxLapsWithAllStops = lapsPerStint * stopsRemaining;
    const excessCapacity = maxLapsWithAllStops - lapsRemaining;

    if (excessCapacity >= 0) {
      earliestPitLap = lap + 1;
    } else {
      const minLapsBeforePit = Math.ceil(-excessCapacity);
      earliestPitLap = lap + Math.max(1, minLapsBeforePit);
    }

    if (earliestPitLap > pitWindowClose) {
      earliestPitLap = Math.floor(pitWindowClose);
    }
  }

  return {
    fuelLevel,
    lastLapUsage,
    currentLapUsage,
    projectedLapUsage,
    avgLaps,
    avg10Laps,
    avgAllGreenLaps,
    minLapUsage,
    maxLapUsage,
    maxQualify: qualifyConsumption,
    lapsWithFuel,
    lapsWithBudget: energyUnverified ? undefined : lapsWithBudget,
    lapsRemaining,
    totalLaps,
    currentLap: lap,
    fuelToFinish: fuelNeeded,
    fuelToAdd,
    plannedStopFuel,
    pitWindowOpen,
    pitWindowClose,
    canFinish,
    targetConsumption,
    confidence,
    fuelAtFinish,
    avgLapTime,
    sessionTimeTotal,
    stopsRemaining,
    lapsPerStint,
    targetScenarios,
    earliestPitLap,
    fuelTankCapacity,
    lastFinishedLap: lapsToUse.length > 0 ? lapsToUse[0].lapNumber : undefined,
    fuelStatus,
    lapsRange,
    virtualEnergy: isEnergyLimited ? virtualEnergyPct : undefined,
    maxVirtualEnergy: isEnergyLimited ? (maxVirtualEnergy ?? 100) : undefined,
    isEnergyLimited,
    energyUnverified,
    lastLapVirtualEnergyUsage: basis.lastLapVirtualEnergyUsage,
    avgVirtualEnergyPerLap: useEnergyBudget
      ? avgVirtualEnergyPerLap
      : undefined,
    lapsWithEnergy,
    energyToFinish: useEnergyBudget ? energyNeeded : undefined,
    energyToAdd,
    currentFuelRatio:
      isEnergyLimited && fuelRatio && fuelRatio > 0 ? fuelRatio : undefined,
    recommendedFuelRatio,
  };
};

/** After the checkered flag there is nothing left to plan for. */
export const finishedRace = (
  calculation: FuelCalculation
): FuelCalculation => ({
  ...calculation,
  rangeOnly: false,
  lapsRemaining: 0,
  fuelToFinish: 0,
  fuelToAdd: 0,
  energyToFinish: 0,
  energyToAdd: 0,
  canFinish: true,
  fuelStatus: 'safe',
  stopsRemaining: 0,
  confidence: 'high',
});
