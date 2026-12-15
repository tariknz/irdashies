import { describe, expect, it } from 'vitest';
import type { FuelLapData, FuelProjectionSnapshot } from '@irdashies/types';
import { applyFuelSettings, buildFuelBasis, finishedRace } from './fuelBasis';

const lap = (lapNumber: number, fuelUsed: number): FuelLapData => ({
  lapNumber,
  fuelUsed,
  lapTime: 90,
  isGreenFlag: true,
  isValidForCalc: true,
  isOutLap: false,
  isInLap: false,
  wasTowed: false,
  timestamp: lapNumber * 100,
  sessionNum: 0,
});

const snapshot = (
  completedLaps: readonly FuelLapData[]
): FuelProjectionSnapshot =>
  ({
    isReplay: false,
    fuelLevel: 40,
    fuelLevelPct: 0.4,
    currentLap: 5,
    lapDistPct: 0.5,
    currentLapUsage: 1,
    projectedLapUsage: 3,
    lastLapUsage: completedLaps[0]?.fuelUsed ?? 0,
    sessionLapsRemain: 10,
    sessionTimeRemain: 900,
    sessionTimeTotal: 1800,
    sessionFlags: 0,
    sessionState: 4,
    sessionNum: 0,
    sessionLaps: 15,
    calculatedTotalRaceLaps: 15,
    estimatedLapsRemaining: 0,
    hasValidRaceEstimate: false,
    isFixedLapRace: true,
    sessionType: 'Race',
    isOnTrack: true,
    fuelTankCapacity: 100,
    completedLaps,
    engine: {
      accumulatedRefuel: 0,
      isLapDistPctReset: false,
      lapCrossingTime: 0,
      lapStartFuel: 41,
      lastLap: 5,
      lastLapDistPct: 0.5,
      lastSessionFlags: 0,
      wasOnPitRoad: false,
    },
  }) as FuelProjectionSnapshot;

describe('buildFuelBasis', () => {
  it('has no lap statistics before there is a projection', () => {
    const basis = buildFuelBasis(undefined, [], null);

    expect(basis.laps).toBeUndefined();
    expect(applyFuelSettings(basis, 0.3)).toMatchObject({
      fuelLevel: 0,
      avgLaps: 0,
      fuelTankCapacity: 60,
    });
  });

  it('merges stored history behind the live laps, newest first', () => {
    const stored = { ...lap(9, 5), timestamp: 1, isHistorical: true };
    const basis = buildFuelBasis(
      snapshot([lap(4, 3), lap(3, 2)]),
      [stored],
      null
    );

    expect(basis.laps?.lapsToUse.map((l) => l.lapNumber)).toEqual([4, 3, 9]);
    expect(basis.laps?.validLapCount).toBe(3);
    expect(basis.laps?.avg10Laps).toBeCloseTo(10 / 3);
  });
});

describe('applyFuelSettings', () => {
  const basis = buildFuelBasis(
    snapshot([lap(4, 3), lap(3, 2), lap(2, 1)]),
    [],
    null
  );

  it('averages the number of laps the instance asks for', () => {
    expect(applyFuelSettings(basis, 0.3, { avgLapsCount: 1 })?.avgLaps).toBe(3);
    expect(applyFuelSettings(basis, 0.3, { avgLapsCount: 3 })?.avgLaps).toBe(2);
  });

  it('adds the instance safety margin to the fuel needed', () => {
    const small = applyFuelSettings(basis, 0.3)?.fuelToFinish ?? 0;
    const large = applyFuelSettings(basis, 1.3)?.fuelToFinish ?? 0;

    expect(large - small).toBeCloseTo(1 * 1.3);
  });

  it('leaves the basis untouched', () => {
    const before = structuredClone(basis);
    applyFuelSettings(basis, 2, { avgLapsCount: 1, fuelUnits: 'gal' });

    expect(basis).toEqual(before);
  });
});

describe('finishedRace', () => {
  it('leaves nothing to plan for', () => {
    const calculation = applyFuelSettings(
      buildFuelBasis(snapshot([lap(4, 3)]), [], null),
      0.3
    );
    expect(calculation).not.toBeNull();
    if (!calculation) return;

    expect(finishedRace(calculation)).toMatchObject({
      lapsRemaining: 0,
      fuelToAdd: 0,
      canFinish: true,
      stopsRemaining: 0,
    });
  });
});
