import { describe, expect, it, vi } from 'vitest';
import { SessionState, type Session, type Telemetry } from '@irdashies/types';
import { FuelProjectionProcessor } from './FuelProjectionProcessor';

const frame = (values: Record<string, number | boolean>): Telemetry =>
  Object.fromEntries(
    Object.entries(values).map(([key, entry]) => [key, { value: [entry] }])
  ) as unknown as Telemetry;

describe('FuelProjectionProcessor', () => {
  it('keeps the car name when league mode hides the player', () => {
    const processor = new FuelProjectionProcessor();
    processor.init({
      DriverInfo: {
        DriverCarIdx: 0,
        Drivers: [{ CarIdx: 1, CarPath: 'other' }],
        LeagueHiddenDrivers: [{ CarIdx: 0, CarPath: 'bmwm4gt3' }],
      },
    } as unknown as Session);
    processor.onFrame(frame({ FuelLevel: 40, SessionNum: 0, SessionTime: 1 }));
    expect(processor.snapshot().carName).toBe('bmwm4gt3');
  });

  it('projects live usage and records a completed green lap', () => {
    const lapCompleted = vi.fn();
    const processor = new FuelProjectionProcessor({
      persistence: { lapCompleted, saveLap: vi.fn() },
    });
    processor.init({} as Session);

    processor.onFrame(
      frame({
        FuelLevel: 40,
        Lap: 1,
        LapDistPct: 0.01,
        OnPitRoad: 0,
        PlayerCarTowTime: 0,
        SessionFlags: 4,
        SessionNum: 0,
        SessionTime: 10,
      })
    );
    processor.onFrame(
      frame({
        FuelLevel: 38,
        Lap: 1,
        LapDistPct: 0.75,
        OnPitRoad: 0,
        PlayerCarTowTime: 0,
        SessionFlags: 4,
        SessionNum: 0,
        SessionTime: 70,
      })
    );

    expect(processor.snapshot().currentLapUsage).toBe(2);
    expect(processor.snapshot().projectedLapUsage).toBeGreaterThan(0);

    processor.onFrame(
      frame({
        FuelLevel: 37,
        Lap: 2,
        LapDistPct: 0.01,
        OnPitRoad: 0,
        PlayerCarTowTime: 0,
        SessionFlags: 4,
        SessionNum: 0,
        SessionTime: 100,
      })
    );

    expect(processor.snapshot().lastLapUsage).toBe(3);
    expect(processor.snapshot().completedLaps).toHaveLength(1);
    expect(lapCompleted).toHaveBeenCalledOnce();
  });

  it('tracks virtual energy for LMU energy-limited cars', () => {
    const processor = new FuelProjectionProcessor();
    processor.init({
      LmuRest: { maxVirtualEnergy: 100, fuelRatio: 0.85 },
    } as unknown as Session);

    processor.onFrame(
      frame({
        FuelLevel: 40,
        Lap: 1,
        LapDistPct: 0.01,
        SessionFlags: 4,
        SessionNum: 0,
        SessionTime: 10,
        LmuRefuelTargetIsVirtualEnergy: true,
        LmuVirtualEnergy: 0.8,
      })
    );

    expect(processor.snapshot()).toMatchObject({
      virtualEnergyPct: 80,
      maxVirtualEnergy: 100,
      fuelRatio: 0.85,
    });

    processor.onFrame(
      frame({
        FuelLevel: 38.5,
        Lap: 1,
        LapDistPct: 0.5,
        SessionFlags: 4,
        SessionNum: 0,
        SessionTime: 50,
        LmuVirtualEnergy: 0.72,
      })
    );

    expect(processor.snapshot().currentLapVirtualEnergyUsage).toBeCloseTo(8, 5);

    processor.onFrame(
      frame({
        FuelLevel: 37,
        Lap: 2,
        LapDistPct: 0.01,
        SessionFlags: 4,
        SessionNum: 0,
        SessionTime: 100,
        LmuVirtualEnergy: 0.65,
      })
    );

    expect(processor.snapshot().lastLapVirtualEnergyUsage).toBeCloseTo(15, 5);
    expect(
      processor.snapshot().completedLaps[0]?.virtualEnergyUsed
    ).toBeCloseTo(15, 5);
  });

  it('reports no virtual energy when the channel is absent', () => {
    const processor = new FuelProjectionProcessor();
    processor.init({} as Session);

    processor.onFrame(
      frame({
        FuelLevel: 40,
        Lap: 1,
        LapDistPct: 0.01,
        SessionFlags: 4,
        SessionNum: 0,
        SessionTime: 10,
      })
    );

    expect(processor.snapshot().virtualEnergyPct).toBeUndefined();
    expect(processor.snapshot().currentLapVirtualEnergyUsage).toBeUndefined();
  });

  it('uses each heat lap limit after qualifying and race transitions', () => {
    const processor = new FuelProjectionProcessor();
    processor.init({
      SessionInfo: {
        Sessions: [
          { SessionNum: 0, SessionType: 'Lone Qualify', SessionLaps: 2 },
          { SessionNum: 1, SessionType: 'Race', SessionLaps: 8 },
          { SessionNum: 2, SessionType: 'Race', SessionLaps: 20 },
        ],
      },
    } as unknown as Session);

    for (const [sessionNum, totalLaps] of [
      [0, 0],
      [1, 8],
      [2, 20],
    ]) {
      if (sessionNum > 0) processor.onLifecycle({ type: 'sessionNumChange' });
      processor.onFrame(
        frame({
          SessionNum: sessionNum,
          SessionState: 4,
          SessionTimeRemain: 604800,
          SessionLapsRemain: 32767,
          Lap: 3,
          LapDistPct: 0.25,
        })
      );
      expect(processor.snapshot()).toMatchObject({
        sessionNum,
        calculatedTotalRaceLaps: totalLaps,
        estimatedLapsRemaining: totalLaps > 0 ? totalLaps - 2.25 : 0,
        hasValidRaceEstimate: totalLaps > 0,
      });
    }
  });

  it('keeps completed fuel laps and skips the partial lap after a pause', () => {
    const lapCompleted = vi.fn();
    const processor = new FuelProjectionProcessor({
      persistence: { lapCompleted, saveLap: vi.fn() },
    });
    const feed = (lap: number, time: number, distance: number, fuel: number) =>
      processor.onFrame(
        frame({
          Lap: lap,
          SessionTime: time,
          LapDistPct: distance,
          FuelLevel: fuel,
          SessionFlags: 4,
        })
      );
    feed(1, 10, 0.01, 40);
    feed(2, 110, 0.01, 37);
    feed(2, 200, 0.95, 34.2);

    processor.pause();
    feed(5, 420, 0.11, 27.7);
    feed(6, 510, 0.01, 25);
    expect(
      processor.snapshot().completedLaps.map((lap) => lap.lapNumber)
    ).toEqual([1]);
    expect(processor.snapshot().lastLapUsage).toBe(3);

    feed(7, 610, 0.01, 22);
    expect(processor.snapshot().completedLaps[0]).toMatchObject({
      lapNumber: 6,
      fuelUsed: 3,
      lapTime: 100,
      isValidForCalc: true,
    });
    expect(lapCompleted).toHaveBeenCalledTimes(2);
  });

  it('resets volatile state on disconnect', () => {
    const processor = new FuelProjectionProcessor();
    processor.onFrame(
      frame({ FuelLevel: 20, Lap: 3, LapDistPct: 0.5, SessionTime: 30 })
    );

    processor.onLifecycle({ type: 'disconnect' });

    expect(processor.snapshot()).toMatchObject({
      fuelLevel: 0,
      currentLap: 0,
      completedLaps: [],
    });
  });

  it('preserves boolean track and pit state in the snapshot', () => {
    const processor = new FuelProjectionProcessor();

    processor.onFrame(
      frame({ FuelLevel: 20, IsOnTrack: true, OnPitRoad: true })
    );

    expect(processor.snapshot().isOnTrack).toBe(true);
    expect(processor.snapshot().engine.wasOnPitRoad).toBe(true);
  });

  it('uses the scheduled duration through gridding, pacing and the first green frame', () => {
    const processor = new FuelProjectionProcessor();
    processor.init({
      DriverInfo: {
        DriverCarIdx: 0,
        Drivers: [{ CarIdx: 0, CarClassID: 1, CarClassEstLapTime: 78 }],
      },
      SessionInfo: {
        Sessions: [
          { SessionNum: 0, SessionType: 'Race', SessionLaps: 'unlimited' },
        ],
      },
    } as unknown as Session);

    const feed = (
      state: SessionState,
      time: number,
      distance: number,
      lap = 0
    ) =>
      processor.onFrame(
        frame({
          SessionState: state,
          SessionTimeTotal: 900,
          SessionTimeRemain: time,
          SessionLapsRemain: 32767,
          Lap: lap,
          LapDistPct: distance,
          CarIdxLap: lap,
          CarIdxLapDistPct: distance,
          CarIdxPosition: 1,
        })
      );

    for (const [state, time, distance] of [
      [SessionState.GetInCar, 274.75, 0.056],
      [SessionState.Warmup, -1, 0.056],
      [SessionState.ParadeLaps, -1, 0.841],
      [SessionState.Racing, -1, 0.934],
      [SessionState.Racing, 898.87, 0.94],
    ]) {
      feed(state, time, distance);
      expect(processor.snapshot()).toMatchObject({
        sessionTimeRemain: time,
        calculatedTotalRaceLaps: 12,
        estimatedLapsRemaining: 12,
        hasValidRaceEstimate: true,
        isFixedLapRace: false,
      });
    }

    feed(SessionState.Racing, 815, 0.25, 2);
    expect(processor.snapshot()).toMatchObject({
      calculatedTotalRaceLaps: 12,
      estimatedLapsRemaining: 10.75,
    });

    feed(SessionState.Checkered, 300, 0.1, 12);
    expect(processor.snapshot().estimatedLapsRemaining).toBe(0);

    feed(SessionState.GetInCar, 280, 0.95);
    expect(processor.snapshot().estimatedLapsRemaining).toBe(12);
  });

  it('keeps the full fixed lap limit until the first race lap', () => {
    const processor = new FuelProjectionProcessor();
    processor.init({
      SessionInfo: {
        Sessions: [{ SessionNum: 0, SessionType: 'Race', SessionLaps: '8' }],
      },
    } as unknown as Session);

    for (const [state, time, total, lap, remaining] of [
      [SessionState.GetInCar, 274.75, 604800, 0, 8],
      [SessionState.ParadeLaps, -1, 604800, 0, 8],
      [SessionState.ParadeLaps, -1, 604800, 1, 8],
      [SessionState.ParadeLaps, 604800, 128, 0, 8],
      [SessionState.Racing, 604800, 128, 0, 8],
      [SessionState.Racing, 604800, 128, 1, 7.25],
    ]) {
      processor.onFrame(
        frame({
          SessionState: state,
          SessionTimeTotal: total,
          SessionTimeRemain: time,
          CarIdxBestLapTime: 90,
          Lap: lap,
          LapDistPct: 0.75,
        })
      );
      expect(processor.snapshot()).toMatchObject({
        calculatedTotalRaceLaps: 8,
        estimatedLapsRemaining: remaining,
        hasValidRaceEstimate: true,
        isFixedLapRace: true,
      });
    }
  });

  it('projects timed-race distance using class pace', () => {
    const processor = new FuelProjectionProcessor();
    processor.init({
      DriverInfo: {
        DriverCarIdx: 0,
        Drivers: [{ CarIdx: 0, CarClassID: 1, CarClassEstLapTime: 90 }],
      },
      SessionInfo: {
        Sessions: [
          { SessionNum: 0, SessionType: 'Race', SessionLaps: 'unlimited' },
        ],
      },
    } as unknown as Session);

    const timedRaceFrame = {
      FuelLevel: { value: [45.39] },
      Lap: { value: [2] },
      LapDistPct: { value: [0.1] },
      SessionNum: { value: [0] },
      SessionState: { value: [4] },
      SessionLapsRemain: { value: [32767] },
      SessionTimeRemain: { value: [1620] },
      SessionTimeTotal: { value: [1800] },
      CamCarIdx: { value: [0] },
      CarIdxLap: { value: [2] },
      CarIdxLapDistPct: { value: [0.1] },
      CarIdxPosition: { value: [1] },
      CarIdxClassPosition: { value: [1] },
      CarIdxLastLapTime: { value: [1] },
      CarIdxBestLapTime: { value: [1] },
    } as unknown as Telemetry;
    processor.onFrame(timedRaceFrame);

    expect(processor.snapshot()).toMatchObject({
      calculatedTotalRaceLaps: 20,
      estimatedLapsRemaining: 18.9,
      hasValidRaceEstimate: true,
      isFixedLapRace: false,
    });

    processor.onFrame({
      ...timedRaceFrame,
      CarIdxLastLapTime: { value: [100] },
    } as unknown as Telemetry);
    expect(processor.snapshot()).toMatchObject({
      calculatedTotalRaceLaps: 18,
      estimatedLapsRemaining: 16.9,
    });

    processor.onFrame({
      ...timedRaceFrame,
      CarIdxLastLapTime: { value: [110] },
    } as unknown as Telemetry);
    expect(processor.snapshot()).toMatchObject({
      calculatedTotalRaceLaps: 18,
      estimatedLapsRemaining: 16.9,
    });
  });

  it('uses fractional distance when correcting a timed race for lapping', () => {
    const processor = new FuelProjectionProcessor();
    processor.init({
      DriverInfo: {
        DriverCarIdx: 1,
        Drivers: [
          { CarIdx: 0, CarClassID: 1, CarClassEstLapTime: 100 },
          { CarIdx: 1, CarClassID: 1, CarClassEstLapTime: 100 },
        ],
      },
      SessionInfo: {
        Sessions: [
          { SessionNum: 0, SessionType: 'Race', SessionLaps: 'unlimited' },
        ],
      },
    } as unknown as Session);

    processor.onFrame({
      SessionNum: { value: [0] },
      SessionState: { value: [4] },
      SessionTimeRemain: { value: [900] },
      CamCarIdx: { value: [1] },
      CarIdxLap: { value: [10, 8] },
      CarIdxLapDistPct: { value: [0.1, 0.8] },
      CarIdxPosition: { value: [1, 10] },
      CarIdxClassPosition: { value: [1, 2] },
      CarIdxBestLapTime: { value: [100, 100] },
    } as unknown as Telemetry);

    expect(processor.snapshot()).toMatchObject({
      calculatedTotalRaceLaps: 18,
      estimatedLapsRemaining: 10.2,
      hasValidRaceEstimate: true,
    });
  });

  it('uses player-class pace for remaining distance in multiclass races', () => {
    const processor = new FuelProjectionProcessor();
    processor.init({
      DriverInfo: {
        DriverCarIdx: 1,
        Drivers: [
          { CarIdx: 0, CarClassID: 1, CarClassEstLapTime: 55 },
          { CarIdx: 1, CarClassID: 2, CarClassEstLapTime: 80 },
        ],
      },
      SessionInfo: {
        Sessions: [
          { SessionNum: 0, SessionType: 'Race', SessionLaps: 'unlimited' },
        ],
      },
    } as unknown as Session);

    processor.onFrame({
      SessionNum: { value: [0] },
      SessionState: { value: [4] },
      SessionTimeRemain: { value: [900] },
      CamCarIdx: { value: [1] },
      CarIdxLap: { value: [10, 8] },
      CarIdxLapDistPct: { value: [0.1, 0.8] },
      CarIdxPosition: { value: [1, 10] },
      CarIdxClassPosition: { value: [1, 1] },
      CarIdxLastLapTime: { value: [60, 90] },
      CarIdxBestLapTime: { value: [55, 80] },
    } as unknown as Telemetry);

    expect(processor.snapshot()).toMatchObject({
      calculatedTotalRaceLaps: 19,
      estimatedLapsRemaining: 11.2,
      hasValidRaceEstimate: true,
    });
  });

  it('follows the real race leader when league mode hides it', () => {
    const processor = new FuelProjectionProcessor();
    processor.init({
      DriverInfo: {
        DriverCarIdx: 1,
        Drivers: [{ CarIdx: 1, CarClassID: 1, CarClassEstLapTime: 100 }],
        LeagueHiddenDrivers: [
          { CarIdx: 0, CarClassID: 1, CarClassEstLapTime: 100 },
        ],
      },
      SessionInfo: {
        Sessions: [
          { SessionNum: 0, SessionType: 'Race', SessionLaps: 'unlimited' },
        ],
      },
    } as unknown as Session);

    processor.onFrame({
      SessionNum: { value: [0] },
      SessionState: { value: [4] },
      SessionTimeRemain: { value: [900] },
      CamCarIdx: { value: [1] },
      CarIdxLap: { value: [10, 8] },
      CarIdxLapDistPct: { value: [0.1, 0.8] },
      CarIdxPosition: { value: [0, 1] },
      CarIdxClassPosition: { value: [0, 1] },
      LeagueSimCarIdxPosition: { value: [1, 10] },
      LeagueSimCarIdxClassPosition: { value: [1, 2] },
      CarIdxBestLapTime: { value: [100, 100] },
    } as unknown as Telemetry);

    expect(processor.snapshot()).toMatchObject({
      calculatedTotalRaceLaps: 18,
      estimatedLapsRemaining: 10.2,
      hasValidRaceEstimate: true,
    });
  });

  it('keeps class pace per sim class when a league class mixes them', () => {
    const processor = new FuelProjectionProcessor();
    processor.init({
      DriverInfo: {
        DriverCarIdx: 1,
        Drivers: [
          {
            CarIdx: 0,
            CarClassID: 900000,
            SimCarClassID: 1,
            CarClassEstLapTime: 55,
          },
          {
            CarIdx: 1,
            CarClassID: 900000,
            SimCarClassID: 2,
            CarClassEstLapTime: 80,
          },
        ],
      },
      SessionInfo: {
        Sessions: [
          { SessionNum: 0, SessionType: 'Race', SessionLaps: 'unlimited' },
        ],
      },
    } as unknown as Session);

    processor.onFrame({
      SessionNum: { value: [0] },
      SessionState: { value: [4] },
      SessionTimeRemain: { value: [900] },
      CamCarIdx: { value: [1] },
      CarIdxLap: { value: [10, 8] },
      CarIdxLapDistPct: { value: [0.1, 0.8] },
      CarIdxPosition: { value: [1, 10] },
      CarIdxClassPosition: { value: [1, 2] },
      LeagueSimCarIdxPosition: { value: [1, 10] },
      LeagueSimCarIdxClassPosition: { value: [1, 1] },
      CarIdxLastLapTime: { value: [60, 90] },
      CarIdxBestLapTime: { value: [55, 80] },
    } as unknown as Telemetry);

    expect(processor.snapshot()).toMatchObject({
      calculatedTotalRaceLaps: 19,
      estimatedLapsRemaining: 11.2,
      hasValidRaceEstimate: true,
    });
  });

  it('uses player distance when no overall leader position is available', () => {
    const processor = new FuelProjectionProcessor();
    processor.init({
      DriverInfo: {
        DriverCarIdx: 1,
        Drivers: [{ CarIdx: 1, CarClassID: 1, CarClassEstLapTime: 100 }],
      },
      SessionInfo: {
        Sessions: [
          { SessionNum: 0, SessionType: 'Race', SessionLaps: 'unlimited' },
        ],
      },
    } as unknown as Session);

    processor.onFrame({
      SessionNum: { value: [0] },
      SessionState: { value: [4] },
      SessionTimeRemain: { value: [810] },
      CamCarIdx: { value: [1] },
      CarIdxLap: { value: [0, 8] },
      CarIdxLapDistPct: { value: [0, 0.8] },
      CarIdxPosition: { value: [0, 2] },
      CarIdxBestLapTime: { value: [0, 100] },
    } as unknown as Telemetry);

    expect(processor.snapshot()).toMatchObject({
      calculatedTotalRaceLaps: 16,
      estimatedLapsRemaining: 8.2,
      hasValidRaceEstimate: true,
    });
  });

  it('rejects transient timed-race lap times', () => {
    const processor = new FuelProjectionProcessor();
    processor.init({
      DriverInfo: {
        DriverCarIdx: 0,
        Drivers: [{ CarIdx: 0, CarClassEstLapTime: 1 }],
      },
      SessionInfo: {
        Sessions: [
          { SessionNum: 0, SessionType: 'Race', SessionLaps: 'unlimited' },
        ],
      },
    } as unknown as Session);

    processor.onFrame({
      SessionNum: { value: [0] },
      SessionTimeRemain: { value: [1500] },
      CarIdxLap: { value: [1] },
      CarIdxLapDistPct: { value: [0] },
      CarIdxPosition: { value: [1] },
      CarIdxBestLapTime: { value: [1] },
    } as unknown as Telemetry);

    expect(processor.snapshot()).toMatchObject({
      calculatedTotalRaceLaps: 0,
      estimatedLapsRemaining: 0,
      hasValidRaceEstimate: false,
    });
  });

  it('preserves completed laps while resetting crossing state on session change', () => {
    const processor = new FuelProjectionProcessor();
    processor.onFrame(
      frame({
        FuelLevel: 20,
        Lap: 1,
        LapDistPct: 0.01,
        SessionFlags: 4,
        SessionTime: 10,
      })
    );
    processor.onFrame(
      frame({
        FuelLevel: 18,
        Lap: 2,
        LapDistPct: 0.01,
        SessionFlags: 4,
        SessionTime: 80,
      })
    );
    expect(processor.snapshot().completedLaps).toHaveLength(1);

    processor.onLifecycle({ type: 'sessionNumChange' });

    expect(processor.snapshot().completedLaps).toHaveLength(1);
    expect(processor.snapshot().engine.lastLap).toBe(0);

    processor.onFrame(
      frame({
        FuelLevel: 30,
        Lap: 1,
        LapDistPct: 0.01,
        SessionFlags: 4,
        SessionNum: 1,
        SessionTime: 100,
      })
    );

    expect(processor.snapshot().completedLaps).toHaveLength(1);
    expect(processor.snapshot().projectedLapUsage).toBeGreaterThan(2);
    expect(processor.snapshot().projectedLapUsage).toBeLessThan(2.2);
  });

  it('does not aggregate replay frames and resumes from clean state live', () => {
    const processor = new FuelProjectionProcessor();
    processor.onLifecycle({ type: 'enter', replay: true });

    processor.onFrame(
      frame({ FuelLevel: 20, Lap: 5, LapDistPct: 0.9, SessionTime: 100 })
    );
    expect(processor.snapshot()).toMatchObject({ fuelLevel: 0, currentLap: 0 });

    processor.onLifecycle({ type: 'enter', replay: false });
    processor.onFrame(
      frame({ FuelLevel: 19, Lap: 1, LapDistPct: 0.1, SessionTime: 10 })
    );
    expect(processor.snapshot()).toMatchObject({
      fuelLevel: 19,
      currentLap: 1,
    });
  });
});
