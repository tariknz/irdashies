import { describe, expect, it, vi } from 'vitest';
import type {
  PitLaneTrackData,
  PitStopModelFile,
  PitStopReport,
  ReferenceLap,
  ReferenceLapsSnapshot,
  Session,
  Telemetry,
} from '@irdashies/types';
import { GlobalFlags, PitSvFlags, TrackLocation } from '@irdashies/types';
import type { PitStopModelPersistence } from '../storage/pitStopModel';
import {
  memoryOverlay,
  OVERLAY_SAMPLES_PER_KEY,
  PitStopEstimateProcessor,
} from './PitStopEstimateProcessor';

const PLAYER = 0;
const OPPONENT = 1;
const TRACK_SPEED = 0.01;
const LANE_SPEED = 0.005;

const session = (sessionType = 'Race'): Session =>
  ({
    WeekendInfo: {
      TrackID: 10,
      SeriesID: 1,
      TrackLength: '5.00 km',
      TrackPitSpeedLimit: '60.00 kph',
      BuildVersion: 'test',
      AltAssetTag: undefined,
    },
    DriverInfo: {
      DriverCarIdx: PLAYER,
      DriverCarFuelMaxLtr: 100,
      DriverCarMaxFuelPct: 1,
      Drivers: [
        {
          CarIdx: PLAYER,
          CarID: 20,
          CarClassID: 30,
          CarPath: 'ferrari296gt3',
          CarClassEstLapTime: 100,
          CarIsPaceCar: 0,
          IsSpectator: 0,
        },
        {
          CarIdx: OPPONENT,
          CarID: 21,
          CarClassID: 30,
          CarPath: 'bmwm4gt3',
          CarClassEstLapTime: 100,
          CarIsPaceCar: 0,
          IsSpectator: 0,
        },
      ],
    },
    SessionInfo: { Sessions: [{ SessionNum: 0, SessionType: sessionType }] },
  }) as unknown as Session;

/** An even-paced 100 s lap. */
const referenceLap = (): ReferenceLap => {
  const points = 100;
  const pointPos = new Float32Array(points);
  const times = new Float32Array(points);
  for (let i = 0; i < points; i++) {
    pointPos[i] = i / points;
    times[i] = i;
  }
  return {
    pointPos,
    times,
    tangents: new Float32Array(points),
    interval: 0.01,
    pointsCount: points,
    startTime: 0,
    finishTime: 100,
    lastTrackedPct: 0.99,
    isCleanLap: true,
  };
};

const references: ReferenceLapsSnapshot = {
  bestLaps: [],
  persistedLaps: [[30, referenceLap()]],
  sessionNum: 0,
  version: 1,
};

const emptyFile = (): PitStopModelFile => ({
  version: 1,
  transit: {},
  service: {},
  overrides: {},
  order: [],
});

/** One earlier player stop here with a 15 s lane loss. */
const learnedFile = (): PitStopModelFile => {
  const file = emptyFile();
  file.transit['10:20'] = [
    {
      at: 1,
      build: 'test',
      seriesId: 1,
      trackId: 10,
      carId: 20,
      carClassId: 30,
      ruleSet: 'default',
      source: 'player',
      pitSpeedLimitKph: 60,
      entryPct: 0.9,
      exitPct: 0.05,
      windowSeconds: 50,
      stationarySeconds: 20,
      referenceSeconds: 15,
      windowStartPct: 0.88,
      windowEndPct: 0.07,
    },
  ];
  return file;
};

const classmatesFile = (at: number): PitStopModelFile => {
  const file = emptyFile();
  const [sample] = learnedFile().transit['10:20'];
  [10, 10, 10, 20, 20].forEach((loss, index) => {
    const carId = 22 + index;
    file.transit[`10:${carId}`] = [
      {
        ...sample,
        at: at + index,
        carId,
        source: 'opponent',
        windowSeconds: 40 + loss,
        stationarySeconds: 20,
        referenceSeconds: 20,
      },
    ];
  });
  return file;
};

const inSubsession = (subSessionId: number) => {
  const value = session();
  value.WeekendInfo = {
    ...value.WeekendInfo,
    SubSessionID: subSessionId,
  };
  return value;
};

const memoryStore = (file = emptyFile()) => {
  const store: PitStopModelPersistence = {
    read: () => file,
    addTransit: vi.fn((key, sample) => {
      file.transit[key] = [...(file.transit[key] ?? []), sample];
    }),
    addService: vi.fn((key, sample) => {
      file.service[key] = [...(file.service[key] ?? []), sample];
    }),
  };
  return store;
};

interface CarState {
  pct: number;
  onPitRoad: boolean;
  surface: number;
}

/** Starts at 0.5, enters the lane at 0.9, stops 20 s at 0.95, exits at 0.05. */
const pittingCar = (t: number): CarState => {
  if (t < 40)
    return {
      pct: 0.5 + t * TRACK_SPEED,
      onPitRoad: false,
      surface: TrackLocation.OnTrack,
    };
  if (t < 50)
    return {
      pct: 0.9 + (t - 40) * LANE_SPEED,
      onPitRoad: true,
      surface: TrackLocation.ApproachingPits,
    };
  if (t < 70)
    return { pct: 0.95, onPitRoad: true, surface: TrackLocation.InPitStall };
  if (t < 90)
    return {
      pct: (0.95 + (t - 70) * LANE_SPEED) % 1,
      onPitRoad: true,
      surface: TrackLocation.ApproachingPits,
    };
  return {
    pct: (0.05 + (t - 90) * TRACK_SPEED) % 1,
    onPitRoad: false,
    surface: TrackLocation.OnTrack,
  };
};

const drivingCar =
  (start: number) =>
  (t: number): CarState => ({
    pct: (start + t * TRACK_SPEED) % 1,
    onPitRoad: false,
    surface: TrackLocation.OnTrack,
  });

