export type {
  FuelLapData,
  FuelConfig as FuelCalculatorSettings,
  BoxConfig,
} from '@irdashies/types';

/**
 * Complete fuel calculation result
 */
export interface FuelCalculation {
  /** Current fuel level (liters) */
  fuelLevel: number;
  /** Fuel used on the most recent completed lap (liters) */
  lastLapUsage: number;
  /** Fuel used so far in the current lap (liters) */
  currentLapUsage?: number;
  /** Projected fuel usage for the current lap (liters) */
  projectedLapUsage?: number;
  /** Average fuel consumption over customizable last N laps (liters) */
  avgLaps: number;
  /** Average fuel consumption over last 10 laps (liters) */
  avg10Laps: number;
  /** Average fuel consumption for all green flag laps (liters) */
  avgAllGreenLaps: number;
  /** Maximum fuel consumption from qualifying session (persisted) */
  maxQualify: number | null;
  /** Minimum fuel used in a single lap (liters) */
  minLapUsage: number;
  /** Maximum fuel used in a single lap (liters) */
  maxLapUsage: number;
  /** Estimated number of laps possible with current fuel */
  lapsWithFuel: number;
  /** Number of laps remaining in the session */
  lapsRemaining: number;
  /** Total laps in the session */
  totalLaps: number;
  /** Current lap number */
  currentLap: number;
  /** Total fuel needed to finish the race (liters) */
  fuelToFinish: number;
  /** Amount of fuel to add at next pit stop (liters) */
  fuelToAdd: number;
  /** Earliest lap to pit (current lap + 1) */
  pitWindowOpen: number;
  /** Latest lap to pit before running out of fuel */
  pitWindowClose: number;
  /** Whether current fuel is sufficient to finish */
  canFinish: boolean;
  /** Target fuel consumption per lap to finish with current fuel (liters) */
  targetConsumption: number;
  /** Confidence level in the calculations */
  confidence: 'high' | 'medium' | 'low' | 'very-low';
  /** Estimated fuel remaining at race finish (can be negative if insufficient fuel) */
  fuelAtFinish: number;
  /** Average lap time in seconds (for time until empty calculation) */
  avgLapTime: number;
  /** Total session time in seconds (for endurance strategy) */
  sessionTimeTotal?: number;
  /** Estimated number of pit stops remaining in the session */
  stopsRemaining?: number;
  /** Estimated laps per fuel stint (on a full tank) */
  lapsPerStint?: number;
  /** Target scenarios for making current fuel last different lap counts */
  targetScenarios?: {
    laps: number; // Target lap count (e.g., 19, 20, 21)
    fuelPerLap: number; // Required L/lap to achieve this (e.g., 2.63)
    isCurrentTarget: boolean; // True for the middle/current value
  }[];
  /** Earliest lap to pit while still being able to finish (for safety car strategy) */
  earliestPitLap?: number;
  /** Fuel tank capacity in liters (respecting session limits) */
  fuelTankCapacity?: number;
  /** The lap number of the last finished lap included in the calculation */
  lastFinishedLap?: number;
  /** Fuel safety status based on current level vs required */
  fuelStatus?: 'safe' | 'caution' | 'danger';
  /** Minimum and maximum number of laps estimated in the session at the current pace */
  lapsRange?: [number, number];
}

/** Available widgets for the Fuel Calculator */
export type FuelWidgetType =
  | 'fuelLevel'
  | 'lapsRemaining'
  | 'consumption'
  | 'pitWindow'
  | 'endurance'
  | 'scenarios'
  | 'graph'
  | 'confidence'
  | 'economyPredict'
  | 'fuelAtFinish';
