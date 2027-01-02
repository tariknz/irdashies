import { describe, expect, it } from 'vitest';
import {
  SessionState,
  TIMED_SESSION_LAPS,
  type FuelLapData,
  type FuelProjectionSnapshot,
} from '@irdashies/types';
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

  const lmuSnapshot = (
    overrides: Partial<FuelProjectionSnapshot> = {}
  ): FuelProjectionSnapshot => ({
    ...snapshot(
      Array.from({ length: 8 }, (_, index) => ({
        ...lap(8 - index, 4),
        virtualEnergyUsed: 4,
      }))
    ),
    currentLap: 9,
    sessionLaps: 84,
    fuelLevel: 19.1,
    virtualEnergyPct: 23,
    maxVirtualEnergy: 100,
    fuelRatio: 0.83,
    fuelTankCapacity: 120,
    sessionLapsRemain: 66.5,
    ...overrides,
  });

  it('averages the number of laps the instance asks for', () => {
    expect(applyFuelSettings(basis, 0.3, { avgLapsCount: 1 })?.avgLaps).toBe(3);
    expect(applyFuelSettings(basis, 0.3, { avgLapsCount: 3 })?.avgLaps).toBe(2);
  });

  it.each([
    [SessionState.GetInCar, 274.75],
    [SessionState.ParadeLaps, -1],
    [SessionState.Racing, -1],
    [SessionState.Racing, 898.87],
  ])(
    'uses stored pace for a timed start without class pace (state %s)',
    (state, time) => {
      const projection = {
        ...snapshot([]),
        sessionState: state,
        currentLap: 0,
        lapDistPct: 0.85,
        sessionLaps: 'unlimited',
        sessionLapsRemain: TIMED_SESSION_LAPS,
        sessionTimeTotal: 900,
        sessionTimeRemain: time,
        calculatedTotalRaceLaps: 0,
        isFixedLapRace: false,
      };
      const history = [{ ...lap(1, 3), isHistorical: true }];
      const result = applyFuelSettings(
        buildFuelBasis(projection, history, null),
        0
      );
      expect(result).toMatchObject({
        totalLaps: 10,
        lapsRemaining: 10,
        fuelAtFinish: 10,
      });
    }
  );

  it('ignores the LMU end clock when using stored pace in a fixed-lap race', () => {
    const projection = {
      ...snapshot([]),
      sessionState: SessionState.ParadeLaps,
      currentLap: 0,
      sessionLaps: '8',
      sessionLapsRemain: 8,
      sessionTimeTotal: 128,
      sessionTimeRemain: 604800,
      calculatedTotalRaceLaps: 0,
    };
    const history = [{ ...lap(1, 3), isHistorical: true }];
    expect(
      applyFuelSettings(buildFuelBasis(projection, history, null), 0)
    ).toMatchObject({
      totalLaps: 8,
      lapsRemaining: 8,
      fuelAtFinish: 16,
    });
  });

  it('retains the projected race distance while waiting for fuel history', () => {
    const projection = {
      ...snapshot([]),
      sessionState: SessionState.ParadeLaps,
      currentLap: 0,
      sessionLaps: 'unlimited',
      sessionLapsRemain: TIMED_SESSION_LAPS,
      sessionTimeRemain: -1,
      hasValidRaceEstimate: true,
      calculatedTotalRaceLaps: 12,
      estimatedLapsRemaining: 12,
      isFixedLapRace: false,
    };
    expect(
      applyFuelSettings(buildFuelBasis(projection, [], null), 0)
    ).toMatchObject({
      totalLaps: 12,
      lapsRemaining: 12,
    });
  });

  it('adds the instance safety margin to the fuel needed', () => {
    const small = applyFuelSettings(basis, 0.3)?.fuelToFinish ?? 0;
    const large = applyFuelSettings(basis, 1.3)?.fuelToFinish ?? 0;

    expect(large - small).toBeCloseTo(1 * 1.3);
  });

  it('counts stops across declining virtual-energy refills', () => {
    const calculation = applyFuelSettings(
      buildFuelBasis(
        lmuSnapshot({
          fuelLevelPct: 19.1 / 120,
          sessionLapsRemain: 66.5,
        }),
        [],
        null
      ),
      0
    );

    expect(calculation?.stopsRemaining).toBe(5);
  });

  it('does not publish an incomplete virtual-energy stop plan', () => {
    const calculation = applyFuelSettings(
      buildFuelBasis(lmuSnapshot({ sessionLapsRemain: 199.5 }), [], null),
      0
    );

    expect(calculation?.stopsRemaining).toBeUndefined();
  });

  it('derives fuel to add from the bounded virtual-energy refill', () => {
    const calculation = applyFuelSettings(
      buildFuelBasis(
        lmuSnapshot({
          fuelLevelPct: 19.1 / 120,
          sessionLapsRemain: 25.5,
        }),
        [],
        null
      ),
      0
    );

    expect(calculation?.energyToAdd).toBeCloseTo(89, 5);
    expect(calculation?.fuelToAdd).toBeCloseTo(89 * 0.83, 5);
    expect(calculation?.fuelToAdd).toBeLessThan(85.15);
  });

  it('plans the first energy stop at the pit-window close', () => {
    const calculation = applyFuelSettings(
      buildFuelBasis(
        lmuSnapshot({
          completedLaps: Array.from({ length: 8 }, (_, index) => ({
            ...lap(8 - index, 5),
            virtualEnergyUsed: 5,
          })),
          currentLap: 9,
          lapDistPct: 0.5,
          fuelLevel: 100,
          fuelLevelPct: 1,
          virtualEnergyPct: 100,
          fuelRatio: 1,
          fuelTankCapacity: 100,
          sessionLapsRemain: 37.5,
        }),
        [],
        null
      ),
      0
    );

    expect(calculation?.pitWindowClose).toBe(25);
    expect(calculation?.stopsRemaining).toBe(2);
    expect(calculation?.energyToAdd).toBeCloseTo(80, 5);
    expect(calculation?.plannedStopFuel).toBeCloseTo(20, 5);
    expect(calculation?.fuelToAdd).toBeCloseTo(80, 5);
  });

  it('leaves energy-dependent advice unknown until consumption is measured', () => {
    const calculation = applyFuelSettings(
      buildFuelBasis(
        lmuSnapshot({
          completedLaps: Array.from({ length: 8 }, (_, index) =>
            lap(8 - index, 4)
          ),
          fuelLevel: 100,
          fuelLevelPct: 1,
          virtualEnergyPct: 80,
          sessionLapsRemain: 5.5,
        }),
        [],
        null
      ),
      0
    );

    expect(calculation?.energyUnverified).toBe(true);
    expect(calculation?.canFinish).toBe(false);
    expect(calculation?.stopsRemaining).toBeUndefined();
    expect(calculation?.lapsWithBudget).toBeUndefined();
    expect(calculation?.targetScenarios).toEqual([]);
  });

  it('bounds target pit scenarios by virtual energy when it is tighter than fuel', () => {
    const calculation = applyFuelSettings(
      buildFuelBasis(
        lmuSnapshot({
          fuelLevel: 100,
          fuelLevelPct: 100 / 120,
          virtualEnergyPct: 20,
          sessionLapsRemain: 10.5,
        }),
        [],
        null
      ),
      0
    );

    expect(calculation?.lapsWithBudget).toBeCloseTo(5, 5);
    expect(
      calculation?.targetScenarios?.map((scenario) => scenario.laps)
    ).toEqual([4, 5, 6]);
    expect(
      calculation?.targetScenarios?.filter(
        (scenario) => scenario.isCurrentTarget
      )
    ).toMatchObject([{ laps: 5 }]);
  });

  it('shows the planned virtual-energy fuel addition on multi-stop races', () => {
    const calculation = applyFuelSettings(
      buildFuelBasis(
        lmuSnapshot({
          completedLaps: Array.from({ length: 8 }, (_, index) => ({
            ...lap(8 - index, 5),
            virtualEnergyUsed: 5,
          })),
          fuelLevel: 100,
          fuelLevelPct: 1,
          virtualEnergyPct: 100,
          fuelRatio: 1,
          fuelTankCapacity: 100,
          sessionLapsRemain: 54.5,
        }),
        [],
        null
      ),
      0
    );

    expect(calculation?.stopsRemaining).toBe(2);
    expect(calculation?.energyToAdd).toBeCloseTo(80, 5);
    expect(calculation?.fuelToAdd).toBeCloseTo(80, 5);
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

it('uses community consumption before a measured lap without inventing a lap or enabling VE on fuel-only cars', () => {
  const community = { fuel: 4, energy: 5 };
  const empty = snapshot([]);
  const project = (data: FuelProjectionSnapshot) =>
    applyFuelSettings(buildFuelBasis(data, [], null, community), 0);
  expect(project(empty)).toMatchObject({
    avgLaps: 4,
    lapsWithFuel: 10,
    lastLapUsage: 0,
    isEnergyLimited: false,
    confidence: 'very-low',
  });
  const energy = { ...empty, virtualEnergyPct: 40, maxVirtualEnergy: 100 };
  expect(project(energy)).toMatchObject({
    lapsWithBudget: 8,
    avgVirtualEnergyPerLap: 5,
  });
  expect(
    project({
      ...energy,
      completedLaps: [{ ...lap(1, 2), virtualEnergyUsed: 4 }],
    })
  ).toMatchObject({
    avgLaps: 2,
    lapsWithBudget: 10,
    avgVirtualEnergyPerLap: 4,
  });
  expect(project({ ...energy, isReplay: true })?.avgLaps).toBe(0);
});

it.each([37, 77])(
  'keeps community range separate from timed race distance with %i L',
  (fuelLevel) => {
    const timed = {
      ...snapshot([]),
      currentLap: 1,
      sessionState: SessionState.Racing,
      sessionLaps: 'unlimited',
      sessionLapsRemain: TIMED_SESSION_LAPS,
      sessionTimeRemain: 3600,
      calculatedTotalRaceLaps: 0,
      isFixedLapRace: false,
      fuelLevel,
      virtualEnergyPct: 40,
      maxVirtualEnergy: 100,
    };
    const project = (data: FuelProjectionSnapshot) =>
      applyFuelSettings(
        buildFuelBasis(data, [], null, { fuel: 4, energy: 5 }),
        0
      );
    for (const currentLap of [1, 0]) {
      expect(project({ ...timed, currentLap })).toMatchObject({
        rangeOnly: true,
        avgLaps: 4,
        lapsWithFuel: fuelLevel / 4,
        lapsWithBudget: 8,
        lapsRemaining: 0,
        totalLaps: 0,
        canFinish: false,
        stopsRemaining: undefined,
        targetScenarios: [],
        fuelToFinish: 0,
      });
    }
    expect(
      project({
        ...timed,
        virtualEnergyPct: undefined,
        maxVirtualEnergy: undefined,
      })
    ).toMatchObject({
      rangeOnly: true,
      canFinish: false,
      stopsRemaining: undefined,
      lapsWithBudget: fuelLevel / 4,
    });
    expect(
      project({
        ...timed,
        hasValidRaceEstimate: true,
        calculatedTotalRaceLaps: 41,
        estimatedLapsRemaining: 40,
      })
    ).toMatchObject({
      lapsRemaining: 40,
      totalLaps: 41,
      canFinish: false,
    });
  }
);

it('shows community energy range without inventing fuel consumption or a combined strategy', () => {
  const data = { ...snapshot([]), virtualEnergyPct: 40, maxVirtualEnergy: 100 };
  const result = applyFuelSettings(
    buildFuelBasis(data, [], null, { energy: 5 }),
    0
  );
  expect(result).toMatchObject({
    avgVirtualEnergyPerLap: 5,
    lapsWithEnergy: 8,
    rangeOnly: true,
    avgLaps: 0,
    canFinish: false,
  });
  expect(result?.lapsWithBudget).toBeUndefined();
  expect(result?.stopsRemaining).toBeUndefined();
  expect(result?.energyToAdd).toBeUndefined();
  expect(
    applyFuelSettings(buildFuelBasis(snapshot([]), [], null, { energy: 5 }), 0)
      ?.isEnergyLimited
  ).toBe(false);
});

it.each([
  [1, 0.8, 40, 'danger'],
  [40, 0.8, 5, 'danger'],
  [40, 0.4, 40, 'caution'],
  [40, 0.8, 40, 'safe'],
] as const)(
  'keeps warnings for %i L, %f tank fraction and %i percent energy without pace',
  (fuelLevel, fuelLevelPct, virtualEnergyPct, fuelStatus) => {
    const data = {
      ...snapshot([]),
      fuelLevel,
      fuelLevelPct,
      virtualEnergyPct,
      maxVirtualEnergy: 100,
      sessionLapsRemain: TIMED_SESSION_LAPS,
      sessionLaps: 'unlimited',
      isFixedLapRace: false,
    };
    expect(
      applyFuelSettings(
        buildFuelBasis(data, [], null, { fuel: 4, energy: 5 }),
        0
      )
    ).toMatchObject({ rangeOnly: true, fuelStatus });
  }
);

it.each([
  'Practice',
  'Offline Testing',
  'Lone Qualify',
  'Private Qualify',
  'Open Qualify',
])(
  'keeps timed %s range separate from session distance until pace is known',
  (sessionType) => {
    const project = (fuelLevel: number, laps: FuelLapData[] = []) =>
      applyFuelSettings(
        buildFuelBasis(
          {
            ...snapshot(laps),
            sessionType,
            fuelLevel,
            fuelLevelPct: fuelLevel / 100,
            sessionLaps: 'unlimited',
            sessionLapsRemain: TIMED_SESSION_LAPS,
            isFixedLapRace: false,
            calculatedTotalRaceLaps: 0,
          },
          [],
          null,
          { fuel: 4 }
        ),
        0
      );
    for (const level of [20, 40]) {
      expect(project(level)).toMatchObject({
        rangeOnly: true,
        lapsWithFuel: level / 4,
        lapsRemaining: 0,
        totalLaps: 0,
        stopsRemaining: undefined,
        fuelStatus: 'safe',
      });
    }
    expect(project(15)?.fuelStatus).toBe('caution');
    expect(project(3)?.fuelStatus).toBe('danger');
    const measured = project(20, [lap(4, 4)]);
    expect(measured?.rangeOnly).toBeFalsy();
    expect(measured?.lapsRemaining).toBe(11);
  }
);