const frame = (
  t: number,
  player: CarState,
  opponent: CarState,
  extra: { caution?: boolean; gear?: number } = {}
): Telemetry =>
  ({
    SessionTime: { value: [t] },
    Gear: { value: [extra.gear ?? 1] },
    SessionNum: { value: [0] },
    CarIdxLap: { value: [3, 3] },
    SessionFlags: {
      value: [extra.caution ? GlobalFlags.Caution : GlobalFlags.Green],
    },
    IsOnTrack: { value: [true] },
    CarIdxLapDistPct: { value: [player.pct, opponent.pct] },
    CarIdxOnPitRoad: { value: [player.onPitRoad, opponent.onPitRoad] },
    CarIdxTrackSurface: { value: [player.surface, opponent.surface] },
    PitstopActive: { value: [player.surface === TrackLocation.InPitStall] },
    FuelLevel: {
      value: [t < 52 ? 20 : t < 68 ? 20 + 2.5 * (t - 52) : 60],
    },
    PitSvFlags: { value: [0b1111 | 0x10] },
    PitSvFuel: { value: [60] },
    PitRepairLeft: { value: [0] },
    PlayerCarTowTime: { value: [0] },
  }) as unknown as Telemetry;

const create = (
  store = memoryStore(),
  report: (report: PitStopReport) => void = vi.fn(),
  lapTimes: number[] = [],
  cleanLaps: number[][] = lapTimes.map((time) => (time > 0 ? [time] : []))
) => {
  const processor = new PitStopEstimateProcessor({
    persistence: store,
    referenceLaps: () => references,
    fuel: () => undefined,
    lapTimes: () => ({
      lapTimes,
      lapTimeHistory: [],
      cleanLapTimeHistory: cleanLaps,
      sessionNum: 0,
      version: 1,
    }),
    report,
  });
  processor.onLifecycle({ type: 'enter', replay: false });
  processor.init(session());
  return processor;
};

const drive = (
  processor: PitStopEstimateProcessor,
  player: (t: number) => CarState,
  opponent: (t: number) => CarState,
  until = 110,
  caution: boolean | ((t: number) => boolean) = false,
  from = 0
) => {
  for (let i = Math.round(from * 10); i <= until * 10; i++) {
    const t = i / 10;
    processor.onFrame(
      frame(t, player(t), opponent(t), {
        caution: typeof caution === 'function' ? caution(t) : caution,
      })
    );
  }
};

