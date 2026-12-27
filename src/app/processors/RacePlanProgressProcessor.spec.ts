import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  GlobalFlags,
  SessionState,
  TrackLocation,
  type RacePlanProjectedStint,
  type Session,
  type Telemetry,
} from '@irdashies/types';
import { normalizeRacePlanning } from '../services/racePlanNormalize';
import {
  FIXTURE_DRIVER_IDS,
  rawPlanningFixture,
} from '../services/racePlanFixture';
import type { RacePlanHistoryRecord } from '../storage/racePlanHistory';
import {
  JOIN_SETTLE_SEC,
  MAX_RACE_PLAN_STOPS,
  RacePlanProgressProcessor,
  type RacePlanHistoryPersistence,
  type RacePlanSelection,
} from './RacePlanProgressProcessor';
import {
  rebaselinePlan,
  type RebaselineInput,
  type RebaselineResult,
} from './racePlanRebaseline';

vi.mock('./racePlanRebaseline', () => ({
  UNPLANNED_WINDOW_LAPS: 3,
  rebaselinePlan: vi.fn(),
}));

const [DRIVER_A, DRIVER_B] = FIXTURE_DRIVER_IDS;
const TEAM_ID = 5001;
const TRACK_ID = 166;
const SUB_SESSION_ID = 880001;
const RACE_SESSION = 1;
const SECOND_RACE_SESSION = 2;
const BOX_AFTER_LAPS = 33;
const PLAN_LAP_SEC = 60;
const CLOCK_BASE_MS = Date.parse('2030-06-01T11:58:00Z');

/**
 * A stand-in for the engine, which is tested on its own: the actual stints as
 * done/current, a box lap a fixed number of laps into the current stint, and
 * drift against a flat plan pace.
 */
const fakeEngine = (input: RebaselineInput): RebaselineResult => {
  const stints: RacePlanProjectedStint[] = input.actual.map((stint, i) => ({
    number: i + 1,
    planNumber: stint.planIndex + 1,
    driverId: stint.driverId,
    plannedStartSec: null,
    plannedEndSec: null,
    startSec: stint.startSec,
    endSec: stint.endSec ?? input.elapsedSec,
    startLap: stint.startLap,
    laps: (stint.endLap ?? input.teamLaps) - stint.startLap,
    status: stint.endLap === null ? 'current' : 'done',
    setup: input.conditions,
    rebuilt: false,
  }));
  const current = input.actual.at(-1);
  return {
    stints,
    boxLap:
      current && current.endLap === null
        ? current.startLap + BOX_AFTER_LAPS
        : null,
    driftSec: current ? input.elapsedSec - input.teamLaps * PLAN_LAP_SEC : null,
  };
};

const engine = vi.mocked(rebaselinePlan);
const lastInput = (): RebaselineInput => {
  const input = engine.mock.calls.at(-1)?.[0];
  if (!input) throw new Error('rebaselinePlan was not called');
  return input;
};

const fixturePlan = (): RacePlanSelection => {
  const planning = normalizeRacePlanning(rawPlanningFixture());
  if (!planning) throw new Error('fixture failed to normalize');
  return { planning, strategy: planning.strategies[0] };
};

interface SessionOptions {
  driverId?: number;
  teamId?: number;
  trackId?: number;
  subSessionId?: number;
  simMode?: string;
}

const makeSession = (options: SessionOptions = {}): Session =>
  ({
    WeekendInfo: {
      TrackID: options.trackId ?? TRACK_ID,
      SubSessionID: options.subSessionId ?? SUB_SESSION_ID,
      SimMode: options.simMode ?? 'full',
    },
    DriverInfo: {
      DriverCarIdx: 0,
      DriverCarFuelMaxLtr: 40,
      DriverCarMaxFuelPct: 0.9,
      DriverTires: [
        { TireIndex: 0, TireCompoundType: 'Hard' },
        { TireIndex: 1, TireCompoundType: 'Wet' },
      ],
      Drivers: [
        {
          CarIdx: 0,
          UserID: options.driverId ?? DRIVER_A,
          TeamID: options.teamId ?? TEAM_ID,
        },
        { CarIdx: 1, UserID: 9999, TeamID: 4 },
      ],
    },
    SessionInfo: {
      Sessions: [
        { SessionNum: 0, SessionType: 'Practice' },
        { SessionNum: RACE_SESSION, SessionType: 'Race' },
        { SessionNum: SECOND_RACE_SESSION, SessionType: 'Race' },
      ],
    },
  }) as unknown as Session;

interface LapOptions {
  lapSec?: number;
  fuelPerLap?: number;
  flags?: number;
}

interface PitOptions {
  stallSec?: number;
  pitRoadSec?: number;
  fuelAdd?: number;
  compoundTo?: number;
  driverTo?: number;
  /** Seconds after the stall exit that the session info shows the swap. */
  sessionDelaySec?: number;
  /** The session info shows the swap while the car is still in the stall. */
  swapInStall?: boolean;
}

/** A team car driven second by second; each tick is one processor frame. */
class Sim {
  time = 500;
  sessionNum = RACE_SESSION;
  laps = 0;
  fuel = 30;
  compound = 0;
  surface: number = TrackLocation.OnTrack;
  pitRoad = false;
  state: number = SessionState.ParadeLaps;
  flags = 0;
  lastLap = -1;
  replay = false;
  fuelVisible = true;
  /** What CarIdxLapCompleted reads instead of `laps`, e.g. -1. */
  lapCountOverride: number | null = null;
  clockLoaded = true;
  sessionOptions: SessionOptions = {};

  constructor(public processor: RacePlanProgressProcessor) {
    processor.init(makeSession());
  }

  get snapshot() {
    return this.processor.snapshot();
  }

  frame(): Telemetry {
    const values: Record<string, unknown> = {
      SessionTime: this.time,
      SessionNum: this.sessionNum,
      SessionState: this.state,
      SessionFlags: this.flags,
      SessionTimeTotal: 86_400,
      SessionTimeRemain: this.clockLoaded ? 86_400 - this.time : 604_800,
      IsReplayPlaying: this.replay,
      FuelLevel: this.fuelVisible ? this.fuel : 0,
      WeatherDeclaredWet: false,
      CarIdxLapCompleted: [this.lapCountOverride ?? this.laps, 0],
      CarIdxTrackSurface: [this.surface, TrackLocation.OnTrack],
      CarIdxOnPitRoad: [this.pitRoad, false],
      CarIdxTireCompound: [this.compound, 0],
      CarIdxLastLapTime: [this.lastLap, 0],
    };
    return Object.fromEntries(
      Object.entries(values).map(([key, value]) => [
        key,
        { value: Array.isArray(value) ? value : [value] },
      ])
    ) as unknown as Telemetry;
  }

  tick(count = 1): void {
    for (let i = 0; i < count; i += 1) {
      this.time += 1;
      this.processor.onFrame(this.frame());
    }
  }

  green(): void {
    this.tick();
    this.state = SessionState.Racing;
    this.tick();
  }

  lap({ lapSec = PLAN_LAP_SEC, fuelPerLap = 1, flags = 0 }: LapOptions = {}) {
    this.flags = flags;
    for (let second = 1; second <= lapSec; second += 1) {
      this.fuel -= fuelPerLap / lapSec;
      if (second === lapSec) {
        this.laps += 1;
        this.lastLap = lapSec;
      }
      this.tick();
    }
    this.flags = 0;
  }

  driveLaps(count: number, options?: LapOptions): void {
    for (let i = 0; i < count; i += 1) this.lap(options);
  }

  setDriver(driverId: number): void {
    this.setSession({ driverId });
  }

  setSession(options: SessionOptions): void {
    this.sessionOptions = { ...this.sessionOptions, ...options };
    this.processor.init(makeSession(this.sessionOptions));
  }

  pit({
    stallSec = 30,
    pitRoadSec = 10,
    fuelAdd = 0,
    compoundTo,
    driverTo,
    sessionDelaySec = 0,
    swapInStall = false,
  }: PitOptions = {}): void {
    this.pitRoad = true;
    this.surface = TrackLocation.ApproachingPits;
    this.tick(pitRoadSec);
    this.surface = TrackLocation.InPitStall;
    for (let second = 1; second <= stallSec; second += 1) {
      this.fuel += fuelAdd / stallSec;
      if (second === stallSec && compoundTo !== undefined) {
        this.compound = compoundTo;
      }
      if (second === 2 && swapInStall && driverTo !== undefined) {
        this.setDriver(driverTo);
      }
      this.tick();
    }
    this.surface = TrackLocation.ApproachingPits;
    let remaining = pitRoadSec;
    if (driverTo !== undefined && !swapInStall) {
      this.tick(sessionDelaySec);
      remaining -= sessionDelaySec;
      this.setDriver(driverTo);
    }
    this.tick(Math.max(0, remaining));
    this.pitRoad = false;
    this.surface = TrackLocation.OnTrack;
  }
}

const memoryPersistence = () => {
  const records = new Map<number, RacePlanHistoryRecord>();
  return {
    records,
    load: vi.fn((id: number) => {
      const record = records.get(id);
      return record ? structuredClone(record) : null;
    }),
    save: vi.fn((record: RacePlanHistoryRecord) => {
      records.set(record.subSessionId, structuredClone(record));
    }),
  } satisfies RacePlanHistoryPersistence & { records: unknown };
};

