import { describe, it, expect } from 'vitest';
import {
  calculateSimpleAverage,
  calculateAvgLapTime,
  findFuelMinMax,
  getGreenFlagLaps,
  isCheckeredFlag,
  isFinalLap,
} from './fuelCalculations';
import { GlobalFlags, type FuelLapData } from '@irdashies/types';

describe('fuelCalculations', () => {
  describe('calculateSimpleAverage', () => {
    it('should return 0 for empty array', () => {
      expect(calculateSimpleAverage([])).toBe(0);
    });

    it('should calculate correct average', () => {
      const laps = [
        mockLap(1, 2.0, 90),
        mockLap(2, 2.5, 90),
        mockLap(3, 3.0, 90),
      ];
      expect(calculateSimpleAverage(laps)).toBe(2.5);
    });
  });

  describe('calculateAvgLapTime', () => {
    it('should return 0 for empty array', () => {
      expect(calculateAvgLapTime([])).toBe(0);
    });

    it('should calculate correct average lap time', () => {
      const laps = [
        mockLap(1, 2.0, 88),
        mockLap(2, 2.5, 90),
        mockLap(3, 3.0, 92),
      ];
      expect(calculateAvgLapTime(laps)).toBe(90);
    });
  });

  describe('findFuelMinMax', () => {
    it('should return 0,0 for empty array', () => {
      expect(findFuelMinMax([])).toEqual({ min: 0, max: 0 });
    });

    it('should find correct min and max', () => {
      const laps = [
        mockLap(1, 2.0, 90),
        mockLap(2, 3.5, 90),
        mockLap(3, 1.5, 90),
        mockLap(4, 2.8, 90),
      ];
      expect(findFuelMinMax(laps)).toEqual({ min: 1.5, max: 3.5 });
    });

    it('should handle single lap', () => {
      const laps = [mockLap(1, 2.5, 90)];
      expect(findFuelMinMax(laps)).toEqual({ min: 2.5, max: 2.5 });
    });
  });

  describe('getGreenFlagLaps', () => {
    it('should filter to green flag laps only', () => {
      const laps = [
        mockLap(1, 2.0, 90, { isGreenFlag: true }),
        mockLap(2, 2.5, 90, { isGreenFlag: false }),
        mockLap(3, 2.3, 90, { isGreenFlag: true }),
      ];
      const result = getGreenFlagLaps(laps);
      expect(result.length).toBe(2);
      expect(result[0].lapNumber).toBe(1);
      expect(result[1].lapNumber).toBe(3);
    });
  });

  describe('session flags', () => {
    describe('isCheckeredFlag', () => {
      it('should detect checkered flag', () => {
        expect(isCheckeredFlag(GlobalFlags.Checkered)).toBe(true);
        expect(isCheckeredFlag(0)).toBe(false);
      });
    });

    describe('isFinalLap', () => {
      it('should detect white or checkered flag', () => {
        expect(isFinalLap(GlobalFlags.White)).toBe(true);
        expect(isFinalLap(GlobalFlags.Checkered)).toBe(true);
        expect(isFinalLap(GlobalFlags.White | GlobalFlags.Checkered)).toBe(
          true
        );
        expect(isFinalLap(0)).toBe(false);
        expect(isFinalLap(GlobalFlags.Green)).toBe(false);
      });
    });
  });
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
