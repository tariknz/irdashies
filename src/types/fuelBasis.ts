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
  community?: { fuel?: number; energy?: number };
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
  raceStartTimeRemaining?: number;
  hasValidRaceEstimate: boolean;
  calculatedTotalRaceLaps: number;
  estimatedLapsRemaining: number;
  fuelTankCapacityFromSession?: number;
  lapStartFuel: number;
  qualifyConsumption: number | null;
  projectedLapUsage: number;
  isLapDistPctReset: boolean;
  currentLapUsage: number;
  /**
   * Virtual energy remaining, percent of budget. Only LMU cars whose
   * shared-memory block exports it; a fuel-limited car reports 0.
   */
  virtualEnergyPct?: number;
  /** The budget virtualEnergyPct counts down from (percent, usually 100). */
  maxVirtualEnergy?: number;
  /** Setup fuel ratio in litres per percent of virtual energy (LMU garage). */
  fuelRatio?: number;
  /** Virtual energy used on the most recent completed lap, percent. */
  lastLapVirtualEnergyUsage?: number;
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
