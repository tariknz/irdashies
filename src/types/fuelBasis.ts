import type { FuelLapData } from './fuelCalculatorBridge';

/**
 * Lap statistics that every Fuel Calculator instance shares. None of them
 * depends on an instance's settings.
 */
export interface FuelLapStatistics {
  /** Valid laps, newest first, without out- and in-laps when there are any. */
  lapsToUse: readonly FuelLapData[];
  validLapCount: number;
  lastLapUsage: number;
  avg10Laps: number;
  avgAllGreenLaps: number;
  minLapUsage: number;
  maxLapUsage: number;
  fuelTankCapacity: number;
  avgLapTime: number;
  /** Recent against older consumption, in percent. */
  consumptionTrend: number;
}

/**
 * The fuel inputs and lap statistics a window works out once, for all of its
 * Fuel Calculator instances to apply their own settings to.
 */
export interface FuelBasis {
  fuelLevel?: number;
  fuelLevelPct?: number;
  lap?: number;
  lapDistPct?: number;
  sessionLapsRemain?: number;
  sessionTimeRemain?: number;
  sessionTimeTotal?: number;
  sessionFlags?: number;
  sessionLaps?: number | string;
  sessionType?: string;
  isRace: boolean;
  hasValidRaceEstimate: boolean;
  calculatedTotalRaceLaps: number;
  estimatedLapsRemaining: number;
  fuelTankCapacityFromSession?: number;
  lapStartFuel: number;
  qualifyConsumption: number | null;
  projectedLapUsage: number;
  isLapDistPctReset: boolean;
  currentLapUsage: number;
  virtualEnergyPct?: number;
  maxVirtualEnergy?: number;
  fuelRatio?: number;
  lastLapVirtualEnergyUsage?: number;
  avgVirtualEnergyPerLap?: number;
  /** Unset until the inputs are complete and there is a valid lap. */
  laps?: FuelLapStatistics;
}

export interface FuelEngineMemory {
  loadedContext: string | null;
  lapsRead: string | null;
  qualifyRead: string | null;
  readFailures: number;
  savedQualify: { context: string; value: number } | null;
  savedLapKeys: Set<string>;
  pendingLapKeys: Set<string>;
  checkFlagLap: number | null;
  wasOnTrack: boolean | undefined;
}