describe('PitStopEstimateProcessor', () => {
  it('stays hidden without dependencies', () => {
    const processor = new PitStopEstimateProcessor(null);
    processor.init(session());
    processor.onFrame(frame(1, drivingCar(0.5)(1), drivingCar(0.2)(1)));
    expect(processor.snapshot().state).toBe('hidden');
  });

  it('learns lane loss from an opponent stop', () => {
    const store = memoryStore();
    const processor = create(store);
    drive(processor, drivingCar(0.3), pittingCar);
    expect(store.addTransit).toHaveBeenCalledTimes(1);
    const [key, sample] = vi.mocked(store.addTransit).mock.calls[0];
    expect(key).toBe('10:21');
    expect(sample).toMatchObject({ source: 'opponent', carClassId: 30 });
    // The window runs 300 m before entry to 500 m after exit (0.84 to 0.15):
    // 66 s, 20 of them in the stall, against 31 s on the reference lap.
    expect(sample.windowSeconds).toBeCloseTo(66, 0);
    expect(sample.stationarySeconds).toBeCloseTo(20, 0);
    expect(sample.referenceSeconds).toBeCloseTo(31, 0);
  });

  it('records the player service and reports predicted against actual', () => {
    const store = memoryStore(learnedFile());
    const report = vi.fn();
    const processor = create(store, report);
    drive(processor, pittingCar, drivingCar(0.2));
    expect(store.addService).toHaveBeenCalledTimes(1);
    const [key, sample] = vi.mocked(store.addService).mock.calls[0];
    expect(store.addTransit).toHaveBeenCalledWith(
      '10:20',
      expect.objectContaining({ source: 'player' })
    );
    expect(key).toBe('default:20');
    expect(sample.fuelAddedLitres).toBeCloseTo(40, 0);
    expect(sample.fuelSeconds).toBeCloseTo(16, 0);
    expect(sample.stationarySeconds).toBeCloseTo(20, 0);

    expect(report).toHaveBeenCalledTimes(1);
    const sent = report.mock.calls[0][0] as PitStopReport;
    expect(sent.predicted).toMatchObject({
      tableRow: 'gt3',
      fuelSource: 'pitMenu',
      tyres: 4,
    });
    expect(sent.actualLossSeconds).toBeCloseTo(66 - 31, 0);
    expect(sent.predicted?.lossSeconds).toBeCloseTo(61.5, 0);
    expect(sent.actualTyres).toBe(4);
    expect(JSON.stringify(sent)).not.toMatch(/Name|UserID|CustID/i);
    expect(sent).toMatchObject({
      seriesId: 1,
      sessionType: 'Race',
      lap: 3,
      cautionDuringStop: false,
      taintReasons: [],
      firstTaintSeconds: null,
      actualAheadCarIdx: 1,
      actualBehindCarIdx: null,
    });
    expect(sent.at).toBeGreaterThan(0);
    expect(sent.actualAheadGapSeconds).toBeCloseTo(5, 0);
    expect(sent.actualBehindGapSeconds).toBeNull();
    expect(sent.predictedAheadGapSeconds).not.toBeNull();
  });

  it('moves other cars at their own pace in the predicted gaps', () => {
    // Positive: the other car ahead of the rejoin point; negative: behind.
    const signedGap = (lapTimes: number[]) => {
      const report = vi.fn();
      const processor = create(memoryStore(learnedFile()), report, lapTimes);
      drive(processor, pittingCar, drivingCar(0.2));
      const sent = report.mock.calls[0][0] as PitStopReport;
      return (
        sent.predictedAheadGapSeconds ??
        -(sent.predictedBehindGapSeconds ?? NaN)
      );
    };
    const samePace = signedGap([100, 100]);
    const fasterCar = signedGap([100, 80]);
    expect(Number.isFinite(samePace)).toBe(true);
    expect(Number.isFinite(fasterCar)).toBe(true);
    expect(Math.abs(fasterCar - samePace)).toBeGreaterThan(5);
  });

  it('flags a caution during the stop and reports no actual loss', () => {
    const report = vi.fn();
    const processor = create(memoryStore(learnedFile()), report);
    drive(processor, pittingCar, drivingCar(0.2), 110, (t) => t >= 60);
    const sent = report.mock.calls[0][0] as PitStopReport;
    expect(sent.cautionDuringStop).toBe(true);
    expect(sent.taintReasons).toEqual(['caution']);
    expect(sent.firstTaintSeconds).toBeCloseTo(20, 1);
    expect(sent.actualLossSeconds).toBeNull();
  });

  it('learns neither lane nor service from a stop where the player reversed', () => {
    const store = memoryStore(learnedFile());
    const report = vi.fn();
    const processor = create(store, report);
    const opponent = drivingCar(0.2);
    for (let i = 0; i <= 1100; i++) {
      const t = i / 10;
      const gear = t >= 49 && t < 50 ? -1 : 1;
      processor.onFrame(frame(t, pittingCar(t), opponent(t), { gear }));
    }
    const sent = report.mock.calls[0][0] as PitStopReport;
    expect(report).toHaveBeenCalledOnce();
    expect(sent.taintReasons).toEqual(['reversed']);
    expect(sent.actualServiceSeconds).toBeGreaterThan(0);
    expect(store.addTransit).not.toHaveBeenCalledWith(
      '10:20',
      expect.objectContaining({ source: 'player' })
    );
    expect(store.addService).not.toHaveBeenCalled();
  });

  it('stamps samples and reports from the supplied clock', () => {
    const file = learnedFile();
    file.transit['10:20'][0].at = 10_000;
    const store = memoryStore(file);
    const report = vi.fn();
    const processor = new PitStopEstimateProcessor({
      persistence: store,
      referenceLaps: () => references,
      fuel: () => undefined,
      report,
      now: () => 5_000,
    });
    processor.onLifecycle({ type: 'enter', replay: false });
    processor.init(session());
    drive(processor, pittingCar, drivingCar(0.2));

    expect(vi.mocked(store.addTransit).mock.calls[0][1].at).toBe(10_001);
    expect(vi.mocked(store.addService).mock.calls[0][1].at).toBe(5_000);
    expect((report.mock.calls[0][0] as PitStopReport).at).toBe(5_000);
  });

  describe('sample times across cars', () => {
    const clocks: [
      string,
      (file: PitStopModelFile) => PitStopModelPersistence,
      number,
    ][] = [
      ['seeded tape playback', (file) => memoryOverlay(memoryStore(file)), 0],
      ['a clock set back', memoryStore, 5_000],
    ];
    const withClock = (store: PitStopModelPersistence, now: number) => {
      const processor = new PitStopEstimateProcessor({
        persistence: store,
        referenceLaps: () => references,
        fuel: () => undefined,
        now: () => now,
      });
      processor.onLifecycle({ type: 'enter', replay: false });
      // Without a pit speed limit there is no lane model to average with.
      const value = session();
      value.WeekendInfo = { ...value.WeekendInfo, TrackPitSpeedLimit: '' };
      processor.init(value);
      return processor;
    };

    it.each(clocks)(
      'counts a new car in the class lane loss under %s',
      (_, storeFor, now) => {
        const lossAfter = (opponent: (t: number) => CarState) => {
          const store = storeFor(classmatesFile(10_000));
          const processor = withClock(store, now);
          drive(processor, drivingCar(0.3), opponent);
          return { store, loss: processor.snapshot().lossSeconds ?? NaN };
        };
        const stopped = lossAfter(pittingCar);
        const unchanged = lossAfter(drivingCar(0.2));

        expect(stopped.store.read().transit['10:21'][0].at).toBe(10_005);
        expect(stopped.loss - unchanged.loss).toBeCloseTo(5, 1);
      }
    );

    it.each(clocks)(
      'stamps the player service after other cars under %s',
      (_, storeFor, now) => {
        const file = learnedFile();
        file.service['default:22'] = [{ at: 10_000 } as never];
        const store = storeFor(file);
        drive(withClock(store, now), pittingCar, drivingCar(0.2));

        expect(store.read().service['default:20'][0].at).toBe(10_001);
      }
    );
  });

  it('accepts frames from the start of a new subsession', () => {
    const store = memoryStore();
    const processor = create(store);
    processor.init(inSubsession(1));
    drive(processor, drivingCar(0.3), drivingCar(0.2), 200);
    processor.init(inSubsession(2));
    drive(processor, drivingCar(0.3), pittingCar);

    expect(store.addTransit).toHaveBeenCalledOnce();
  });

  it('keeps a stop in progress when the same subsession is published again', () => {
    const store = memoryStore(learnedFile());
    const processor = create(store);
    processor.init(inSubsession(1));
    drive(processor, pittingCar, drivingCar(0.2), 60);
    processor.init(inSubsession(1));
    drive(processor, pittingCar, drivingCar(0.2), 110, false, 60.1);

    expect(store.addService).toHaveBeenCalledOnce();
  });

  it('hides the estimate when the session time goes back, not on a pause', () => {
    const processor = create(memoryStore(learnedFile()));
    const player = drivingCar(0.7);
    const opponent = drivingCar(0.2);
    drive(processor, player, opponent, 110, false, 100);
    const shown = processor.snapshot();
    expect(shown.state).toBe('ok');

    processor.onFrame(frame(110, player(110), opponent(110)));
    expect(processor.snapshot()).toBe(shown);

    processor.onFrame(frame(60, player(60), opponent(60)));
    expect(processor.snapshot().state).toBe('hidden');
    expect(processor.snapshot().offsetPct).toBeNull();
  });

  it('counts down the stop against the reference it was planned with', () => {
    const fasterLap = (): ReferenceLap => {
      const lap = referenceLap();
      return {
        ...lap,
        times: lap.times.map((time) => time * 0.8),
        finishTime: 80,
      };
    };
    const lossAt60 = (swapReference: boolean) => {
      let current = references;
      const processor = new PitStopEstimateProcessor({
        persistence: memoryStore(learnedFile()),
        referenceLaps: () => current,
        fuel: () => undefined,
      });
      processor.onLifecycle({ type: 'enter', replay: false });
      processor.init(session());
      drive(processor, pittingCar, drivingCar(0.2), 45);
      if (swapReference) {
        current = {
          ...references,
          persistedLaps: [[30, fasterLap()]],
          version: 2,
        };
      }
      drive(processor, pittingCar, drivingCar(0.2), 60, false, 45.1);
      return processor.snapshot();
    };

    const planned = lossAt60(false);
    const swapped = lossAt60(true);
    expect(swapped.inStop).toBe(true);
    expect(swapped.lossSeconds).toBe(planned.lossSeconds);
    expect(swapped.offsetPct).toBe(planned.offsetPct);
    expect(planned.aheadCarIdx ?? planned.behindCarIdx).toBe(OPPONENT);
    expect(swapped).toMatchObject({
      aheadCarIdx: planned.aheadCarIdx,
      aheadGapSeconds: planned.aheadGapSeconds,
      behindCarIdx: planned.behindCarIdx,
      behindGapSeconds: planned.behindGapSeconds,
    });
  });

  it('measures the actual gaps at the window end, back at racing speed', () => {
    // Twice the player's pace: 15 s behind at the exit line (t 90), 5 s
    // behind at the window end (t 100).
    const fast = (t: number): CarState => ({
      pct: (0.1 + t * 2 * TRACK_SPEED) % 1,
      onPitRoad: false,
      surface: TrackLocation.OnTrack,
    });
    const report = vi.fn();
    const processor = create(memoryStore(learnedFile()), report);
    drive(processor, pittingCar, fast);
    const sent = report.mock.calls[0][0] as PitStopReport;
    expect(sent.actualBehindCarIdx).toBe(1);
    expect(sent.actualBehindGapSeconds).toBeCloseTo(5, 0);
  });

  it('keeps the rejoin point through the stop, counting down the loss', () => {
    const processor = create(memoryStore(learnedFile()));
    let next = 0;
    const at = (t: number) => {
      drive(processor, pittingCar, drivingCar(0.2), t, false, next);
      next = t + 0.1;
      return processor.snapshot();
    };
    // Window start 0.84 at 34 s. At 45 s: 11 s gone, 8.5 s on the
    // reference, so 2.5 s of the planned 61.5 s are lost.
    const inLane = at(45);
    expect(inLane).toMatchObject({
      state: 'ok',
      inStop: true,
      lossSeconds: 59,
    });
    expect(inLane.offsetPct).toBeCloseTo(0.59, 2);
    // 10 s into a stall planned at 46.5 s. Fuelling started 2 s late, which
    // is 0.5 s more than the overhead allows for.
    const inBox = at(60).lossSeconds ?? NaN;
    expect(inBox).toBeGreaterThanOrEqual(46.5);
    expect(inBox).toBeLessThan(47.5);
    // Service done after 20 s: 15 s lane + 20 s stall, 27.5 s lost so far.
    expect(at(75).lossSeconds).toBeCloseTo(7.5, 1);
    // Rejoined: the full 35 s is lost.
    expect(at(95)).toMatchObject({ inStop: true, lossSeconds: 0 });
    // Past the window end: the estimate for the next stop.
    const after = at(101);
    expect(after.inStop).toBe(false);
    expect(after.lossSeconds).toBeGreaterThan(30);
  });

  it('shows the cars either side of the rejoin point', () => {
    const processor = create(memoryStore(learnedFile()));
    drive(processor, drivingCar(0.7), drivingCar(0.2), 1);
    // Rejoin point 61.5 s behind 0.71, at 0.095; the other car is at 0.21.
    expect(processor.snapshot()).toMatchObject({
      aheadCarIdx: OPPONENT,
      aheadGapSeconds: 11.5,
      behindCarIdx: null,
      behindGapSeconds: null,
      inStop: false,
    });
  });

  it('does not carry a long unexplained stop into the next prediction', () => {
    // Stop 1: 195.9 s stationary, 6 s of fuelling, no tyres, no repairs
    // reported. Stop 2 starts from 0.5 once the car is back up to speed.
    const stallEnd = 50 + 195.9;
    const backOnTrack = stallEnd + 20;
    const secondStop = backOnTrack + 45;
    const player = (t: number): CarState => {
      if (t < 50) return pittingCar(t);
      if (t < stallEnd) {
        return {
          pct: 0.95,
          onPitRoad: true,
          surface: TrackLocation.InPitStall,
        };
      }
      if (t < backOnTrack) return pittingCar(t - stallEnd + 70);
      if (t < secondStop) {
        return {
          pct: (0.05 + (t - backOnTrack) * TRACK_SPEED) % 1,
          onPitRoad: false,
          surface: TrackLocation.OnTrack,
        };
      }
      return pittingCar(t - secondStop);
    };
    const fuel = (t: number) => {
      if (t < secondStop) {
        if (t < 52) return 20;
        if (t < 58) return 20 + 2.5 * (t - 52);
        return t < backOnTrack ? 35 : 20;
      }
      const s = t - secondStop;
      return s < 52 ? 20 : s < 68 ? 20 + 2.5 * (s - 52) : 60;
    };
    const report = vi.fn();
    const processor = create(memoryStore(learnedFile()), report);
    for (let i = 0; i <= Math.round((secondStop + 110) * 10); i++) {
      const t = i / 10;
      processor.onFrame({
        ...frame(t, player(t), drivingCar(0.2)(t)),
        FuelLevel: { value: [fuel(t)] },
        PitSvFlags: { value: [t < backOnTrack ? 0x10 : 0b1111 | 0x10] },
      } as unknown as Telemetry);
    }

    expect(report).toHaveBeenCalledTimes(2);
    const second = report.mock.calls[1][0] as PitStopReport;
    // The same 61.5 s as with no earlier stop: lane 15 s, 2.5 s overhead,
    // 60 L at 2.5 L/s and four tyres (24 + 20).
    expect(second.predicted?.lossSeconds).toBeCloseTo(61.5, 0);
    expect(second.actualLossSeconds).toBeCloseTo(66 - 31, 0);
  });

  it('places the rejoin point lane loss plus service behind the player', () => {
    const processor = create(memoryStore(learnedFile()));
    drive(processor, drivingCar(0.7), drivingCar(0.2), 1);
    // Lane 15 s, plus 2.5 s overhead, 60 L at 2.5 L/s and four tyres in
    // sequence (24 + 20).
    expect(processor.snapshot()).toMatchObject({
      state: 'ok',
      lossSeconds: 61.5,
      lapsLost: 0,
    });
    expect(processor.snapshot().offsetPct).toBeCloseTo(0.615, 3);
    expect(processor.snapshot().offsetFarPct).toBeGreaterThan(0.615);
    expect(processor.snapshot().offsetNearPct).toBeLessThan(0.615);
  });

  it('models the lane loss and says so before any stop is seen', () => {
    const processor = create();
    processor.init(session());
    const withCalibration = new PitStopEstimateProcessor({
      persistence: memoryStore(),
      referenceLaps: () => references,
      fuel: () => undefined,
      pitLane: () => Promise.resolve({ pitEntryPct: 0.9, pitExitPct: 0.05 }),
    });
    withCalibration.onLifecycle({ type: 'enter', replay: false });
    withCalibration.init(session());
    return Promise.resolve().then(() => {
      drive(withCalibration, drivingCar(0.7), drivingCar(0.2), 1);
      expect(withCalibration.snapshot().state).toBe('calibrating');
      expect(withCalibration.snapshot().offsetPct).not.toBeNull();
      drive(processor, drivingCar(0.7), drivingCar(0.2), 1);
      expect(processor.snapshot()).toMatchObject({
        state: 'calibrating',
        offsetPct: null,
      });
    });
  });

  describe('pit lane calibration lookup', () => {
    const lane: PitLaneTrackData = { pitEntryPct: 0.9, pitExitPct: 0.05 };
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
    const withLookup = (
      pitLane: (trackId: string) => Promise<PitLaneTrackData | null>
    ) => {
      const processor = new PitStopEstimateProcessor({
        persistence: memoryStore(),
        referenceLaps: () => references,
        fuel: () => undefined,
        pitLane,
      });
      processor.onLifecycle({ type: 'enter', replay: false });
      return processor;
    };
    const lossAt = (processor: PitStopEstimateProcessor, t: number) => {
      drive(processor, drivingCar(0.7), drivingCar(0.2), t, false, t);
      return processor.snapshot().lossSeconds;
    };

    it('reads again in a new connection after a failed read', async () => {
      const pitLane = vi
        .fn<(trackId: string) => Promise<PitLaneTrackData | null>>()
        .mockResolvedValueOnce(null)
        .mockResolvedValue(lane);
      const processor = withLookup(pitLane);
      processor.init(session());
      await settle();
      processor.init(session());
      expect(pitLane).toHaveBeenCalledOnce();
      expect(lossAt(processor, 1)).toBeNull();

      processor.onLifecycle({ type: 'disconnect' });
      processor.onLifecycle({ type: 'enter', replay: false });
      processor.init(session());
      await settle();

      expect(pitLane).toHaveBeenCalledTimes(2);
      expect(lossAt(processor, 2)).not.toBeNull();
    });

    it('reads again for a new subsession at the same track', async () => {
      const pitLane = vi
        .fn<(trackId: string) => Promise<PitLaneTrackData | null>>()
        .mockResolvedValueOnce(null)
        .mockResolvedValue(lane);
      const processor = withLookup(pitLane);
      processor.init(inSubsession(1));
      await settle();
      processor.init(inSubsession(1));
      processor.init(inSubsession(2));
      await settle();

      expect(pitLane).toHaveBeenCalledTimes(2);
      expect(lossAt(processor, 1)).not.toBeNull();
    });

    it('ignores a read that finishes after its connection ended', async () => {
      let finishStale: (data: PitLaneTrackData | null) => void = () =>
        undefined;
      const pitLane = vi
        .fn<(trackId: string) => Promise<PitLaneTrackData | null>>()
        .mockReturnValueOnce(
          new Promise((resolve) => {
            finishStale = resolve;
          })
        )
        .mockResolvedValue(lane);
      const processor = withLookup(pitLane);
      processor.init(session());
      processor.onLifecycle({ type: 'disconnect' });
      processor.onLifecycle({ type: 'enter', replay: false });
      processor.init(session());
      await settle();
      const current = lossAt(processor, 1);

      finishStale({ pitEntryPct: 0.9, pitExitPct: 0 });
      await settle();

      expect(current).not.toBeNull();
      expect(lossAt(processor, 2)).toBe(current);
    });
  });

  it('neither learns, reports nor shows anything from a loaded replay file', () => {
    const store = memoryStore(learnedFile());
    const report = vi.fn();
    const processor = create(store, report);
    const replayFile = session();
    replayFile.WeekendInfo = { ...replayFile.WeekendInfo, SimMode: 'replay' };
    processor.init(replayFile);

    drive(processor, pittingCar, pittingCar);

    expect(store.addTransit).not.toHaveBeenCalled();
    expect(store.addService).not.toHaveBeenCalled();
    expect(report).not.toHaveBeenCalled();
    expect(processor.snapshot().state).toBe('hidden');
  });

  it('does not learn or report a stop twice when a replay is rewound', () => {
    const store = memoryStore(learnedFile());
    const report = vi.fn();
    const processor = create(store, report);
    drive(processor, pittingCar, drivingCar(0.2));
    const transitWrites = vi.mocked(store.addTransit).mock.calls.length;
    expect(report).toHaveBeenCalledOnce();

    drive(processor, pittingCar, drivingCar(0.2));

    expect(store.addTransit).toHaveBeenCalledTimes(transitWrites);
    expect(store.addService).toHaveBeenCalledOnce();
    expect(report).toHaveBeenCalledOnce();
  });

  it('paces traffic on clean laps, not a pit lap in the lap times', () => {
    const gapFor = (lapTimes: number[], cleanLaps?: number[][]) => {
      const report = vi.fn();
      const processor = create(
        memoryStore(learnedFile()),
        report,
        lapTimes,
        cleanLaps
      );
      drive(processor, pittingCar, drivingCar(0.2));
      const sent = report.mock.calls[0][0] as PitStopReport;
      expect(sent.predictedAheadCarIdx).toBeNull();
      expect(sent.predictedBehindCarIdx).toBe(OPPONENT);
      expect(sent.predictedBehindGapSeconds).not.toBeNull();
      return sent.predictedBehindGapSeconds ?? NaN;
    };
    const cleanPace = gapFor([100, 80]);
    const withPitLap = gapFor([130, 80], [[100], [80]]);
    expect(withPitLap).toBeCloseTo(cleanPace, 2);
  });

  it('keeps the predicted gaps steady as the player enters the pit lane', () => {
    const processor = create(memoryStore(learnedFile()), vi.fn(), [100, 80]);
    drive(processor, pittingCar, drivingCar(0.2), 39.9);
    const before = processor.snapshot();
    drive(processor, pittingCar, drivingCar(0.2), 40, false, 40);
    const atEntry = processor.snapshot();

    expect(atEntry.inStop).toBe(true);
    for (const snapshot of [before, atEntry]) {
      expect(snapshot.aheadCarIdx).toBeNull();
      expect(snapshot.behindCarIdx).toBe(OPPONENT);
      expect(snapshot.behindGapSeconds).not.toBeNull();
    }
    const gap = (snapshot: typeof before) => snapshot.behindGapSeconds ?? NaN;
    expect(Math.abs(gap(atEntry) - gap(before))).toBeLessThan(0.5);
  });

  it('puts the actual traffic on one side only, as the forecast does', () => {
    const report = vi.fn();
    const processor = create(memoryStore(learnedFile()), report);
    drive(processor, pittingCar, drivingCar(0.2));
    const sent = report.mock.calls[0][0] as PitStopReport;
    expect(sent).toMatchObject({
      actualAheadCarIdx: OPPONENT,
      actualBehindCarIdx: null,
      actualBehindGapSeconds: null,
    });
    expect(sent.actualAheadGapSeconds).toBeCloseTo(5, 0);
  });

  it('flags the estimate as unreliable under caution', () => {
    const file = emptyFile();
    const processor = create(memoryStore(file));
    drive(processor, drivingCar(0.3), pittingCar);
    drive(processor, drivingCar(0.7), drivingCar(0.2), 112, true, 111);
    expect(processor.snapshot().state).toBe('unreliable');
  });

  it('is hidden outside races and learns only the service time there', () => {
    const store = memoryStore();
    const report = vi.fn();
    const processor = create(store, report);
    processor.init(session('Practice'));
    drive(processor, pittingCar, pittingCar);
    expect(processor.snapshot().state).toBe('hidden');
    expect(store.addTransit).not.toHaveBeenCalled();
    expect(store.addService).toHaveBeenCalledTimes(1);
    expect(report.mock.calls[0][0]).toMatchObject({
      laneRejected: 'notRace',
      serviceRejected: null,
    });
  });

  describe('which stops are learned from', () => {
    /** pittingCar with a different time in the stall, back at 0.5 at the end. */
    const stopLasting =
      (stall: number) =>
      (t: number): CarState => {
        if (t < 50) return pittingCar(t);
        if (t < 50 + stall) return pittingCar(60);
        return pittingCar(t - stall + 20);
      };
    const stopLength = (stall: number) => 50 + stall + 20 + 45;

    /** Runs stops one after another, each with its own telemetry. */
    const runStops = (
      processor: PitStopEstimateProcessor,
      stops: { stall: number; extra?: (t: number) => object }[]
    ) => {
      let start = 0;
      for (const { stall, extra } of stops) {
        const car = stopLasting(stall);
        const length = stopLength(stall);
        for (let i = 0; i < length * 10; i++) {
          const t = i / 10;
          const now = start + t;
          processor.onFrame({
            ...frame(now, car(t), drivingCar(0.2)(now)),
            FuelLevel: {
              value: [t < 52 ? 20 : Math.min(60, 20 + 2.5 * (t - 52))],
            },
            ...extra?.(t),
          } as unknown as Telemetry);
        }
        start += length;
      }
    };
    const optionalRepair = (from: number, to: number) => (t: number) => ({
      PitOptRepairLeft: { value: [t >= from && t < to ? to - t : 0] },
    });
    const secondPrediction = (
      stops: { stall: number; extra?: (t: number) => object }[],
      file = learnedFile()
    ) => {
      const report = vi.fn();
      const store = memoryStore(file);
      runStops(create(store, report), stops);
      expect(report).toHaveBeenCalledTimes(stops.length);
      return {
        store,
        reports: report.mock.calls.map((call) => call[0] as PitStopReport),
      };
    };

    it('predicts a routine stop as before after a long optional repair', () => {
      const { store, reports } = secondPrediction([
        { stall: 195, extra: optionalRepair(50, 242) },
        { stall: 20 },
      ]);
      expect(reports[0].laneRejected).toBe('longStop');
      expect(reports[0].actualOptionalRepairSeconds).toBeCloseTo(192, 0);
      expect(store.addTransit).toHaveBeenCalledTimes(1);
      expect(reports[1].predicted?.lossSeconds).toBeCloseTo(61.5, 0);
    });

    it('ignores a contaminated sample saved by an earlier version', () => {
      const clean = secondPrediction([{ stall: 20 }]).reports[0];
      const file = learnedFile();
      file.service['default:20'] = [
        {
          at: 2,
          build: 'test',
          seriesId: 1,
          trackId: 10,
          carId: 20,
          carClassId: 30,
          ruleSet: 'default',
          serviceSeconds: 195,
          stationarySeconds: 196,
          fuelAddedLitres: 15,
          fuelSeconds: 6,
          tankLitres: 100,
          tankPct: 1,
          tyresChanged: 0,
          repairSeconds: 0,
          fastRepair: false,
          tearOff: false,
        } as never,
      ];
      const reloaded = secondPrediction([{ stall: 20 }], file).reports[0];
      expect(reloaded.predicted?.lossSeconds).toBeCloseTo(
        clean.predicted?.lossSeconds ?? NaN,
        0
      );
    });

    it('remembers an optional repair the driver cancelled', () => {
      const { reports } = secondPrediction([
        {
          stall: 20,
          extra: (t) => ({
            PitOptRepairLeft: { value: [t >= 50 && t < 55 ? 90 : 0] },
          }),
        },
        { stall: 20 },
      ]);
      expect(reports[0].actualOptionalRepairSeconds).toBe(90);
      expect(reports[0].laneRejected).toBeNull();
      expect(reports[1].predicted?.overheadSource).toBe('generic');
    });

    it('teaches the overhead from a clean stop', () => {
      const { reports } = secondPrediction([
        { stall: 20, extra: () => ({ PitSvFlags: { value: [0x10] } }) },
        { stall: 20 },
      ]);
      expect(reports[0]).toMatchObject({
        laneRejected: null,
        serviceRejected: null,
      });
      expect(reports[1].predicted?.overheadSource).not.toBe('generic');
    });

    it('learns from a full service longer than a minute', () => {
      const { store, reports } = secondPrediction([{ stall: 65 }]);
      expect(reports[0].laneRejected).toBeNull();
      expect(store.addTransit).toHaveBeenCalledTimes(1);
    });

    it('does not learn the lane loss from a short required repair', () => {
      const { store, reports } = secondPrediction([
        {
          stall: 35,
          extra: (t) => ({
            PitRepairLeft: { value: [t >= 50 && t < 83 ? 83 - t : 0] },
          }),
        },
      ]);
      expect(reports[0].laneRejected).toBe('repair');
      expect(store.addTransit).not.toHaveBeenCalled();
    });

    it('does not learn service times when service ran twice', () => {
      const { store, reports } = secondPrediction([
        {
          stall: 49,
          extra: (t) => ({
            PitstopActive: {
              value: [(t >= 50 && t < 70) || (t >= 75 && t < 98)],
            },
          }),
        },
      ]);
      expect(reports[0].serviceRejected).toBe('repeatedService');
      expect(store.addService).not.toHaveBeenCalled();
    });

    it('does not learn the lane loss from a drive-through', () => {
      const { store, reports } = secondPrediction([
        { stall: 0, extra: () => ({ PitstopActive: { value: [false] } }) },
      ]);
      expect(store.addTransit).not.toHaveBeenCalled();
      expect(store.addService).not.toHaveBeenCalled();
      expect(reports[0]).toMatchObject({
        laneRejected: 'driveThrough',
        serviceRejected: 'noService',
      });
    });
  });

  it('keeps a stop clean when the position dips below 0 at start/finish', () => {
    const report = vi.fn();
    const processor = create(memoryStore(learnedFile()), report);
    for (let i = 0; i <= 1100; i++) {
      const t = i / 10;
      const player = pittingCar(t);
      if (i === 800) player.pct = -0.0000094;
      processor.onFrame(frame(t, player, drivingCar(0.2)(t)));
    }
    expect(report.mock.calls[0][0]).toMatchObject({
      taintReasons: [],
      laneRejected: null,
    });
  });

  it('follows the pit menu when it changes in the lane', () => {
    const lossAt45 = (changeAt: number) => {
      const processor = create(memoryStore(learnedFile()));
      for (let i = 0; i <= 450; i++) {
        const t = i / 10;
        processor.onFrame({
          ...frame(t, pittingCar(t), drivingCar(0.2)(t)),
          PitSvFlags: { value: [t < changeAt ? 0 : 0x10] },
        } as unknown as Telemetry);
      }
      return processor.snapshot().lossSeconds ?? NaN;
    };
    expect(lossAt45(43)).toBe(lossAt45(0));
    expect(lossAt45(43)).toBeGreaterThan(lossAt45(99) + 15);
  });

  it('counts an active stop down by the fuel and repair left', () => {
    const lossAt60 = (extra: object) => {
      const processor = create(memoryStore(learnedFile()));
      for (let i = 0; i <= 600; i++) {
        const t = i / 10;
        processor.onFrame({
          ...frame(t, pittingCar(t), drivingCar(0.2)(t)),
          PitSvFlags: { value: [0x10] },
          ...(t >= 50 ? extra : {}),
        } as unknown as Telemetry);
      }
      return processor.snapshot();
    };
    const fuelOnly = lossAt60({});
    // 60 L asked for, 20 L in: 16 s left, on top of 15 s lane and 10 s stood,
    // of which 17.5 s has gone.
    expect(fuelOnly.lossSeconds).toBeGreaterThan(22);
    expect(fuelOnly.lossSeconds).toBeLessThan(28);
    const repair = lossAt60({ PitRepairLeft: { value: [60] } });
    expect(repair.lossSeconds).toBeGreaterThan(60);
    const fast = lossAt60({
      PitRepairLeft: { value: [60] },
      PitSvFlags: { value: [0x10 | PitSvFlags.FastRepair] },
    });
    expect(fast.lossSeconds).toBe(fuelOnly.lossSeconds);
    const optional = lossAt60({ PitOptRepairLeft: { value: [60] } });
    expect(optional.offsetNearPct).toBeCloseTo(
      fuelOnly.offsetNearPct ?? NaN,
      2
    );
    expect(optional.offsetFarPct ?? 0).toBeGreaterThan(
      fuelOnly.offsetFarPct ?? NaN
    );
  });

  it('places a car that is in the pits where it will rejoin', () => {
    // Both cars stop together, so neither gains on the other.
    const processor = create(memoryStore(learnedFile()));
    const other = (t: number): CarState => pittingCar(t + 3);
    drive(processor, pittingCar, other, 60);
    const snapshot = processor.snapshot();
    expect([snapshot.aheadCarIdx, snapshot.behindCarIdx]).toContain(OPPONENT);
  });

  it('places a car by its real stop once it has left its stall', () => {
    const store = memoryStore(learnedFile());
    const processor = create(store);
    // An earlier 20 s stop sets what to expect; the next lasts 5 s.
    const second = (t: number): CarState => {
      if (t < 115) return pittingCar(t);
      const s = t - 115;
      if (s < 40) return drivingCar(0.5)(s);
      return s < 55 ? pittingCar(s) : pittingCar(s + 15);
    };
    // Level with the other car when it reaches its stall.
    const signed = () => {
      const { aheadGapSeconds, behindGapSeconds } = processor.snapshot();
      return aheadGapSeconds ?? -(behindGapSeconds ?? NaN);
    };
    drive(processor, drivingCar(0.7), second, 115 + 60);
    const inLane = signed();
    drive(processor, drivingCar(0.7), second, 115 + 78, false, 115 + 60.1);
    expect(Math.abs(signed() - inLane)).toBeLessThan(1.5);
  });

  it('keeps counting tyres added while fuelling', () => {
    const processor = create(memoryStore(learnedFile()));
    const longStop = (t: number): CarState => pittingCar(Math.min(t, 60));
    const total = (from: number, until: number) => {
      for (let i = Math.round(from * 10); i <= until * 10; i++) {
        const t = i / 10;
        const fuelDone = t >= 74;
        processor.onFrame({
          ...frame(t, longStop(t), drivingCar(0.2)(t)),
          PitSvFlags: {
            value: [(t >= 60 ? 0b1111 : 0) | (fuelDone ? 0 : 0x10)],
          },
          FuelLevel: {
            value: [t < 52 ? 20 : Math.min(75, 20 + 2.5 * (t - 52))],
          },
        } as unknown as Telemetry);
      }
      return processor.snapshot().lossSeconds ?? NaN;
    };
    const fuelling = total(0, 73.9);
    const changing = total(74, 80);
    // 6.1 s later the loss left has gone down by 6.1 s, not by the tyres.
    expect(fuelling - changing).toBeGreaterThan(4);
    expect(fuelling - changing).toBeLessThan(9);
  });

  it('leaves out a car that has been parked in the pits', () => {
    const processor = create(memoryStore(learnedFile()));
    const parked = (t: number): CarState =>
      t < 70 ? pittingCar(t) : pittingCar(60);
    drive(processor, drivingCar(0.7), parked, 200);
    expect(processor.snapshot()).toMatchObject({
      aheadCarIdx: null,
      behindCarIdx: null,
    });
  });

  it('says when the cars either side depend on the length of the stop', () => {
    const uncertain = (opponentStart: number) => {
      const processor = create(memoryStore(learnedFile()));
      drive(processor, drivingCar(0.7), drivingCar(opponentStart), 1);
      return processor.snapshot().trafficUncertain;
    };
    // The player rejoins level with 0.095.
    expect(uncertain(0.085)).toBe(true);
    expect(uncertain(0.3)).toBe(false);
  });

  it('scores the neighbours at pit exit as well as at the window end', () => {
    // At pit exit (t 90) the other car is 5 s behind; twice as fast, it is
    // 5 s ahead at the window end (t 100).
    const overtaking = (t: number): CarState => ({
      pct: (0.2 + t * 2 * TRACK_SPEED) % 1,
      onPitRoad: false,
      surface: TrackLocation.OnTrack,
    });
    const report = vi.fn();
    const processor = create(memoryStore(learnedFile()), report);
    drive(processor, pittingCar, overtaking);
    const sent = report.mock.calls[0][0] as PitStopReport;
    expect(sent).toMatchObject({
      exitAheadCarIdx: null,
      exitBehindCarIdx: OPPONENT,
      actualAheadCarIdx: OPPONENT,
      actualBehindCarIdx: null,
      referenceSource: 'class',
    });
    expect(sent.actualLaneSeconds).toBeCloseTo(15, 0);
  });

  describe('a stop that is interrupted', () => {
    const interruptions: [string, (p: PitStopEstimateProcessor) => void][] = [
      [
        'a disconnect',
        (p) => {
          p.onLifecycle({ type: 'disconnect' } as never);
          p.onLifecycle({ type: 'enter', replay: false });
        },
      ],
      ['a new subsession', (p) => p.init(inSubsession(2))],
      [
        'a seek back',
        (p) => p.onFrame(frame(20, pittingCar(20), drivingCar(0.2)(20))),
      ],
    ];
    it.each(interruptions)('is not learned from after %s', (_, interrupt) => {
      const store = memoryStore(learnedFile());
      const report = vi.fn();
      const processor = create(store, report);
      drive(processor, pittingCar, drivingCar(0.2), 60);
      expect(processor.snapshot().inStop).toBe(true);
      interrupt(processor);
      drive(processor, pittingCar, drivingCar(0.2), 110, false, 60.1);
      expect(processor.snapshot().inStop).toBe(false);
      expect(store.addTransit).not.toHaveBeenCalled();
      expect(report).not.toHaveBeenCalled();
    });
  });

  it('neither shows nor learns while an iRacing replay is watched', () => {
    const store = memoryStore();
    const processor = create(store);
    processor.onLifecycle({ type: 'enter', replay: true });
    drive(processor, drivingCar(0.3), pittingCar);
    expect(processor.snapshot().state).toBe('hidden');
    expect(store.addTransit).not.toHaveBeenCalled();
  });
});

