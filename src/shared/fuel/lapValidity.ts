import type { FuelLapData } from '@irdashies/types';
import { GlobalFlags } from '../../types/irSdk/enums';

export const isGreenFlag = (flags: number): boolean =>
  (flags &
    (GlobalFlags.Caution | GlobalFlags.CautionWaving | GlobalFlags.Black)) ===
  0;

export const validateLap = (
  fuelUsed: number,
  lapTime: number,
  recentLaps: readonly FuelLapData[]
): boolean => {
  if (fuelUsed <= 0 || lapTime <= 0) return false;
  const valid = recentLaps.filter((lap) => lap.isValidForCalc);
  if (valid.length < 3) return true;
  const fuels = valid.map((lap) => lap.fuelUsed).sort((a, b) => a - b);
  const q1 = fuels[Math.floor(fuels.length * 0.25)];
  const q3 = fuels[Math.floor(fuels.length * 0.75)];
  const iqr = q3 - q1;
  const mean = fuels.reduce((sum, fuel) => sum + fuel, 0) / fuels.length;
  return (
    (fuelUsed >= q1 - 2 * iqr && fuelUsed <= q3 + 2 * iqr) ||
    Math.abs(fuelUsed - mean) <= mean * 0.15
  );
};