interface StartOptions {
  plan?: () => RacePlanSelection | null;
  persistence?: RacePlanHistoryPersistence;
  sourceReplay?: boolean;
  green?: boolean;
}

const start = ({
  plan,
  persistence,
  sourceReplay,
  green = true,
}: StartOptions = {}) => {
  const selection = fixturePlan();
  const clock = { sim: undefined as Sim | undefined };
  const processor = new RacePlanProgressProcessor({
    getPlan: plan ?? (() => selection),
    persistence,
    now: () => CLOCK_BASE_MS + (clock.sim?.time ?? 0) * 1000,
    sourceReplay,
  });
  const sim = new Sim(processor);
  clock.sim = sim;
  if (green) sim.green();
  return { sim, processor, selection };
};

beforeEach(() => {
  engine.mockReset();
  engine.mockImplementation(fakeEngine);
});

describe('RacePlanProgressProcessor', () => {
  it('publishes on race-plan.progress once a second', () => {
    const processor = new RacePlanProgressProcessor({ getPlan: () => null });
    expect(processor.channel).toBe('race-plan.progress');
    expect(processor.tickRateHz).toBe(1);
    expect(processor.snapshot().status).toBe('no-plan');
  });

  it('reports no-plan and never rebuilds without a plan', () => {
    const { sim } = start({ plan: () => null });
    sim.driveLaps(2);
    expect(sim.snapshot).toMatchObject({
      status: 'no-plan',
      planningId: null,
      raceStartMs: null,
      stints: [],
    });
    expect(engine).not.toHaveBeenCalled();
  });

  it('waits before the green flag, timed from the plan start', async () => {
    const actual = await vi.importActual<typeof import('./racePlanRebaseline')>(
      './racePlanRebaseline'
    );
    engine.mockImplementation(actual.rebaselinePlan);
    const { sim, selection } = start({ green: false });
    sim.tick(5);
    const snapshot = sim.snapshot;
    expect(snapshot.status).toBe('waiting');
    expect(snapshot.raceStartMs).toBe(selection.strategy.raceStartMs);
    expect(snapshot.elapsedSec).toBe(
      (CLOCK_BASE_MS + sim.time * 1000 - selection.strategy.raceStartMs) / 1000
    );
    expect(snapshot.currentStintIndex).toBeNull();
    expect(snapshot.lapsUntilBox).toBeNull();
    expect(snapshot.stints.length).toBeGreaterThan(0);
    expect(snapshot.stints[0].plannedStartSec).toBe(0);
    expect(lastInput()).toMatchObject({ actual: [], teamLaps: 0 });
    // Only the first frame rebuilds; the clock ticking is not an event.
    expect(engine).toHaveBeenCalledTimes(1);
  });

  it('tracks a race on plan, rebuilding once per lap', () => {
    const { sim } = start();
    const greenTime = sim.time;
    sim.driveLaps(5);
    expect(sim.snapshot).toMatchObject({
      status: 'racing',
      planningId: 9001,
      strategyId: 7001,
      mismatches: [],
      raceStartMs: CLOCK_BASE_MS + greenTime * 1000,
      elapsedSec: 5 * PLAN_LAP_SEC,
      teamLaps: 5,
      driverId: DRIVER_A,
      currentStintIndex: 0,
      lapsInStint: 5,
      boxLap: BOX_AFTER_LAPS,
      lapsUntilBox: BOX_AFTER_LAPS - 6,
      fuelVisible: true,
      fuelLevel: 25,
      fuelPerLap: 1,
      lapTimeSec: PLAN_LAP_SEC,
      conditions: 'dry',
      driftSec: 0,
      stops: [],
    });
    // Waiting, green and five laps: not one call per tick.
    expect(engine).toHaveBeenCalledTimes(7);
    expect(lastInput()).toMatchObject({
      actual: [
        {
          driverId: DRIVER_A,
          startLap: 0,
          startSec: 0,
          endLap: null,
          endSec: null,
        },
      ],
      teamLaps: 5,
      elapsedSec: 5 * PLAN_LAP_SEC,
      tankCapacity: 36,
      fuelPerLap: 1,
      lapTimeSec: PLAN_LAP_SEC,
      conditions: 'dry',
      remainingSec: 86_400 - sim.time,
    });
  });

  it('infers a late join without inventing earlier stints or losing the plan position on restart', async () => {
    const actual = await vi.importActual<typeof import('./racePlanRebaseline')>(
      './racePlanRebaseline'
    );
    engine.mockImplementation(actual.rebaselinePlan);
    const persistence = memoryPersistence();
    const { sim, selection } = start({ green: false, persistence });
    const slot = 3;
    const startLap = selection.strategy.stints
      .slice(0, slot)
      .reduce((sum, stint) => sum + stint.laps, 0);
    sim.laps = startLap + 10;
    const planned = selection.strategy.stints[slot];
    sim.time =
      planned.startSec +
      (10 * (planned.endSec - planned.startSec)) / planned.laps;
    sim.fuelVisible = false;
    sim.setDriver(planned.driverId ?? DRIVER_A);
    sim.state = SessionState.Racing;
    sim.processor.onFrame(sim.frame());

    expect(lastInput().actual).toHaveLength(1);
    expect(lastInput().actual[0]).toMatchObject({
      planIndex: slot,
      startLap,
      startSec: planned.startSec,
      endLap: null,
    });
    expect(sim.snapshot).toMatchObject({ lapsInStint: 10, stops: [] });
    expect(sim.snapshot.stints[0]).toMatchObject({
      number: slot + 1,
      planNumber: planned.number,
      startLap,
      status: 'current',
    });
    expect(sim.snapshot.boxLap).toBeGreaterThan(sim.laps + 1);

    const restarted = new RacePlanProgressProcessor({
      getPlan: () => selection,
      persistence,
      now: () => CLOCK_BASE_MS + sim.time * 1000,
    });
    sim.processor = restarted;
    restarted.init(makeSession(sim.sessionOptions));
    sim.tick();
    expect(sim.snapshot.stints[0].number).toBe(slot + 1);
    expect(lastInput().actual[0].planIndex).toBe(slot);
    sim.pit({ driverTo: DRIVER_B });
    expect(lastInput().actual.at(-1)?.planIndex).toBe(slot + 1);
  });

  it('bounds the estimated stint start by observed laps and elapsed time', () => {
    const { sim, selection } = start({ green: false });
    sim.laps = 100;
    sim.time = 6000;
    sim.state = SessionState.Racing;
    sim.processor.onFrame(sim.frame());
    const current = lastInput().actual[0];
    expect(current.planIndex).toBe(2);
    expect(current.startLap).toBe(
      selection.strategy.stints[0].laps + selection.strategy.stints[1].laps
    );
    expect(current.startSec).toBeGreaterThan(0);
    expect(current.startSec).toBeLessThan(sim.snapshot.elapsedSec);
  });

  it.each([false, true])(
    'infers a late join when the first plan arrives later (restart: %s)',
    async (restart) => {
      const actual = await vi.importActual<
        typeof import('./racePlanRebaseline')
      >('./racePlanRebaseline');
      engine.mockImplementation(actual.rebaselinePlan);
      let plan: RacePlanSelection | null = null;
      const persistence = memoryPersistence();
      const { sim, selection } = start({
        green: false,
        persistence,
        plan: () => plan,
      });
      sim.laps = 100;
      sim.time = 6000;
      sim.fuelVisible = false;
      sim.state = SessionState.Racing;
      sim.processor.onFrame(sim.frame());
      expect(sim.snapshot.status).toBe('no-plan');
      if (restart) {
        sim.processor = new RacePlanProgressProcessor({
          getPlan: () => plan,
          persistence,
          now: () => CLOCK_BASE_MS + sim.time * 1000,
        });
        sim.processor.init(makeSession());
      }
      sim.lap();
      plan = selection;
      sim.tick();
      const startLap =
        selection.strategy.stints[0].laps + selection.strategy.stints[1].laps;
      expect(lastInput().actual).toHaveLength(1);
      expect(lastInput().actual[0]).toMatchObject({
        startLap,
        planIndex: 2,
        endLap: null,
      });
      expect(sim.snapshot).toMatchObject({
        status: 'racing',
        lapsInStint: 101 - startLap,
        stops: [],
      });
      expect(sim.snapshot.stints[0]).toMatchObject({
        number: 3,
        planNumber: 3,
      });
      expect(sim.snapshot.boxLap).toBe(
        startLap + selection.strategy.stints[2].laps
      );
      const inferred = lastInput().actual;
      plan = null;
      sim.lap();
      plan = selection;
      sim.tick();
      expect(lastInput().actual).toEqual(inferred);
    }
  );

  describe('joining a race in progress', () => {
    const lapsBefore = (selection: RacePlanSelection, slot: number) =>
      selection.strategy.stints
        .slice(0, slot)
        .reduce((sum, stint) => sum + stint.laps, 0);

    /** A race in its fourth stint, `lapsIn` laps after that stint's start. */
    const midRace = (
      lapsIn: number,
      persistence: RacePlanHistoryPersistence = memoryPersistence()
    ) => {
      const { sim, selection } = start({ green: false, persistence });
      const slot = 3;
      const planned = selection.strategy.stints[slot];
      const startLap = lapsBefore(selection, slot);
      sim.laps = startLap + lapsIn;
      sim.time =
        planned.startSec +
        (lapsIn * (planned.endSec - planned.startSec)) / planned.laps;
      sim.fuelVisible = false;
      sim.state = SessionState.Racing;
      const driverId = planned.driverId ?? DRIVER_A;
      const otherId =
        FIXTURE_DRIVER_IDS.find((id) => id !== driverId) ?? DRIVER_B;
      return { sim, selection, slot, planned, startLap, driverId, otherId };
    };

    /** The sim works through the team's earlier drivers before the real one. */
    const loadDrivers = (sim: Sim, otherId: number, driverId: number) => {
      for (const [id, seconds] of [
        [otherId, 3],
        [driverId, 2],
        [otherId, 3],
        [driverId, 5],
        [otherId, 1],
      ]) {
        sim.setDriver(id);
        sim.tick(seconds);
      }
      sim.setDriver(driverId);
    };

    it.each([
      { name: 'racing', state: SessionState.Racing },
      { name: 'before the green', state: SessionState.ParadeLaps },
      { name: 'invalid', state: SessionState.Invalid },
    ])(
      'finds the current stint when laps, clock and driver load late (first state: $name)',
      ({ state }) => {
        const persistence = memoryPersistence();
        const { sim, slot, planned, startLap, driverId, otherId } = midRace(
          10,
          persistence
        );
        sim.setDriver(otherId);
        sim.clockLoaded = false;
        sim.lapCountOverride = -1;
        sim.state = state;
        sim.tick();
        sim.state = SessionState.Racing;
        sim.tick();
        sim.clockLoaded = true;
        sim.lapCountOverride = null;
        loadDrivers(sim, otherId, driverId);
        sim.tick();

        expect(lastInput().actual).toHaveLength(1);
        expect(lastInput().actual[0]).toMatchObject({
          driverId,
          planIndex: slot,
          startLap,
        });
        expect(
          Math.abs(lastInput().actual[0].startSec - planned.startSec)
        ).toBeLessThan(30);
        expect(sim.snapshot).toMatchObject({
          status: 'racing',
          raceStartMs: CLOCK_BASE_MS,
          elapsedSec: Number(sim.time.toFixed(1)),
          lapsInStint: 10,
          stops: [],
        });

        sim.tick(JOIN_SETTLE_SEC);
        expect(persistence.records.get(SUB_SESSION_ID)).toMatchObject({
          raceStartMs: CLOCK_BASE_MS,
          stints: [{ driverId, planIndex: slot, startLap }],
        });
      }
    );

    it('does not take a race that first reads as not started for a fresh start', () => {
      const { sim, slot, startLap, driverId } = midRace(10);
      sim.setDriver(driverId);
      sim.state = SessionState.ParadeLaps;
      sim.tick(2);
      sim.state = SessionState.Racing;
      sim.tick(JOIN_SETTLE_SEC + 1);
      expect(lastInput().actual).toHaveLength(1);
      expect(lastInput().actual[0]).toMatchObject({
        planIndex: slot,
        startLap,
      });
      expect(sim.snapshot.raceStartMs).toBe(CLOCK_BASE_MS);
    });

    it('saves nothing until the join has settled', () => {
      const persistence = memoryPersistence();
      const { sim, driverId } = midRace(10, persistence);
      sim.setDriver(driverId);
      sim.tick(JOIN_SETTLE_SEC);
      expect(persistence.save).not.toHaveBeenCalled();
      sim.tick();
      expect(persistence.save).toHaveBeenCalledTimes(1);
    });

    it('tracks stops and swaps as usual once settled', () => {
      const { sim, slot, driverId, otherId } = midRace(10);
      loadDrivers(sim, otherId, driverId);
      sim.tick(JOIN_SETTLE_SEC + 1);
      const lap = sim.laps;
      sim.pit({ driverTo: otherId });
      expect(lastInput().actual).toHaveLength(2);
      expect(lastInput().actual[1]).toMatchObject({
        driverId: otherId,
        planIndex: slot + 1,
        startLap: lap,
      });
      expect(sim.snapshot.stops).toHaveLength(1);
    });

    it('stays in the planned stint when its driver runs past the planned stop', () => {
      const { sim, selection, slot, planned, startLap, driverId } = midRace(10);
      expect(selection.strategy.stints[slot + 1].driverId).not.toBe(driverId);
      sim.laps = startLap + planned.laps + 3;
      sim.setDriver(driverId);
      sim.tick();
      expect(lastInput().actual[0]).toMatchObject({
        planIndex: slot,
        startLap,
      });
    });

    it('moves to the next stint when its driver is already in the car', () => {
      const { sim, selection, slot, planned, startLap } = midRace(10);
      sim.laps = startLap + planned.laps - 3;
      sim.setDriver(selection.strategy.stints[slot + 1].driverId ?? 0);
      sim.tick();
      expect(lastInput().actual[0]).toMatchObject({
        planIndex: slot + 1,
        startLap: startLap + planned.laps - 3,
      });
    });

    it('goes by the lap count when the driver is not due near this lap', () => {
      const { sim, selection, slot, startLap } = midRace(17);
      sim.setDriver(selection.strategy.stints[slot + 1].driverId ?? 0);
      sim.tick();
      expect(lastInput().actual[0]).toMatchObject({
        planIndex: slot,
        startLap,
      });
    });

    it('keeps the saved stints when a rejoin loads the drivers again', () => {
      const persistence = memoryPersistence();
      const { sim } = start({ persistence });
      sim.driveLaps(3);
      sim.pit({ fuelAdd: 20, driverTo: DRIVER_B });
      sim.driveLaps(2);
      const actual = lastInput().actual;
      const { raceStartMs, stops } = sim.snapshot;

      sim.processor.onLifecycle({ type: 'disconnect' });
      sim.processor.onLifecycle({ type: 'enter', replay: false });
      sim.setDriver(DRIVER_A);
      sim.lapCountOverride = -1;
      sim.clockLoaded = false;
      sim.tick();
      sim.lapCountOverride = null;
      sim.clockLoaded = true;
      loadDrivers(sim, DRIVER_A, DRIVER_B);
      sim.tick(JOIN_SETTLE_SEC + 1);

      expect(lastInput().actual).toEqual(actual);
      expect(sim.snapshot).toMatchObject({
        raceStartMs,
        stops,
        driverId: DRIVER_B,
      });
    });

    it('keeps the race start when the clock drops out while joining', () => {
      const { sim, driverId, otherId } = midRace(10);
      sim.setDriver(otherId);
      sim.tick(2);
      sim.clockLoaded = false;
      sim.setDriver(driverId);
      sim.tick(JOIN_SETTLE_SEC + 1);
      sim.clockLoaded = true;
      sim.tick();
      expect(sim.snapshot.raceStartMs).toBe(CLOCK_BASE_MS);
      expect(sim.snapshot.elapsedSec).toBe(Number(sim.time.toFixed(1)));
    });

    it('times a stop in progress from the corrected race clock', () => {
      const { sim, driverId } = midRace(33);
      sim.setDriver(driverId);
      sim.fuelVisible = true;
      sim.clockLoaded = false;
      sim.tick();
      sim.surface = TrackLocation.InPitStall;
      sim.tick();
      const entry = sim.time;
      sim.clockLoaded = true;
      sim.fuel += 20;
      sim.tick(3);
      sim.surface = TrackLocation.OnTrack;
      sim.tick(JOIN_SETTLE_SEC + 1);
      expect(sim.snapshot.stops).toMatchObject([
        { elapsedSec: Number(entry.toFixed(1)), durationSec: 4 },
      ]);
      const [first, second] = lastInput().actual;
      expect(first.endSec).toBeCloseTo(entry, 0);
      expect(first.startSec).toBeLessThan(first.endSec ?? 0);
      expect(second.startSec).toBeGreaterThan(first.endSec ?? 0);
    });

    it.each([
      { name: 'the driver', clockLoaded: true },
      { name: 'the driver and the clock', clockLoaded: false },
    ])(
      'keeps a stop made while joining when $name load after it',
      ({ clockLoaded }) => {
        const persistence = memoryPersistence();
        const { sim, slot, planned, startLap, driverId, otherId } = midRace(
          33,
          persistence
        );
        sim.setDriver(driverId);
        sim.fuelVisible = true;
        sim.clockLoaded = clockLoaded;
        sim.tick();
        sim.surface = TrackLocation.InPitStall;
        sim.tick();
        const entry = sim.time;
        sim.fuel += 20;
        sim.tick(3);
        sim.surface = TrackLocation.OnTrack;
        sim.tick(2);
        sim.clockLoaded = true;
        sim.setDriver(otherId);
        sim.tick(JOIN_SETTLE_SEC + 1);

        expect(sim.snapshot.stops).toMatchObject([
          {
            lap: startLap + 33,
            elapsedSec: Number(entry.toFixed(1)),
            fuelAdded: 20,
            driverChanged: true,
          },
        ]);
        const { actual } = lastInput();
        expect(actual).toMatchObject([
          { driverId, planIndex: slot, startLap, endLap: startLap + 33 },
          { driverId: otherId, planIndex: slot + 1, startLap: startLap + 33 },
        ]);
        expect(Math.abs(actual[0].startSec - planned.startSec)).toBeLessThan(
          30
        );
        expect(actual[0].endSec).toBeCloseTo(entry, 0);
        expect(persistence.records.get(SUB_SESSION_ID)).toMatchObject({
          raceStartMs: CLOCK_BASE_MS,
          stints: actual,
          stops: sim.snapshot.stops,
        });
      }
    );

    it('counts a stop once when joining while the car is in the stall', () => {
      const { sim, selection, slot, planned, startLap, driverId } = midRace(10);
      const nextDriver = selection.strategy.stints[slot + 1].driverId ?? 0;
      sim.laps = startLap + planned.laps;
      sim.surface = TrackLocation.InPitStall;
      sim.setDriver(driverId);
      sim.lapCountOverride = -1;
      sim.tick(2);
      sim.lapCountOverride = null;
      sim.tick(3);
      sim.setDriver(nextDriver);
      sim.tick(25);
      sim.surface = TrackLocation.OnTrack;
      sim.tick();
      const exit = sim.time;
      sim.tick(JOIN_SETTLE_SEC + 1);
      expect(lastInput().actual).toHaveLength(1);
      expect(lastInput().actual[0]).toMatchObject({
        driverId: nextDriver,
        planIndex: slot + 1,
        startLap: startLap + planned.laps,
      });
      expect(lastInput().actual[0].startSec).toBeCloseTo(exit, 0);
      expect(sim.snapshot.stops).toMatchObject([
        { lap: startLap + planned.laps },
      ]);
    });

    it('keeps the current stint when its driver stops again soon after joining', () => {
      const { sim, selection, slot, startLap, driverId } = midRace(1);
      const { stints } = selection.strategy;
      expect(stints[slot - 1].driverId).not.toBe(driverId);
      const nextDriver = stints[slot + 1].driverId ?? 0;
      sim.setDriver(driverId);
      sim.tick(2);
      sim.surface = TrackLocation.InPitStall;
      sim.tick(JOIN_SETTLE_SEC + 1);
      sim.setDriver(nextDriver);
      sim.tick(10);
      sim.surface = TrackLocation.OnTrack;
      sim.tick(JOIN_SETTLE_SEC);
      expect(lastInput().actual).toMatchObject([
        { driverId, planIndex: slot, startLap, endLap: startLap + 1 },
        {
          driverId: nextDriver,
          planIndex: slot + 1,
          startLap: startLap + 1,
          endLap: null,
        },
      ]);
    });

    it('counts a stop once when joining in the stall after the driver swap', () => {
      const { sim, startLap, slot, driverId } = midRace(0);
      sim.setDriver(driverId);
      sim.surface = TrackLocation.InPitStall;
      sim.tick(30);
      sim.surface = TrackLocation.OnTrack;
      sim.tick(JOIN_SETTLE_SEC);
      expect(lastInput().actual).toMatchObject([
        { driverId, planIndex: slot, startLap, endLap: null },
      ]);
    });

    it('keeps the current stint when the driver flickers in the stall before a swap', () => {
      const { sim, selection, slot, startLap, driverId, otherId } = midRace(2);
      const nextDriver = selection.strategy.stints[slot + 1].driverId ?? 0;
      sim.setDriver(driverId);
      sim.tick(5);
      sim.surface = TrackLocation.InPitStall;
      sim.tick(2);
      sim.setDriver(otherId);
      sim.tick(2);
      sim.setDriver(driverId);
      sim.tick(JOIN_SETTLE_SEC + 5);
      sim.setDriver(nextDriver);
      sim.tick(5);
      sim.surface = TrackLocation.OnTrack;
      sim.tick(JOIN_SETTLE_SEC);
      expect(lastInput().actual).toMatchObject([
        { driverId, planIndex: slot, startLap, endLap: startLap + 2 },
        { driverId: nextDriver, planIndex: slot + 1, startLap: startLap + 2 },
      ]);
    });

    it('keeps the plan stint when the laps load during an extra fuel stop', () => {
      const { sim, slot, startLap, driverId } = midRace(20);
      sim.fuelVisible = true;
      sim.fuel = 10;
      sim.setDriver(driverId);
      sim.lapCountOverride = -1;
      sim.tick(4);
      sim.surface = TrackLocation.InPitStall;
      sim.tick(3);
      sim.lapCountOverride = null;
      sim.fuel += 20;
      sim.tick(25);
      sim.surface = TrackLocation.OnTrack;
      sim.tick(JOIN_SETTLE_SEC);
      expect(lastInput().actual).toMatchObject([
        { driverId, planIndex: slot, startLap, endLap: startLap + 20 },
        { driverId, planIndex: slot, startLap: startLap + 20, endLap: null },
      ]);
    });

    it('keeps the laps before an extra stop when the driver flickers in the stall', () => {
      const { sim, slot, startLap, driverId, otherId } = midRace(8);
      sim.fuelVisible = true;
      sim.fuel = 15;
      sim.setDriver(driverId);
      sim.tick(5);
      sim.surface = TrackLocation.InPitStall;
      sim.tick(2);
      sim.setDriver(otherId);
      sim.tick(2);
      sim.setDriver(driverId);
      sim.fuel += 15;
      sim.tick(25);
      sim.surface = TrackLocation.OnTrack;
      sim.tick(JOIN_SETTLE_SEC);
      expect(lastInput().actual).toMatchObject([
        { driverId, planIndex: slot, startLap, endLap: startLap + 8 },
        { driverId, planIndex: slot, startLap: startLap + 8, endLap: null },
      ]);
    });

    it('keeps the stint times in order when the next driver shows before the stop', () => {
      const { sim, selection, slot, planned, startLap, otherId } = midRace(0);
      const nextDriver = selection.strategy.stints[slot + 1].driverId ?? 0;
      sim.laps = startLap + planned.laps - 1;
      sim.setDriver(nextDriver);
      sim.tick(5);
      sim.surface = TrackLocation.InPitStall;
      sim.tick(3);
      sim.setDriver(otherId);
      sim.tick(3);
      sim.setDriver(nextDriver);
      sim.tick(25);
      sim.surface = TrackLocation.OnTrack;
      sim.tick(JOIN_SETTLE_SEC);
      expect(lastInput().actual).toMatchObject([
        { driverId: nextDriver, planIndex: slot + 1, endLap: null },
      ]);
    });

    describe('rejoining during a stop', () => {
      const rejoinInStall = (missedStints: number, lapsIn = 0) => {
        const persistence = memoryPersistence();
        const { sim, selection } = start({ persistence });
        const { stints } = selection.strategy;
        sim.driveLaps(5);
        sim.processor.onLifecycle({ type: 'disconnect' });
        const laps = lapsBefore(selection, missedStints + 1) + lapsIn;
        sim.time += (laps - sim.laps) * PLAN_LAP_SEC;
        sim.laps = laps;
        sim.processor.onLifecycle({ type: 'enter', replay: false });
        const oldDriver = stints[missedStints].driverId ?? DRIVER_A;
        const newDriver = stints[missedStints + 1].driverId ?? DRIVER_B;
        return { sim, selection, laps, oldDriver, newDriver, persistence };
      };
      const expectOrdered = (record: RacePlanHistoryRecord | undefined) => {
        for (const stint of record?.stints ?? []) {
          expect(stint.endSec ?? Infinity).toBeGreaterThanOrEqual(
            stint.startSec
          );
          expect(stint.endLap ?? Infinity).toBeGreaterThanOrEqual(
            stint.startLap
          );
        }
      };

      it.each([
        { name: 'from the start', before: 0, approach: 0, lapsLoad: 0 },
        { name: 'part way through', before: 5, approach: 0, lapsLoad: 0 },
        { name: 'before the stall', before: 0, approach: 3, lapsLoad: 0 },
        { name: 'before the laps', before: 0, approach: 0, lapsLoad: 2 },
      ])(
        'counts the stop once when the new driver shows $name',
        ({ before, approach, lapsLoad }) => {
          const { sim, laps, oldDriver, newDriver, persistence } =
            rejoinInStall(0);
          sim.setDriver(before > 0 ? oldDriver : newDriver);
          sim.tick(approach);
          sim.surface = TrackLocation.InPitStall;
          if (lapsLoad > 0) sim.lapCountOverride = -1;
          sim.tick();
          const entry = sim.time;
          sim.tick(Math.max(before, lapsLoad));
          sim.lapCountOverride = null;
          sim.setDriver(newDriver);
          sim.tick(30);
          sim.surface = TrackLocation.OnTrack;
          sim.tick(JOIN_SETTLE_SEC + 1);
          expect(lastInput().actual).toMatchObject([
            { planIndex: 0, startLap: 0, endLap: laps },
            {
              driverId: newDriver,
              planIndex: 1,
              startLap: laps,
              endLap: null,
            },
          ]);
          const { raceStartMs } = sim.snapshot;
          expect(lastInput().actual[0].endSec).toBeCloseTo(
            (CLOCK_BASE_MS + entry * 1000 - (raceStartMs ?? 0)) / 1000,
            0
          );
          expect(sim.snapshot.stops).toMatchObject([{ lap: laps }]);
          expectOrdered(persistence.records.get(SUB_SESSION_ID));
        }
      );

      it('finds the right stint when another stop was missed while away', () => {
        const { sim, laps, newDriver, persistence } = rejoinInStall(2);
        sim.setDriver(newDriver);
        sim.surface = TrackLocation.InPitStall;
        sim.tick(30);
        sim.surface = TrackLocation.OnTrack;
        sim.tick(JOIN_SETTLE_SEC + 1);
        expect(lastInput().actual.at(-1)).toMatchObject({
          driverId: newDriver,
          planIndex: 3,
          startLap: laps,
          endLap: null,
        });
        expectOrdered(persistence.records.get(SUB_SESSION_ID));
      });

      it.each([
        { lapsIn: 10, approach: 0 },
        { lapsIn: 20, approach: 4 },
      ])(
        'keeps an extra fuel stop $lapsIn laps after the missed swap apart from it',
        ({ lapsIn, approach }) => {
          const { sim, laps, newDriver, persistence } = rejoinInStall(
            0,
            lapsIn
          );
          const swapLap = laps - lapsIn;
          sim.fuel = 10;
          sim.setDriver(newDriver);
          sim.tick(approach);
          sim.surface = TrackLocation.InPitStall;
          sim.tick(2);
          sim.fuel += 20;
          sim.tick(28);
          sim.surface = TrackLocation.OnTrack;
          sim.tick(JOIN_SETTLE_SEC + 1);
          expect(lastInput().actual).toMatchObject([
            { planIndex: 0, startLap: 0, endLap: swapLap },
            { driverId: newDriver, planIndex: 1, startLap: swapLap },
            { driverId: newDriver, planIndex: 1, startLap: laps, endLap: null },
          ]);
          expect(sim.snapshot.stops).toMatchObject([{ driverChanged: false }]);
          expectOrdered(persistence.records.get(SUB_SESSION_ID));
        }
      );

      it.each([8, 18])(
        'does not mark a swap on a %i s stop well after the missed one',
        (stallSec) => {
          const { sim, newDriver } = rejoinInStall(0, 10);
          sim.fuelVisible = false;
          sim.setDriver(newDriver);
          sim.surface = TrackLocation.InPitStall;
          sim.tick(stallSec);
          sim.surface = TrackLocation.OnTrack;
          sim.tick(JOIN_SETTLE_SEC + 1);
          expect(sim.snapshot.stops).toMatchObject([{ driverChanged: false }]);
          expect(lastInput().actual).toMatchObject([
            { planIndex: 0, endLap: BOX_AFTER_LAPS },
            { planIndex: 1, startLap: BOX_AFTER_LAPS, endLap: null },
          ]);
        }
      );

      it('counts a planned stop when the laps load during it', () => {
        const { sim, selection, laps, newDriver } = rejoinInStall(0, 34);
        expect(selection.strategy.stints[2].driverId).toBe(newDriver);
        sim.fuel = 5;
        sim.lapCountOverride = -1;
        sim.setDriver(newDriver);
        sim.surface = TrackLocation.InPitStall;
        sim.tick(3);
        sim.lapCountOverride = null;
        sim.fuel += 25;
        sim.tick(27);
        sim.surface = TrackLocation.OnTrack;
        sim.tick(JOIN_SETTLE_SEC + 1);
        expect(lastInput().actual.at(-1)).toMatchObject({
          driverId: newDriver,
          planIndex: 2,
          startLap: laps,
          endLap: null,
        });
      });

      it('keeps the stint times in order when two new drivers show in one stop', () => {
        const { sim, selection, newDriver, persistence } = rejoinInStall(0);
        const third = selection.strategy.stints.find(
          ({ driverId }) =>
            driverId !== newDriver &&
            driverId !== selection.strategy.stints[0].driverId
        )?.driverId;
        sim.setDriver(newDriver);
        sim.surface = TrackLocation.InPitStall;
        sim.tick(JOIN_SETTLE_SEC + 5);
        sim.setDriver(third ?? 0);
        sim.tick(5);
        sim.surface = TrackLocation.OnTrack;
        sim.tick(JOIN_SETTLE_SEC + 1);
        expect(lastInput().actual.at(-1)?.driverId).toBe(third);
        expectOrdered(persistence.records.get(SUB_SESSION_ID));
      });

      it('marks the swap on a short stop that ends before the rejoin settles', () => {
        const { sim, newDriver } = rejoinInStall(0);
        sim.fuelVisible = false;
        sim.setDriver(newDriver);
        sim.surface = TrackLocation.InPitStall;
        sim.tick(12);
        sim.surface = TrackLocation.OnTrack;
        sim.tick(JOIN_SETTLE_SEC + 1);
        expect(sim.snapshot.stops).toMatchObject([{ driverChanged: true }]);
        expect(lastInput().actual.map((stint) => stint.planIndex)).toEqual([
          0, 1,
        ]);
      });
    });

    it('counts a late stop once in a double stint when joining just before it', () => {
      const { sim, selection } = midRace(1);
      const { stints } = selection.strategy;
      const driverId = stints[2].driverId ?? 0;
      expect(stints[1].driverId).toBe(driverId);
      const lap = lapsBefore(selection, 2) + 1;
      sim.laps = lap;
      sim.setDriver(driverId);
      sim.tick(2);
      sim.surface = TrackLocation.InPitStall;
      sim.tick(30);
      sim.surface = TrackLocation.OnTrack;
      sim.tick(JOIN_SETTLE_SEC);
      expect(lastInput().actual).toMatchObject([
        { driverId, planIndex: 2, startLap: lap, endLap: null },
      ]);
    });

    it('records the current driver when the race ends just after a rejoin', () => {
      const persistence = memoryPersistence();
      const { sim } = start({ persistence });
      sim.driveLaps(10);
      sim.processor.onLifecycle({ type: 'disconnect' });
      sim.processor.onLifecycle({ type: 'enter', replay: false });
      sim.setDriver(DRIVER_B);
      sim.tick(5);
      sim.state = SessionState.Checkered;
      sim.tick();
      sim.laps += 1;
      sim.tick();
      expect(sim.snapshot).toMatchObject({
        status: 'finished',
        driverId: DRIVER_B,
      });
      const record = persistence.records.get(SUB_SESSION_ID);
      expect(record?.finished).toBe(true);
      expect(record?.stints.map((stint) => stint.driverId)).toEqual([
        DRIVER_A,
        DRIVER_B,
      ]);
      expect(record?.stints.at(-1)).toMatchObject({ endLap: 11 });
    });

    it('finds a missed stop in a double stint soon after it', () => {
      const persistence = memoryPersistence();
      const { sim, selection } = start({ persistence });
      const { stints } = selection.strategy;
      expect(stints[2].driverId).toBe(stints[1].driverId);
      sim.driveLaps(stints[0].laps);
      sim.pit({ fuelAdd: 30, driverTo: stints[1].driverId ?? DRIVER_B });
      sim.driveLaps(5);
      sim.processor.onLifecycle({ type: 'disconnect' });
      const startLap = lapsBefore(selection, 2);
      sim.time += (startLap + 5 - sim.laps) * PLAN_LAP_SEC;
      sim.laps = startLap + 5;
      sim.processor.onLifecycle({ type: 'enter', replay: false });
      sim.setDriver(stints[2].driverId ?? DRIVER_B);
      sim.tick(JOIN_SETTLE_SEC + 1);
      expect(lastInput().actual.map((stint) => stint.planIndex)).toEqual([
        0, 1, 2,
      ]);
      expect(lastInput().actual[2].startLap).toBe(startLap);
    });

    const rejoinAfter = (missedStints: number) => {
      const persistence = memoryPersistence();
      const { sim, selection } = start({ persistence });
      const { stints } = selection.strategy;
      sim.setDriver(stints[0].driverId ?? DRIVER_A);
      sim.driveLaps(5);
      sim.processor.onLifecycle({ type: 'disconnect' });
      const laps = lapsBefore(selection, missedStints) + 10;
      sim.time += (laps - sim.laps) * PLAN_LAP_SEC;
      sim.laps = laps;
      sim.processor.onLifecycle({ type: 'enter', replay: false });
      sim.setDriver(stints[missedStints].driverId ?? DRIVER_A);
      sim.tick(JOIN_SETTLE_SEC + 1);
      return { sim, selection, startLap: laps - 10 };
    };

    it('moves on to the next stint after a rejoin that missed one stop', () => {
      const { sim, selection, startLap } = rejoinAfter(1);
      expect(lastInput().actual).toHaveLength(2);
      expect(lastInput().actual[0]).toMatchObject({
        startLap: 0,
        endLap: startLap,
        planIndex: 0,
      });
      expect(lastInput().actual[1]).toMatchObject({
        driverId: selection.strategy.stints[1].driverId,
        startLap,
        endLap: null,
        planIndex: 1,
      });
      expect(sim.snapshot.lapsInStint).toBe(10);
      expect(sim.snapshot.stops).toEqual([]);
    });

    it('keeps only the current stint after a rejoin that missed more stops', () => {
      const { sim, startLap } = rejoinAfter(3);
      expect(lastInput().actual).toHaveLength(1);
      expect(lastInput().actual[0]).toMatchObject({
        startLap,
        endLap: null,
        planIndex: 3,
      });
      expect(sim.snapshot.lapsInStint).toBe(10);
    });
  });

  it('keeps an observed green flag when a plan is selected mid-race', () => {
    let plan: RacePlanSelection | null = null;
    const { sim, selection } = start({ plan: () => plan });
    sim.driveLaps(100);
    plan = selection;
    sim.tick();
    expect(lastInput().actual[0]).toMatchObject({
      startLap: 0,
      startSec: 0,
      planIndex: 0,
    });
  });

  it('keeps observed stops and stint boundaries when the first plan arrives', () => {
    let plan: RacePlanSelection | null = null;
    const persistence = memoryPersistence();
    const { sim, selection } = start({
      green: false,
      persistence,
      plan: () => plan,
    });
    sim.laps = 100;
    sim.time = 6000;
    sim.state = SessionState.Racing;
    sim.processor.onFrame(sim.frame());
    sim.pit({ driverTo: DRIVER_B });
    const before = persistence.records.get(SUB_SESSION_ID);
    expect(before?.stints).toHaveLength(2);
    plan = selection;
    sim.tick();
    expect(sim.snapshot.stops).toEqual(before?.stops);
    expect(lastInput().actual.map((stint) => stint.planIndex)).toEqual([2, 3]);
    expect(lastInput().actual[0].endLap).toBe(before?.stints[0].endLap);
    expect(lastInput().actual[0].endSec).toBe(before?.stints[0].endSec);
    expect(lastInput().actual[1]).toEqual({
      ...before?.stints[1],
      planIndex: 3,
    });
  });

  it.each([
    { name: 'during the stall', swapInStall: true, sessionDelaySec: 0 },
    { name: 'at the exit', swapInStall: false, sessionDelaySec: 0 },
    { name: 'after the exit', swapInStall: false, sessionDelaySec: 5 },
  ])(
    'clears measured fuel and pace when a driver swap is reported $name',
    (swap) => {
      const { sim } = start();
      sim.driveLaps(5, { lapSec: 60, fuelPerLap: 1 });
      expect(sim.snapshot).toMatchObject({ fuelPerLap: 1, lapTimeSec: 60 });
      sim.pit({ fuelAdd: 20, driverTo: DRIVER_B, ...swap });
      expect(sim.snapshot).toMatchObject({
        driverId: DRIVER_B,
        fuelPerLap: null,
        lapTimeSec: null,
      });
      expect(lastInput()).toMatchObject({ fuelPerLap: null, lapTimeSec: null });
      // Ignore the out-lap, then wait for three clean laps by the new driver.
      sim.driveLaps(3, { lapSec: 90, fuelPerLap: 1.5 });
      expect(sim.snapshot).toMatchObject({
        fuelPerLap: null,
        lapTimeSec: null,
      });
      sim.lap({ lapSec: 90, fuelPerLap: 1.5 });
      expect(sim.snapshot).toMatchObject({ fuelPerLap: 1.5, lapTimeSec: 90 });
    }
  );

  it('fills the box lap and current stint from the real engine', async () => {
    const actual = await vi.importActual<typeof import('./racePlanRebaseline')>(
      './racePlanRebaseline'
    );
    engine.mockImplementation(actual.rebaselinePlan);
    const { sim } = start();
    sim.driveLaps(5);
    sim.pit({ stallSec: 180 });
    sim.driveLaps(2);
    const snapshot = sim.snapshot;
    expect(snapshot.currentStintIndex).toBe(0);
    expect(snapshot.stints[0].status).toBe('current');
    expect(snapshot.boxLap).not.toBeNull();
    expect(snapshot.lapsUntilBox).toBe((snapshot.boxLap ?? 0) - 8);
    expect(snapshot.driftSec).not.toBeNull();
  });

  it('runs a planned stop and then an early damage stop through the real engine', async () => {
    const actual = await vi.importActual<typeof import('./racePlanRebaseline')>(
      './racePlanRebaseline'
    );
    engine.mockImplementation(actual.rebaselinePlan);
    const { sim } = start({ green: false });
    sim.fuel = 36;
    sim.green();
    const fuelPerLap = 1.05;

    sim.driveLaps(33, { fuelPerLap });
    expect(sim.snapshot.lapsUntilBox).toBe(0);
    sim.pit({ fuelAdd: 36 - sim.fuel, driverTo: DRIVER_B });
    sim.driveLaps(2, { fuelPerLap });
    const afterPlannedStop = sim.snapshot;
    expect(afterPlannedStop.currentStintIndex).toBe(1);
    expect(afterPlannedStop.stints[0]).toMatchObject({
      status: 'done',
      laps: 33,
      rebuilt: false,
    });
    expect(afterPlannedStop.stints[1]).toMatchObject({
      status: 'current',
      driverId: DRIVER_B,
      startLap: 33,
    });
    expect(afterPlannedStop.boxLap).toBe(33 + 34);
    expect(afterPlannedStop.stops.at(-1)).toMatchObject({
      lap: 33,
      driverChanged: true,
      unplanned: false,
    });
    expect(
      afterPlannedStop.stints.filter(
        (s) => s.status === 'upcoming' && s.rebuilt
      )
    ).toEqual([]);

    sim.driveLaps(5, { fuelPerLap });
    sim.pit({ stallSec: 120, fuelAdd: 36 - sim.fuel });
    sim.driveLaps(1, { fuelPerLap });
    const afterDamage = sim.snapshot;
    expect(afterDamage.stops.at(-1)).toMatchObject({
      lap: 40,
      driverChanged: false,
      unplanned: true,
    });
    expect(afterDamage.currentStintIndex).toBe(2);
    expect(afterDamage.stints[2]).toMatchObject({
      status: 'current',
      startLap: 40,
      driverId: DRIVER_B,
    });
    expect(afterDamage.boxLap).toBeGreaterThan(40 + 30);
    expect(afterDamage.boxLap).toBeLessThanOrEqual(40 + 34);
    const upcoming = afterDamage.stints.filter((s) => s.status === 'upcoming');
    expect(upcoming.length).toBeGreaterThan(0);
    expect(upcoming.every((s) => s.rebuilt)).toBe(true);
  });

  it('needs three clean green-flag laps before reporting measurements', () => {
    const { sim } = start();
    // The start lap, a caution lap and the lap begun under it are left out.
    sim.lap();
    sim.lap({ flags: GlobalFlags.Caution });
    sim.driveLaps(3);
    expect(sim.snapshot.fuelPerLap).toBeNull();
    expect(sim.snapshot.lapTimeSec).toBeNull();
    sim.lap();
    expect(sim.snapshot.fuelPerLap).toBe(1);
    expect(sim.snapshot.lapTimeSec).toBe(PLAN_LAP_SEC);
  });

  it('keeps the stint and box lap through a long repair stop, and the drift shows the loss', () => {
    const { sim } = start();
    sim.driveLaps(5);
    sim.pit({ stallSec: 180 });
    sim.driveLaps(2);
    const snapshot = sim.snapshot;
    expect(snapshot.stops).toEqual([
      {
        lap: 5,
        elapsedSec: 5 * PLAN_LAP_SEC + 11,
        durationSec: 180,
        fuelAdded: 0,
        fuelAssumed: false,
        driverChanged: false,
        compoundChanged: false,
        unplanned: true,
      },
    ]);
    expect(snapshot.boxLap).toBe(BOX_AFTER_LAPS);
    expect(snapshot.lapsInStint).toBe(7);
    expect(lastInput().actual).toHaveLength(1);
    expect(lastInput().elapsedSec).toBe(7 * PLAN_LAP_SEC + 200);
    expect(snapshot.driftSec).toBe(200);
  });

  it('starts a new stint on a fuel stop with a driver change seen after the exit', () => {
    const { sim } = start();
    sim.driveLaps(3);
    sim.pit({
      stallSec: 40,
      fuelAdd: 20,
      driverTo: DRIVER_B,
      sessionDelaySec: 5,
    });
    sim.driveLaps(2);
    expect(sim.snapshot.stops).toMatchObject([
      { lap: 3, fuelAdded: 20, driverChanged: true, fuelAssumed: false },
    ]);
    expect(sim.snapshot.driverId).toBe(DRIVER_B);
    expect(sim.snapshot.currentStintIndex).toBe(1);
    expect(sim.snapshot.lapsInStint).toBe(2);
    expect(lastInput().actual).toEqual([
      {
        driverId: DRIVER_A,
        startLap: 0,
        startSec: 0,
        endLap: 3,
        endSec: 191,
        planIndex: 0,
        fueled: true,
      },
      {
        driverId: DRIVER_B,
        startLap: 3,
        startSec: 231,
        endLap: null,
        endSec: null,
        planIndex: 1,
        fueled: true,
      },
    ]);
  });

  it('starts a new stint on a driver change with no fuel, even when the session info lags', () => {
    const { sim } = start();
    sim.driveLaps(3);
    sim.pit({ stallSec: 40, driverTo: DRIVER_B, sessionDelaySec: 8 });
    expect(sim.snapshot.stops).toMatchObject([
      { lap: 3, fuelAdded: 0, driverChanged: true },
    ]);
    expect(lastInput().actual).toEqual([
      {
        driverId: DRIVER_A,
        startLap: 0,
        startSec: 0,
        endLap: 3,
        endSec: 191,
        planIndex: 0,
        fueled: true,
      },
      {
        driverId: DRIVER_B,
        startLap: 3,
        startSec: 231,
        endLap: null,
        endSec: null,
        planIndex: 1,
        fueled: false,
      },
    ]);
  });

  it('moves to the next plan stint on a planned fuel stop by the same driver', () => {
    const { sim } = start();
    sim.driveLaps(BOX_AFTER_LAPS - 2);
    sim.pit({ fuelAdd: 25 });
    expect(sim.snapshot.stops[0].unplanned).toBe(false);
    expect(lastInput().actual.at(-1)).toMatchObject({
      driverId: DRIVER_A,
      planIndex: 1,
      fueled: true,
    });
  });

  it('keeps the plan stint when an unplanned fuel stop splits it', () => {
    const { sim } = start();
    sim.driveLaps(4);
    sim.pit({ fuelAdd: 5 });
    expect(sim.snapshot.stops[0].unplanned).toBe(true);
    expect(
      lastInput().actual.map(({ planIndex, fueled }) => ({
        planIndex,
        fueled,
      }))
    ).toEqual([
      { planIndex: 0, fueled: true },
      { planIndex: 0, fueled: true },
    ]);
  });

  it('counts any stop as unplanned once the stint is due to run to the flag', () => {
    const { sim } = start();
    engine.mockImplementation((input) => ({
      ...fakeEngine(input),
      boxLap: null,
    }));
    sim.driveLaps(BOX_AFTER_LAPS - 2);
    sim.pit({ fuelAdd: 25 });
    expect(sim.snapshot.stops[0].unplanned).toBe(true);
    expect(lastInput().actual.map(({ planIndex }) => planIndex)).toEqual([
      0, 0,
    ]);
  });

  it('moves a split stint to the next plan slot when the swap shows late', () => {
    const { sim } = start();
    sim.driveLaps(4);
    sim.pit({ fuelAdd: 5, driverTo: DRIVER_B, sessionDelaySec: 8 });
    expect(lastInput().actual.at(-1)).toMatchObject({
      driverId: DRIVER_B,
      planIndex: 1,
      fueled: true,
    });
  });

  it('sees a swap made while the car is still in the stall', () => {
    const { sim } = start();
    sim.driveLaps(2);
    sim.pit({ stallSec: 40, driverTo: DRIVER_B, swapInStall: true });
    expect(sim.snapshot.stops).toMatchObject([{ driverChanged: true }]);
    expect(lastInput().actual.map((stint) => stint.driverId)).toEqual([
      DRIVER_A,
      DRIVER_B,
    ]);
  });

  it.each([0, 5])(
    'sees a swap reported before the first stall tick with %s litres added',
    (fuelAdd) => {
      const { sim } = start();
      sim.driveLaps(5, { fuelPerLap: 1, lapSec: 60 });
      expect(sim.snapshot).toMatchObject({ fuelPerLap: 1, lapTimeSec: 60 });
      sim.pitRoad = true;
      sim.surface = TrackLocation.ApproachingPits;
      sim.tick();
      sim.setDriver(DRIVER_B);
      sim.surface = TrackLocation.InPitStall;
      sim.tick();
      sim.fuel += fuelAdd;
      sim.tick(5);
      sim.surface = TrackLocation.ApproachingPits;
      sim.tick();
      expect(sim.snapshot.stops).toMatchObject([
        { driverChanged: true, fuelAdded: fuelAdd, unplanned: true },
      ]);
      expect(lastInput().actual).toHaveLength(2);
      expect(lastInput().actual[0]).toMatchObject({
        driverId: DRIVER_A,
        endLap: 5,
      });
      expect(lastInput().actual[1]).toMatchObject({
        driverId: DRIVER_B,
        startLap: 5,
        planIndex: 1,
        fueled: fuelAdd > 0,
      });
      expect(sim.snapshot).toMatchObject({
        fuelPerLap: null,
        lapTimeSec: null,
      });
    }
  );

  it('advances a double stint on a fuel stop with the same driver', () => {
    const { sim } = start();
    sim.driveLaps(3);
    sim.pit({ fuelAdd: 25, driverTo: DRIVER_B });
    sim.driveLaps(3);
    sim.pit({ fuelAdd: 25 });
    sim.driveLaps(1);
    expect(sim.snapshot.stops.map((stop) => stop.driverChanged)).toEqual([
      true,
      false,
    ]);
    expect(lastInput().actual.map((stint) => stint.driverId)).toEqual([
      DRIVER_A,
      DRIVER_B,
      DRIVER_B,
    ]);
    expect(lastInput().actual[2].startLap).toBe(6);
    expect(sim.snapshot.currentStintIndex).toBe(2);
    expect(sim.snapshot.boxLap).toBe(6 + BOX_AFTER_LAPS);
  });

  it('starts a new stint from an early damage stop that adds fuel', () => {
    const { sim } = start();
    sim.driveLaps(4);
    sim.pit({ stallSec: 90, fuelAdd: 4 });
    sim.lap();
    expect(sim.snapshot.stops).toMatchObject([
      { lap: 4, fuelAdded: 4, unplanned: true, driverChanged: false },
    ]);
    expect(lastInput().actual).toHaveLength(2);
    expect(lastInput().actual[1]).toMatchObject({
      driverId: DRIVER_A,
      startLap: 4,
    });
    expect(sim.snapshot.boxLap).toBe(4 + BOX_AFTER_LAPS);
  });

  it('passes the real fuel level after a partial fill', () => {
    const { sim } = start();
    sim.driveLaps(5);
    sim.pit({ stallSec: 12, fuelAdd: 6 });
    sim.lap();
    expect(sim.snapshot.stops[0].fuelAdded).toBe(6);
    expect(lastInput().fuelLevel).toBeCloseTo(30 - 6 + 6);
    expect(sim.snapshot.fuelLevel).toBeCloseTo(30);
  });

  it('re-measures in the wet and again back on slicks', () => {
    const { sim } = start();
    sim.driveLaps(4);
    expect(sim.snapshot.fuelPerLap).toBe(1);
    sim.pit({ fuelAdd: 10, compoundTo: 1 });
    expect(sim.snapshot.conditions).toBe('wet');
    expect(sim.snapshot.stops[0].compoundChanged).toBe(true);
    expect(sim.snapshot.fuelPerLap).toBeNull();
    expect(lastInput().conditions).toBe('wet');

    sim.driveLaps(4, { lapSec: 70, fuelPerLap: 1.2 });
    expect(sim.snapshot.fuelPerLap).toBe(1.2);
    expect(sim.snapshot.lapTimeSec).toBe(70);
    expect(lastInput()).toMatchObject({
      conditions: 'wet',
      fuelPerLap: 1.2,
      lapTimeSec: 70,
    });

    sim.pit({ fuelAdd: 10, compoundTo: 0 });
    expect(sim.snapshot.conditions).toBe('dry');
    expect(sim.snapshot.fuelPerLap).toBeNull();
    sim.driveLaps(4);
    expect(sim.snapshot.fuelPerLap).toBe(1);
  });

  it('assumes a full tank at a long stop when the fuel level cannot be seen', () => {
    const { sim } = start();
    sim.fuelVisible = false;
    sim.driveLaps(4);
    expect(sim.snapshot).toMatchObject({
      fuelVisible: false,
      fuelLevel: null,
      fuelPerLap: null,
      lapTimeSec: PLAN_LAP_SEC,
    });
    sim.pit({ stallSec: 30 });
    expect(sim.snapshot.stops).toMatchObject([
      { fuelAdded: null, fuelAssumed: true },
    ]);
    expect(lastInput().actual).toHaveLength(2);
    expect(lastInput().fuelLevel).toBeNull();

    sim.pit({ stallSec: 10 });
    expect(sim.snapshot.stops[1]).toMatchObject({
      fuelAdded: null,
      fuelAssumed: false,
    });
    expect(lastInput().actual).toHaveLength(2);
  });

  it('rebuilds from a newer plan and keeps the actual history', () => {
    let selection = fixturePlan();
    const { sim } = start({ plan: () => selection });
    sim.driveLaps(3);
    sim.pit({ fuelAdd: 20, driverTo: DRIVER_B });
    const before = lastInput().actual;
    const calls = engine.mock.calls.length;

    selection = {
      ...selection,
      strategy: { ...selection.strategy, updatedAt: '2030-06-01T15:00:00Z' },
    };
    sim.tick();
    expect(engine.mock.calls.length).toBe(calls + 1);
    expect(lastInput().strategy.updatedAt).toBe('2030-06-01T15:00:00Z');
    expect(lastInput().actual).toEqual(before);
    expect(sim.snapshot.planUpdatedAt).toBe('2030-06-01T15:00:00Z');
    expect(sim.snapshot.stops).toHaveLength(1);
  });

  it('saves the history and resumes it after a restart', () => {
    const persistence = memoryPersistence();
    const { sim } = start({ persistence });
    sim.driveLaps(3);
    sim.pit({ fuelAdd: 20, driverTo: DRIVER_B });
    sim.driveLaps(2);
    const before = sim.snapshot;
    const actual = lastInput().actual;
    expect(persistence.records.get(SUB_SESSION_ID)).toMatchObject({
      sessionNum: RACE_SESSION,
      raceStartMs: before.raceStartMs,
      finished: false,
      stops: before.stops,
    });

    const restarted = new RacePlanProgressProcessor({
      getPlan: fixturePlan,
      persistence,
      now: () => CLOCK_BASE_MS + sim.time * 1000,
    });
    sim.processor = restarted;
    restarted.init(makeSession(sim.sessionOptions));
    sim.lap();
    expect(persistence.load).toHaveBeenCalledWith(SUB_SESSION_ID);
    expect(restarted.snapshot()).toMatchObject({
      status: 'racing',
      raceStartMs: before.raceStartMs,
      elapsedSec: before.elapsedSec + PLAN_LAP_SEC,
      teamLaps: 6,
      driverId: DRIVER_B,
      stops: before.stops,
    });
    expect(lastInput().actual).toEqual(actual);
  });

  it('tracks nothing and writes nothing in a replay', () => {
    const persistence = memoryPersistence();
    const { sim } = start({ persistence, sourceReplay: true });
    sim.driveLaps(2);
    sim.pit({ fuelAdd: 10 });
    expect(sim.snapshot.status).toBe('replay');
    expect(sim.snapshot.stops).toEqual([]);
    expect(engine).not.toHaveBeenCalled();
    expect(persistence.save).not.toHaveBeenCalled();
    expect(persistence.load).not.toHaveBeenCalled();
  });

  it('tracks nothing and writes nothing in a loaded replay file', () => {
    const persistence = memoryPersistence();
    const { sim } = start({ persistence, green: false });
    sim.setSession({ simMode: 'replay' });
    sim.green();
    sim.driveLaps(2);
    sim.pit({ fuelAdd: 10 });
    expect(sim.snapshot.status).toBe('replay');
    expect(sim.snapshot.stops).toEqual([]);
    expect(persistence.save).not.toHaveBeenCalled();
  });

  it('keeps tracking a spectated race, where the sim reports replay playing', () => {
    const persistence = memoryPersistence();
    const { sim } = start({ persistence, green: false });
    sim.replay = true;
    sim.green();
    sim.driveLaps(3);
    sim.pit({ fuelAdd: 20, driverTo: DRIVER_B, sessionDelaySec: 5 });
    sim.driveLaps(1);
    expect(sim.snapshot).toMatchObject({
      status: 'racing',
      teamLaps: 4,
      driverId: DRIVER_B,
      stops: [{ lap: 3, fuelAdded: 20, driverChanged: true }],
    });
    expect(lastInput().actual.map((stint) => stint.driverId)).toEqual([
      DRIVER_A,
      DRIVER_B,
    ]);
    expect(persistence.save).toHaveBeenCalled();
  });

  it('ignores a replay rewind: no repeated stops, laps never go back', () => {
    const { sim } = start();
    sim.replay = true;
    sim.driveLaps(3);
    sim.pit({ fuelAdd: 20 });
    sim.lap();
    const live = { time: sim.time, laps: sim.laps, fuel: sim.fuel };

    sim.time = live.time - 300;
    sim.laps = 2;
    sim.pit({ fuelAdd: 20, driverTo: DRIVER_B });
    sim.setDriver(DRIVER_A);
    expect(sim.snapshot.teamLaps).toBe(4);

    Object.assign(sim, live);
    sim.lap();
    expect(sim.snapshot.stops).toHaveLength(1);
    expect(sim.snapshot.teamLaps).toBe(5);
    expect(lastInput().actual).toHaveLength(2);
    expect(lastInput().actual[1].driverId).toBe(DRIVER_A);
  });

  it('keeps the lap count while the car is not in the world', () => {
    const { sim } = start();
    sim.driveLaps(5);
    sim.pit({ fuelAdd: 20 });
    sim.driveLaps(2);
    sim.surface = TrackLocation.NotInWorld;
    sim.lapCountOverride = -1;
    sim.tick(5);
    sim.setDriver(DRIVER_B);
    sim.tick(5);
    expect(sim.snapshot.teamLaps).toBe(7);
    expect(lastInput().teamLaps).toBe(7);
    expect(lastInput().actual).toHaveLength(3);
    expect(lastInput().actual[2]).toMatchObject({
      driverId: DRIVER_B,
      startLap: 7,
      fueled: false,
    });
    expect(lastInput().actual[1]).toMatchObject({ startLap: 5, endLap: 7 });
  });

  it('flags a plan made for another team or track', () => {
    const { sim } = start();
    sim.processor.init(makeSession({ teamId: 1234, trackId: 99 }));
    sim.tick();
    expect(sim.snapshot.mismatches).toEqual(['team', 'track']);
    sim.processor.init(makeSession({ trackId: 99 }));
    sim.tick();
    expect(sim.snapshot.mismatches).toEqual(['track']);
    sim.processor.init(makeSession());
    sim.tick();
    expect(sim.snapshot.mismatches).toEqual([]);
  });

  it('finishes when the team car takes the checkered flag, not the leader', () => {
    const persistence = memoryPersistence();
    const { sim } = start({ persistence });
    sim.driveLaps(2);
    sim.state = SessionState.Checkered;
    sim.tick(10);
    expect(sim.snapshot.status).not.toBe('finished');
    sim.lap();
    expect(sim.snapshot.status).toBe('finished');
    expect(lastInput().actual[0]).toMatchObject({ endLap: 3 });
    expect(lastInput().remainingSec).toBe(0);
    expect(persistence.records.get(SUB_SESSION_ID)?.finished).toBe(true);
  });

  it('finishes at once when the team car takes the flag as the leader', () => {
    const { sim } = start();
    sim.driveLaps(2);
    sim.tick(PLAN_LAP_SEC - 1);
    sim.laps += 1;
    sim.state = SessionState.Checkered;
    sim.tick();
    expect(sim.snapshot.status).toBe('finished');
    expect(lastInput().actual[0]).toMatchObject({ endLap: 3 });
  });

  it('finishes at cool-down when the team car does not cross the line again', () => {
    const { sim } = start();
    sim.driveLaps(2);
    sim.state = SessionState.Checkered;
    sim.tick(10);
    sim.state = SessionState.CoolDown;
    sim.tick();
    expect(sim.snapshot.status).toBe('finished');
    expect(lastInput().actual[0]).toMatchObject({ endLap: 2 });
  });

  it('keeps the final stint at the crossing lap through the cool-down lap', () => {
    const persistence = memoryPersistence();
    const { sim } = start({ persistence });
    sim.driveLaps(2);
    sim.state = SessionState.Checkered;
    sim.lap();
    expect(lastInput().actual[0]).toMatchObject({ endLap: 3 });
    sim.state = SessionState.CoolDown;
    sim.driveLaps(2);
    expect(lastInput().actual[0]).toMatchObject({ endLap: 3 });
    expect(persistence.records.get(SUB_SESSION_ID)?.stints[0]).toMatchObject({
      endLap: 3,
    });
  });

  it('counts one lap after a cool-down finish, then stops', () => {
    const { sim } = start();
    sim.driveLaps(2);
    sim.state = SessionState.Checkered;
    sim.tick(10);
    sim.state = SessionState.CoolDown;
    sim.tick();
    sim.driveLaps(2);
    expect(lastInput().actual[0]).toMatchObject({ endLap: 3 });
  });

  it('starts a later race session from its own lap count', () => {
    const { sim } = start();
    sim.driveLaps(5);
    sim.pit({ fuelAdd: 20 });
    sim.driveLaps(2);
    expect(lastInput().actual.at(-1)).toMatchObject({ startLap: 5 });

    sim.sessionNum = SECOND_RACE_SESSION;
    sim.laps = 0;
    sim.processor.onLifecycle({ type: 'sessionNumChange' });
    sim.tick();
    expect(sim.snapshot.teamLaps).toBe(0);
    expect(lastInput().teamLaps).toBe(0);
    expect(lastInput().actual).toHaveLength(1);
    expect(lastInput().actual[0]).toMatchObject({ startLap: 0 });
  });

  it('bumps the version only when something changed', () => {
    const { sim } = start();
    sim.driveLaps(1);
    const { version } = sim.snapshot;
    const frame = sim.frame();
    sim.processor.onFrame(frame);
    sim.processor.onFrame(frame);
    expect(sim.snapshot.version).toBe(version);
    sim.tick();
    expect(sim.snapshot.version).toBe(version + 1);
  });

  it(`keeps at most ${MAX_RACE_PLAN_STOPS} stops`, () => {
    const { sim } = start();
    for (let i = 0; i < MAX_RACE_PLAN_STOPS + 6; i += 1) {
      sim.pit({ stallSec: 2, pitRoadSec: 1 });
    }
    expect(sim.snapshot.stops).toHaveLength(MAX_RACE_PLAN_STOPS);
  });

  it('resets on disconnect', () => {
    const { sim, processor } = start();
    sim.driveLaps(2);
    processor.onLifecycle({ type: 'disconnect' });
    expect(processor.snapshot()).toMatchObject({
      status: 'no-plan',
      teamLaps: 0,
      stops: [],
    });
  });
});