describe('memoryOverlay', () => {
  it('learns in memory without touching saved data', () => {
    const base = memoryStore();
    const overlay = memoryOverlay(base);
    overlay.addTransit('10:20', {} as never);
    expect(overlay.read().transit['10:20']).toHaveLength(1);
    expect(base.read().transit['10:20']).toBeUndefined();
    expect(base.addTransit).not.toHaveBeenCalled();
  });

  it('keeps the saved model caps per key and per source', () => {
    const overlay = memoryOverlay(memoryStore(learnedFile()));
    const [saved] = learnedFile().transit['10:20'];
    const extra = OVERLAY_SAMPLES_PER_KEY + 3;
    for (let at = 2; at < 2 + extra; at++) {
      overlay.addTransit('10:20', { ...saved, at, source: 'opponent' });
      overlay.addService('default:20', { at } as never);
    }

    const transit = overlay.read().transit['10:20'];
    const opponents = transit.filter((entry) => entry.source === 'opponent');
    expect(transit.filter((entry) => entry.source === 'player')).toHaveLength(
      1
    );
    expect(opponents).toHaveLength(OVERLAY_SAMPLES_PER_KEY);
    expect(opponents[0].at).toBe(2 + extra - OVERLAY_SAMPLES_PER_KEY);
    const service = overlay.read().service['default:20'];
    expect(service).toHaveLength(OVERLAY_SAMPLES_PER_KEY);
    expect(service[service.length - 1].at).toBe(1 + extra);
  });
});
