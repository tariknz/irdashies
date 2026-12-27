import { GlobalFlags, type FuelLapData } from '@irdashies/types';

export function calculateSimpleAverage(laps: FuelLapData[]): number {
  if (laps.length === 0) return 0;
  let sum = 0;
  for (const lap of laps) {
    sum += lap.fuelUsed;
  }
  return sum / laps.length;
}

export function calculateAvgLapTime(laps: FuelLapData[]): number {
  if (laps.length === 0) return 0;
  let sum = 0;
  for (const lap of laps) {
    sum += lap.lapTime;
  }
  return sum / laps.length;
}

export function findFuelMinMax(laps: FuelLapData[]): {
  min: number;
  max: number;
} {
  if (laps.length === 0) return { min: 0, max: 0 };

  let min = laps[0].fuelUsed;
  let max = laps[0].fuelUsed;

  for (let i = 1; i < laps.length; i++) {
    const fuel = laps[i].fuelUsed;
    if (fuel < min) min = fuel;
    if (fuel > max) max = fuel;
  }

  return { min, max };
}

export function isCheckeredFlag(sessionFlags: number): boolean {
  return (sessionFlags & GlobalFlags.Checkered) !== 0;
}

export function isFinalLap(sessionFlags: number): boolean {
  return (sessionFlags & (GlobalFlags.White | GlobalFlags.Checkered)) !== 0;
}

export function getGreenFlagLaps(laps: FuelLapData[]): FuelLapData[] {
  const result: FuelLapData[] = [];
  for (const lap of laps) {
    if (lap.isGreenFlag) {
      result.push(lap);
    }
  }
  return result;
}
