import { describe, it, expect } from 'vitest';
import { GlobalFlags, type FuelLapData } from '@irdashies/types';
import { validateLap, isGreenFlag } from './lapValidity';

describe('validateLap', () => {
  it('should return false for invalid fuel values', () => {
    expect(validateLap(0, 100, [])).toBe(false);
    expect(validateLap(-1, 100, [])).toBe(false);
  });

  it('should return false for invalid lap times', () => {
    expect(validateLap(2.5, 0, [])).toBe(false);
    expect(validateLap(2.5, -1, [])).toBe(false);
  });

  it('should return true for first laps with no history', () => {
    expect(validateLap(2.5, 90, [])).toBe(true);
    expect(validateLap(2.5, 90, [mockLap(1, 2.4, 89)])).toBe(true);
  });

  it('should detect outliers using IQR method', () => {
    const recentLaps = [
      mockLap(1, 2.4, 90),
      mockLap(2, 2.5, 91),
      mockLap(3, 2.5, 89),
      mockLap(4, 2.5, 90),
      mockLap(5, 2.6, 91),
    ];

    // Mean is 2.5. Tolerance (15%) is 0.375.
    // Bounds: [2.125, 2.875]
    expect(validateLap(2.5, 90, recentLaps)).toBe(true);
    expect(validateLap(2.8, 90, recentLaps)).toBe(true);
    expect(validateLap(5.0, 90, recentLaps)).toBe(false); // Outlier
  });
});

describe('isGreenFlag', () => {
  it('keeps unflagged and green laps in the baseline', () => {
    expect(isGreenFlag(0)).toBe(true);
    expect(isGreenFlag(GlobalFlags.Green)).toBe(true);
  });

  it.each([GlobalFlags.Caution, GlobalFlags.CautionWaving, GlobalFlags.Black])(
    'excludes laps with flag %i even when combined with green',
    (flag) => {
      expect(isGreenFlag(flag | GlobalFlags.Green)).toBe(false);
    }
  );
});

function mockLap(
  lapNumber: number,
  fuelUsed: number,
  lapTime: number,
  overrides?: Partial<FuelLapData>
): FuelLapData {
  return {
    lapNumber,
    fuelUsed,
    lapTime,
    isGreenFlag: true,
    isValidForCalc: true,
    isOutLap: false,
    timestamp: Date.now(),
    ...overrides,
  };
}
