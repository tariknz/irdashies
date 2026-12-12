import type { FuelLapData } from './fuelCalculatorBridge';

export interface FuelLapStatistics {
  lapsToUse: readonly FuelLapData[];
  validLapCount: number;
  lastLapUsage: number;
  avg10Laps: number;
  avgAllGreenLaps: number;
  minLapUsage: number;
  maxLapUsage: number;
  fuelTankCapacity: number;
  avgLapTime: number;
  consumptionTrend: number;
}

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
