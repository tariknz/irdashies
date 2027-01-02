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
import { officialRace, raceKind } from './pitStop/observer';
import { PitSvFlags } from '../../types/irSdk/enums';
import { GlobalFlags, TrackLocation, SessionState } from '@irdashies/types';
import type { PitStopModelPersistence } from '../storage/pitStopModel';
import {
  memoryOverlay,
  type PitStopEstimateDependencies,
  PitStopEstimateProcessor,
} from './PitStopEstimateProcessor';
import {
  emptyPitStopModel as emptyFile,
  MAX_SAMPLES_PER_KEY,
} from '../../shared/pitTransitHistory';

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
  // Both medians must be within the agreement band of the model (~35 s).
  [37, 37, 37, 33, 33].forEach((loss, index) => {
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
  cleanLaps: number[][] = lapTimes.map((time) => (time > 0 ? [time] : [])),
  history = cleanLaps
) => {
  const processor = new PitStopEstimateProcessor({
    persistence: store,
    referenceLaps: () => references,
    fuel: () => undefined,
    lapTimes: () => ({
      lapTimes,
      lapTimeHistory: history,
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
  it.each(['session', 'weekend'])(
    'clears the previous stop before the first frame of a new %s',
    (boundary) => {
      const processor = create(memoryStore(learnedFile()));
      drive(processor, pittingCar, drivingCar(0.2), 55);
      expect(processor.snapshot().inStop).toBe(true);
      if (boundary === 'session')
        processor.onLifecycle({ type: 'sessionNumChange' });
      else processor.init(inSubsession(99));
      expect(processor.snapshot()).toMatchObject({
        state: 'hidden',
        inStop: false,
        lossSeconds: null,
        sessionNum: null,
      });
      processor.onFrame(frame(0, drivingCar(0.1)(0), drivingCar(0.2)(0)));
      expect(processor.snapshot().state).not.toBe('hidden');
    }
  );

  it('pins downloaded estimates until the next weekend and excludes replay sessions', () => {
    let seconds = 19;
    const pitTimingCatalogue = vi.fn(() => ({
      '10:30:600': { seconds, spread: 2, contributors: 5 },
    }));
    const processor = new PitStopEstimateProcessor({
      persistence: memoryStore(),
      referenceLaps: () => references,
      fuel: () => undefined,
      pitTimingCatalogue,
    });
    const predict = (id: number) => {
      const info = session();
      info.WeekendInfo.SubSessionID = id;
      processor.init(info);
      const f = frame(0, drivingCar(0.05)(0), drivingCar(0.87)(0));
      f.PitSvFlags.value[0] = 0;
      processor.onFrame(f);
      return processor.snapshot().lossSeconds;
    };
    processor.onLifecycle({ type: 'enter', replay: false });
    expect(predict(1)).toBe(19);
    seconds = 25;
    expect(predict(1)).toBe(19);
    expect(predict(2)).toBe(25);
    processor.onLifecycle({ type: 'disconnect' });
    processor.onLifecycle({ type: 'enter', replay: true });
    expect(predict(2)).not.toBe(25);
    expect(pitTimingCatalogue).toHaveBeenCalledTimes(2);
  });

  it('drops withdrawn estimates during a weekend but keeps an active stop intact', () => {
    const withdrawal = new AbortController();
    const createProcessor = (signal = withdrawal.signal) => {
      const processor = new PitStopEstimateProcessor({
        persistence: memoryStore(),
        referenceLaps: () => references,
        fuel: () => undefined,
        pitTimingCatalogue: () => ({
          '10:30:600': { seconds: 19, spread: 2, contributors: 5 },
        }),
        catalogueWithdrawal: () => signal,
      });
      processor.onLifecycle({ type: 'enter', replay: false });
      processor.init(session());
      return processor;
    };
    const driving = createProcessor();
    const pitting = createProcessor();
    const control = createProcessor(new AbortController().signal);
    const update = (
      processor: PitStopEstimateProcessor,
      t: number,
      car: CarState
    ) => {
      const f = frame(t, car, drivingCar(0.2)(t));
      f.PitSvFlags.value[0] = 0;
      processor.onFrame(f);
      return processor.snapshot();
    };
    expect(update(driving, 0, drivingCar(0.05)(0)).lossSeconds).toBe(19);
    for (let i = 0; i <= 450; i++) {
      update(pitting, i / 10, pittingCar(i / 10));
      update(control, i / 10, pittingCar(i / 10));
    }
    expect(pitting.snapshot().inStop).toBe(true);
    withdrawal.abort();
    expect(update(driving, 1, drivingCar(0.05)(1)).lossSeconds).not.toBe(19);
    const after = update(pitting, 45.1, pittingCar(45.1));
    expect(after.inStop).toBe(true);
    expect(after).toEqual(update(control, 45.1, pittingCar(45.1)));
  });

  it('rebuilds the entry forecast from local data when the catalogue is withdrawn on pit entry', () => {
    const withdrawal = new AbortController();
    const report = vi.fn();
    const processor = new PitStopEstimateProcessor({
      persistence: memoryStore(learnedFile()),
      referenceLaps: () => references,
      fuel: () => undefined,
      pitTimingCatalogue: () => ({
        'fuel10:default:20': { seconds: 10, spread: 1, contributors: 5 },
      }),
      catalogueWithdrawal: () => withdrawal.signal,
      report,
    });
    processor.onLifecycle({ type: 'enter', replay: false });
    processor.init(session());
    const rival = drivingCar(0.2);
    const localReport = vi.fn();
    const control = create(memoryStore(learnedFile()), localReport);
    drive(processor, pittingCar, rival, 39.9);
    drive(control, pittingCar, rival, 39.9);
    expect(processor.snapshot().lossSeconds).not.toBe(
      control.snapshot().lossSeconds
    );
    withdrawal.abort();
    for (const t of [40, 40.1]) {
      processor.onFrame(frame(t, pittingCar(t), rival(t)));
      control.onFrame(frame(t, pittingCar(t), rival(t)));
      expect(processor.snapshot()).toMatchObject({
        inStop: true,
        lossSeconds: control.snapshot().lossSeconds,
        fuelTraffic: expect.any(Object),
      });
    }
    drive(processor, pittingCar, rival, 110, false, 40.2);
    drive(control, pittingCar, rival, 110, false, 40.2);
    expect(report.mock.calls[0][0].predicted).toMatchObject({
      laneSeconds: 15,
      fuelRateSource: localReport.mock.calls[0][0].predicted.fuelRateSource,
      serviceSeconds: localReport.mock.calls[0][0].predicted.serviceSeconds,
    });
  });

  it('accepts a late cold-start baseline and pins it through the weekend', () => {
    const seed = (seconds: number) => ({
      'layout:10:600': {
        seconds,
        spread: 3,
        contributors: 0,
        source: 'baseline' as const,
      },
    });
    const pitTimingCatalogue = vi.fn().mockReturnValue(undefined);
    const processor = new PitStopEstimateProcessor({
      persistence: memoryStore(),
      referenceLaps: () => undefined,
      fuel: () => undefined,
      pitTimingCatalogue,
    });
    const predict = (time: number) => {
      const f = frame(time, drivingCar(0.05)(time), drivingCar(0.87)(time));
      f.PitSvFlags.value[0] = 0;
      processor.onFrame(f);
      return processor.snapshot().lossSeconds;
    };
    processor.onLifecycle({ type: 'enter', replay: false });
    processor.init(session());
    expect(predict(0)).not.toBe(19);
    pitTimingCatalogue.mockReturnValue(seed(19));
    expect(predict(1)).toBe(19);
    pitTimingCatalogue.mockReturnValue(seed(25));
    expect(predict(2)).toBe(19);
    processor.onLifecycle({ type: 'disconnect' });
    processor.onLifecycle({ type: 'enter', replay: false });
    processor.init(session());
    expect(predict(3)).toBe(25);
  });

  it('uses a matching class seed only while the class-zero session is AI', () => {
    const info = session();
    info.WeekendInfo.AltAssetTag = 'IMSA';
    info.DriverInfo.Drivers[PLAYER].CarID = 173;
    for (const driver of info.DriverInfo.Drivers) driver.CarClassID = 0;
    const processor = new PitStopEstimateProcessor({
      persistence: memoryStore(),
      referenceLaps: () => undefined,
      fuel: () => undefined,
      pitTimingCatalogue: () => ({
        '10:4011:604': {
          seconds: 19,
          spread: 3,
          contributors: 0,
          source: 'baseline',
        },
        'layout:10:600': {
          seconds: 25,
          spread: 4,
          contributors: 0,
          source: 'baseline',
        },
      }),
    });
    const predict = (time: number) => {
      processor.init(info);
      const f = frame(time, drivingCar(0.05)(time), drivingCar(0.87)(time));
      f.PitSvFlags.value[0] = 0;
      processor.onFrame(f);
      return processor.snapshot().lossSeconds;
    };
    processor.onLifecycle({ type: 'enter', replay: false });
    info.DriverInfo.Drivers[OPPONENT].CarIsAI = 1;
    expect(predict(0)).toBe(19);
    expect(info.DriverInfo.Drivers[PLAYER].CarClassID).toBe(0);
    info.DriverInfo.Drivers[OPPONENT].CarIsAI = 0;
    expect(predict(1)).toBe(25);
  });

  it('stays hidden without dependencies', () => {
    const processor = new PitStopEstimateProcessor(null);
    processor.init(session());
    processor.onFrame(frame(1, drivingCar(0.5)(1), drivingCar(0.2)(1)));
    expect(processor.snapshot().state).toBe('hidden');
  });

  it('replaces the learned approach once and anchors the merge at the observed exit', () => {
    const prior = learnedFile();
    Object.assign(prior.transit['10:20'][0], {
      approachSeconds: 2,
      mergeSeconds: 1.5,
    });
    const store = memoryStore(prior);
    const report = vi.fn();
    const processor = create(store, report);
    const legacy = create(memoryStore(learnedFile()));
    const car = (t: number) => {
      const s = pittingCar(t);
      if ((t >= 39 && t < 40) || (t >= 90 && t < 91))
        s.surface = TrackLocation.ApproachingPits;
      // Another second is lost accelerating after the surface returns to OnTrack.
      if (t >= 91) s.pct -= Math.min(1, (t - 91) / 2) * TRACK_SPEED;
      return s;
    };
    for (const p of [processor, legacy]) drive(p, car, drivingCar(0.2), 45);
    // This approach took exactly the green-lap time, saving the two predicted seconds.
    expect(processor.snapshot().lossSeconds).toBeCloseTo(
      Number(legacy.snapshot().lossSeconds) - 2,
      1
    );
    drive(processor, car, drivingCar(0.2), 90, false, 45.1);
    expect(processor.snapshot().lossSeconds).toBeCloseTo(1.5, 1);
    drive(processor, car, drivingCar(0.2), 110, false, 90.1);
    expect(store.read().transit['10:20'].at(-1)).toMatchObject({
      approachSeconds: expect.closeTo(0, 4),
      mergeSeconds: expect.closeTo(1, 4),
    });
    expect(report.mock.calls[0][0].validation.toRoadExitSeconds).toBeCloseTo(
      0,
      4
    );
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

  it('keeps a required repair seen only on approach to the stall out of lane and overhead learning', () => {
    const store = memoryStore();
    const report = vi.fn();
    const processor = create(store, report);
    for (let i = 0; i <= 1100; i++) {
      const t = i / 10;
      const f = frame(t, pittingCar(t), drivingCar(0.2)(t));
      if (t === 45) f.PitRepairLeft.value[0] = 5;
      processor.onFrame(f);
    }
    expect(store.addTransit).not.toHaveBeenCalled();
    expect(store.addService).toHaveBeenCalledWith(
      'default:20',
      expect.objectContaining({ repairSeconds: 5 })
    );
    expect(report.mock.calls[0][0].validation).toMatchObject({
      laneRejected: 'repair',
      overheadExcluded: 'repair',
    });
  });

  it.each([false, true])(
    'excludes cancelled optional repair from lane learning and detects fast repair use (%s)',
    (used) => {
      const store = memoryStore();
      const report = vi.fn();
      const processor = create(store, report);
      for (let i = 0; i <= 1100; i++) {
        const t = i / 10;
        const f = frame(t, pittingCar(t), drivingCar(0.2)(t));
        if (t < 50) f.PitSvFlags.value[0] |= PitSvFlags.FastRepair;
        processor.onFrame({
          ...f,
          FastRepairUsed: { value: [used && t >= 50 ? 2 : 1] },
          PitOptRepairLeft: { value: [t === 45 ? 106 : 0] },
        } as Telemetry);
      }
      expect(store.addTransit).not.toHaveBeenCalled();
      expect(store.addService).toHaveBeenCalledWith(
        'default:20',
        expect.objectContaining({
          fastRepair: used,
          optionalRepairSeconds: 106,
        })
      );
      expect(report.mock.calls[0][0].validation).toMatchObject({
        fastRepair: used,
        laneRejected: 'repair',
        peakRepair: 106,
      });
    }
  );

  it('saves the in-lane menu once at service start without changing the entry score', () => {
    const report = vi.fn();
    const processor = create(memoryStore(learnedFile()), report);
    for (let i = 0; i <= 1100; i++) {
      const t = i / 10;
      const f = frame(t, pittingCar(t), drivingCar(0.2)(t));
      f.PitSvFlags.value[0] = t < 43 ? 0 : t < 55 ? 0x10 : 0x1f;
      processor.onFrame(f);
    }
    const r = report.mock.calls[0][0];
    expect(r.predicted.serviceSeconds).toBe(0);
    expect(r.validation.serviceStart.serviceSeconds).toBeCloseTo(26.5);
    expect(r.validation.serviceStart.lossSeconds).toBeCloseTo(
      r.predicted.laneSeconds + 26.5
    );
  });

  it('excludes a repeated service without losing the independent lane measurement', () => {
    const store = memoryStore();
    const report = vi.fn();
    const processor = create(store, report);
    for (let i = 0; i <= 1100; i++) {
      const t = i / 10;
      const f = frame(t, pittingCar(t), drivingCar(0.2)(t));
      if (t === 60) f.PitstopActive.value[0] = false;
      processor.onFrame(f);
    }
    expect(store.addService).not.toHaveBeenCalled();
    expect(store.addTransit).toHaveBeenCalledOnce();
    expect(report.mock.calls[0][0].validation.serviceRejected).toBe(
      'repeatedService'
    );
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

  it('uses class distance and clean pace together before a reference lap is available', () => {
    const processor = new PitStopEstimateProcessor({
      persistence: memoryStore(learnedFile()),
      referenceLaps: () => undefined,
      fuel: () => undefined,
      lapTimes: () => ({
        lapTimes: [120, 100],
        cleanLapTimeHistory: [[120], [100]],
        lapTimeHistory: [[120], [100]],
        sessionNum: 0,
        version: 1,
      }),
    });
    processor.onLifecycle({ type: 'enter', replay: false });
    processor.init(session());
    // The 15 s loss places the marker at 0.90. By the end of the
    // measurement window (0.15), the rival has gained 2 s of its 3 s gap.
    const f = frame(0, drivingCar(0.05)(0), drivingCar(0.87)(0));
    f.PitSvFlags.value[0] = 0;
    processor.onFrame(f);
    expect(processor.snapshot()).toMatchObject({
      offsetPct: 0.15,
      aheadCarIdx: null,
      behindCarIdx: OPPONENT,
      behindGapSeconds: 1,
      classTraffic: { behind: OPPONENT, behindGap: 1 },
    });
  });

  it('ignores a one-second class placeholder and uses clean pace until a lap is observed', () => {
    const data = session();
    for (const driver of data.DriverInfo.Drivers) driver.CarClassEstLapTime = 1;
    let samples: number[][] = [];
    const processor = new PitStopEstimateProcessor({
      persistence: memoryStore(learnedFile()),
      referenceLaps: () => undefined,
      fuel: () => undefined,
      lapTimes: () => ({
        lapTimes: [],
        cleanLapTimeHistory: samples,
        lapTimeHistory: samples,
        sessionNum: 0,
        version: 1,
      }),
    });
    processor.onLifecycle({ type: 'enter', replay: false });
    processor.init(data);
    const sample = (time: number, pct: number) => {
      const f = frame(time, drivingCar(pct)(0), drivingCar(0.8)(0));
      f.PitSvFlags.value[0] = 0;
      processor.onFrame(f);
      return processor.snapshot();
    };
    expect(sample(0, 0.99)).toMatchObject({
      offsetPct: null,
      lapsLost: 0,
      aheadCarIdx: null,
      behindCarIdx: null,
    });
    samples = [[100]];
    expect(sample(0.1, 0.995).offsetPct).toBe(0.15);
    // A 100 s lap with 70 s in the first half and 30 s in the second.
    // At the line a 15 s loss now puts us at 75%, behind the rival at 80%.
    for (let i = 0; i <= 1000; i++) {
      const t = i / 10;
      sample(t + 0.2, t < 70 ? t / 140 : 0.5 + (t - 70) / 60);
    }
    expect(processor.snapshot()).toMatchObject({
      offsetPct: 0.25,
      aheadCarIdx: OPPONENT,
      aheadGapSeconds: 3,
    });
    sample(5, 0.2);
    expect(sample(101, 0).offsetPct).toBe(0.15);
  });

  it('uses a rival’s rolling lap to confirm a slowdown without a reference', () => {
    const gapFor = (samples: number[], caution = false) => {
      const processor = create(
        memoryStore(learnedFile()),
        vi.fn(),
        [],
        [[100], samples]
      );
      drive(
        processor,
        drivingCar(0.5),
        (t) => drivingCar(0.2 + t / 106)(0),
        110,
        (t) => caution && t === 20
      );
      const snap = processor.snapshot();
      return snap.aheadGapSeconds ?? -(snap.behindGapSeconds ?? NaN);
    };
    const slowing = [100, 100, 106];
    expect(gapFor(slowing)).toBe(gapFor([103]));
    expect(gapFor(slowing, true)).toBe(gapFor([100]));
    expect(gapFor(slowing)).not.toBe(gapFor([100]));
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

  it.each(['Practice', 'Offline Testing'])(
    'scores a solo stop in %s and keeps cancelled repairs out of overhead after reload',
    (type) => {
      const store = memoryStore(learnedFile());
      const report = vi.fn();
      const processor = create(store, report);
      processor.init(session(type));
      for (let i = 0; i <= 1100; i++) {
        const t = i / 10;
        const f = frame(t, pittingCar(t), drivingCar(0.2)(t));
        f.PitSvFlags.value[0] = 0x10;
        f.PitSvFuel.value[0] = 40;
        f.PitOptRepairLeft = {
          value: [t >= 52 && t < 58 ? 192 : 0],
        } as Telemetry['PitOptRepairLeft'];
        processor.onFrame(f);
        if (i === 530)
          expect(processor.snapshot().lossSeconds).toBeGreaterThan(190);
        if (i === 590)
          expect(processor.snapshot().lossSeconds).toBeLessThan(40);
      }
      expect(report).toHaveBeenCalledOnce();
      expect(report.mock.calls[0][0]).toMatchObject({
        predicted: { tyres: 0 },
        validation: {
          peakRepair: 192,
          optionalRepairSeconds: 192,
          laneRejected: 'notRace',
          overheadExcluded: 'repair',
          reference: 'class',
        },
      });
      const restored = create(
        memoryStore(structuredClone(store.read())),
        report
      );
      drive(restored, pittingCar, drivingCar(0.2));
      expect(report.mock.calls[1][0].predicted).toMatchObject({
        overheadSource: 'generic',
        fuelRateSource: 'learnedCar',
      });
    }
  );

  it('keeps race order when reversing across the pit timing line and crossing it again', () => {
    const processor = create(memoryStore(learnedFile()));
    for (let i = 0; i <= 500; i++) {
      const t = i / 10;
      const player = pittingCar(t);
      if (t >= 40)
        player.pct = t < 45 ? 0.995 : t < 46 ? 0.001 : t < 49 ? 0.9991 : 0.001;
      const counts = [t < 45 ? 3 : t < 49 ? 4 : 5, 4];
      const f = {
        ...frame(t, player, drivingCar(0.1)(0)),
        SessionState: { value: [SessionState.Racing] },
        CarIdxLapCompleted: { value: counts },
        PitSvFlags: { value: [0] },
        Gear: { value: [t === 46 ? -1 : 1] },
      } as Telemetry;
      processor.onFrame(f);
      if (t === 47 || t === 50) {
        expect(processor.snapshot().position?.classAfter).toBe(2);
        expect(f.CarIdxLapCompleted.value[0]).toBe(t === 47 ? 4 : 5);
      }
    }
  });

  it('counts a full crossing even when the pit lane spans over half a lap', () => {
    const processor = create(memoryStore(learnedFile()));
    for (let i = 0; i <= 1500; i++) {
      const t = i / 10;
      const player = pittingCar(Math.min(t, 45));
      const progress = t < 40 ? player.pct : 0.9 + (t - 40) * LANE_SPEED;
      player.pct = progress % 1;
      processor.onFrame({
        ...frame(t, player, drivingCar(0.1)(0)),
        SessionState: { value: [SessionState.Racing] },
        CarIdxLapCompleted: { value: [3 + Math.floor(progress), 4] },
        PitSvFlags: { value: [0] },
      } as Telemetry);
    }
    expect(processor.snapshot().position?.classAfter).toBe(1);
  });

  it('retains the pre-entry race position while cars pass and scores the eventual rejoin', () => {
    const report = vi.fn();
    const processor = create(memoryStore(learnedFile()), report);
    for (let i = 0; i <= 1100; i++) {
      const t = i / 10;
      const f = frame(t, pittingCar(t), drivingCar(0.3)(t));
      f.SessionState = {
        value: [SessionState.Racing],
      } as Telemetry['SessionState'];
      f.CarIdxLapCompleted = {
        value: [t >= 80 ? 3 : 2, t >= 70 ? 3 : 2],
      } as Telemetry['CarIdxLapCompleted'];
      processor.onFrame(f);
      if (i === 390 || i === 760)
        expect(processor.snapshot().position).toMatchObject({
          classBefore: 1,
          classAfter: 2,
        });
    }
    expect(report.mock.calls[0][0].validation).toMatchObject({
      position: { classBefore: 1, classAfter: 2 },
      actualClassPosition: 2,
      actualOverallPosition: 2,
    });
  });

  it.each([PLAYER, OPPONENT])(
    'keeps race order when car %i scores a lap before its fraction wraps',
    (crossing) => {
      const processor = create(memoryStore(learnedFile()));
      const sample = (t: number, pct: number, lap: number) => {
        const atLine = drivingCar(0)(0);
        atLine.pct = pct;
        const ahead = drivingCar(0.2)(0);
        const f =
          crossing === PLAYER
            ? frame(t, atLine, ahead)
            : frame(t, ahead, atLine);
        f.SessionState = {
          value: [SessionState.Racing],
        } as Telemetry['SessionState'];
        f.CarIdxLapCompleted = {
          value: crossing === PLAYER ? [lap, 3] : [3, lap],
        } as Telemetry['CarIdxLapCompleted'];
        processor.onFrame(f);
        expect(f.CarIdxLapCompleted.value[crossing]).toBe(lap);
        expect(f.CarIdxLapDistPct.value[crossing]).toBe(pct);
        return processor.snapshot().position?.overallBefore;
      };
      const before = crossing === PLAYER ? 2 : 1;
      expect(sample(1, 0.998, 2)).toBe(before);
      expect(sample(1.1, 0.99994, 3)).toBe(before);
      expect(sample(1.2, -0.00002, 3)).toBe(before);
      expect(sample(1.3, 0.001, 3)).toBe(before);
      sample(2, 0.998, 3);
      processor.onLifecycle({ type: 'disconnect' });
      processor.onLifecycle({ type: 'enter', replay: false });
      processor.init(session());
      expect(sample(2.1, 0.99994, 4)).toBe(3 - before);
    }
  );

  it.each([-0.00002, -1])(
    'distinguishes timing line rounding from missing position (%f)',
    (pct) => {
      const report = vi.fn();
      const processor = create(memoryStore(learnedFile()), report);
      drive(
        processor,
        (t) => (t === 80 ? { ...pittingCar(t), pct } : pittingCar(t)),
        drivingCar(0.3)
      );
      expect(report).toHaveBeenCalledOnce();
      expect(report.mock.calls[0][0].taintReasons).toEqual(
        pct === -1 ? ['noPosition'] : []
      );
    }
  );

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
      processor.init(session());
      return processor;
    };

    it.each(clocks)(
      'uses the five newest class observations alongside the model under %s',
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
        // Replacing the oldest sample shifts the median from 37 to 33 s.
        expect(stopped.loss - unchanged.loss).toBeCloseTo(-2, 1);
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

  it.each(['disconnect', 'seek', 'session'] as const)(
    'drops a partial stop across a %s',
    (boundary) => {
      const store = memoryStore(learnedFile());
      const report = vi.fn();
      const processor = create(store, report);
      const opponent = drivingCar(0.2);
      drive(processor, pittingCar, opponent, 60);
      if (boundary === 'disconnect') {
        processor.onLifecycle({ type: 'disconnect' });
        processor.onLifecycle({ type: 'enter', replay: false });
        processor.init(session());
      } else if (boundary === 'seek') {
        processor.onFrame(frame(51, pittingCar(51), opponent(51)));
      } else processor.init(inSubsession(2));
      drive(processor, pittingCar, opponent, 110, false, 60.1);
      expect(report).not.toHaveBeenCalled();
      expect(store.addTransit).not.toHaveBeenCalled();
      expect(store.addService).not.toHaveBeenCalled();
    }
  );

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

  it('uses a full rolling lap for close class rivals during a stop', () => {
    const gap = (samples: number[]) => {
      const processor = new PitStopEstimateProcessor({
        persistence: memoryStore(learnedFile()),
        referenceLaps: () => ({
          ...references,
          bestLaps: [[OPPONENT, referenceLap()]],
        }),
        fuel: () => undefined,
        lapTimes: () => ({
          lapTimes: [],
          cleanLapTimeHistory: [[100], samples],
          lapTimeHistory: [[100], samples],
          sessionNum: 0,
          version: 1,
        }),
      });
      processor.onLifecycle({ type: 'enter', replay: false });
      processor.init(session());
      drive(
        processor,
        (t) => (t < 100 ? drivingCar(0.5)(t) : pittingCar(t - 100)),
        (t) => drivingCar(0.25 + t / 106)(0),
        145
      );
      const snapshot = processor.snapshot();
      expect(snapshot.inStop).toBe(true);
      return snapshot.aheadGapSeconds ?? -(snapshot.behindGapSeconds ?? NaN);
    };
    // The fresh split suggests 106 s. The overlapping rolling lap carries
    // half weight against the 100 s median while we're in the lane.
    expect(gap([100, 100, 106])).toBe(gap([103]));
    expect(gap([100, 100, 106])).not.toBe(gap([106]));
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
          SessionState: { value: [SessionState.Racing] },
          CarIdxLapCompleted: { value: [2, 2] },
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
    expect(optional.leaveNow).toBeUndefined();
    const onlyRepair = lossAt60({
      PitOptRepairLeft: { value: [30] },
      PitSvFlags: { value: [0] },
    });
    expect(onlyRepair.leaveNow?.lossSeconds).toBeCloseTo(
      (onlyRepair.lossSeconds ?? NaN) - 30
    );
    expect(onlyRepair.leaveNow?.position?.classAfter).toBe(1);
    expect(onlyRepair.position?.classAfter).toBe(2);
    expect(onlyRepair.leaveNow?.classTraffic?.behind).toBe(1);
    expect(onlyRepair.classTraffic?.ahead).toBe(1);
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
    // Fuel started 0.6 s later than planned. The remaining 40 L and tyres still need service.
    expect(at(60).lossSeconds).toBeCloseTo(47.1, 1);
    // Service done after 20 s: 15 s lane + 20 s stall, 27.5 s lost so far.
    expect(at(75).lossSeconds).toBeCloseTo(7.5, 1);
    // Rejoined: the full 35 s is lost.
    expect(at(95)).toMatchObject({ inStop: true, lossSeconds: 0 });
    // Past the window end: the estimate for the next stop.
    const after = at(101);
    expect(after.inStop).toBe(false);
    expect(after.lossSeconds).toBeGreaterThan(30);
  });

  it('holds fuel traffic until release, refreshes once and then uses actual order', () => {
    const processor = create(memoryStore(learnedFile()));
    const at = (tick: number) => {
      const t = tick / 10;
      processor.onFrame({
        ...frame(t, pittingCar(t), drivingCar(0.1)(t)),
        SessionState: { value: [SessionState.Racing] },
        CarIdxLapCompleted: {
          value: [2 + Number(t >= 80), 2 + Number(t >= 90)],
        },
      } as unknown as Telemetry);
      return processor.snapshot();
    };
    for (let i = 0; i < 399; i++) at(i);
    const entry = at(399);
    const held = at(400).fuelTraffic;
    expect(held?.position).toEqual(entry.position);
    expect(held?.classTraffic).toEqual(entry.classTraffic);
    expect(held?.aheadCarIdx).toBe(OPPONENT);
    for (let i = 401; i < 700; i++) expect(at(i).fuelTraffic).toBe(held);
    const release = at(700);
    expect(release.lossSeconds).toBeLessThan(entry.lossSeconds ?? NaN);
    expect(release.fuelTraffic?.position?.classBefore).toBe(
      entry.position?.classBefore
    );
    expect(release.fuelTraffic?.classTraffic).toEqual(release.classTraffic);
    expect(release.fuelTraffic?.behindCarIdx).toBe(OPPONENT);
    for (let i = 701; i < 900; i++)
      expect(at(i).fuelTraffic).toBe(release.fuelTraffic);
    expect(at(900).fuelTraffic?.classTraffic?.behindGap).toBeCloseTo(5);
    for (let i = 901; i < 1010; i++) at(i);
    expect(at(1010).fuelTraffic).toBeUndefined();
  });

  it('refreshes held fuel traffic once when a class rival follows into the pits', () => {
    const processor = create(memoryStore(learnedFile()));
    const at = (tick: number) => {
      const t = tick / 10;
      processor.onFrame({
        ...frame(t, pittingCar(t), pittingCar(t - 15)),
        SessionState: { value: [SessionState.Racing] },
        CarIdxLapCompleted: { value: [2, 2] },
      } as unknown as Telemetry);
      return processor.snapshot();
    };
    for (let i = 0; i < 400; i++) at(i);
    const entry = at(400).fuelTraffic;
    expect(entry?.position?.classAfter).toBe(2);
    for (let i = 401; i < 550; i++) expect(at(i).fuelTraffic).toBe(entry);
    const revised = at(550).fuelTraffic;
    expect(revised?.position).toMatchObject({ classBefore: 1, classAfter: 1 });
    expect(revised?.classTraffic?.behind).toBe(OPPONENT);
    expect(entry?.position?.classAfter).toBe(2);
    for (let i = 551; i < 700; i++) expect(at(i).fuelTraffic).toBe(revised);
  });

  it.each(['repair', 'other class'])(
    'keeps held traffic stable when a rival enters during a stop (%s)',
    (scenario) => {
      const processor = create(memoryStore(learnedFile()));
      if (scenario === 'other class') {
        const race = session();
        race.DriverInfo.Drivers[OPPONENT].CarClassID = 31;
        processor.init(race);
      }
      const at = (tick: number) => {
        const t = tick / 10;
        processor.onFrame({
          ...frame(t, pittingCar(t), pittingCar(t - 15)),
          SessionState: { value: [SessionState.Racing] },
          CarIdxLapCompleted: { value: [2, 2] },
          PitSvFlags: { value: [scenario === 'repair' ? 0 : 0x1f] },
          PitOptRepairLeft: {
            value: [scenario === 'repair' && t >= 52 ? 190 : 0],
          },
        } as unknown as Telemetry);
        return processor.snapshot();
      };
      for (let i = 0; i < 549; i++) at(i);
      const held = at(549);
      expect(held.fuelTraffic).toBeDefined();
      if (scenario === 'repair') expect(held.leaveNow).toBeDefined();
      expect(at(550).fuelTraffic).toBe(held.fuelTraffic);
    }
  );

  it('drops the held traffic on seek, session change and disconnect', () => {
    for (const reset of ['seek', 'session', 'disconnect']) {
      const processor = create(memoryStore(learnedFile()));
      drive(processor, pittingCar, drivingCar(0.2), 55);
      expect(processor.snapshot().fuelTraffic).toBeDefined();
      if (reset === 'disconnect') processor.onLifecycle({ type: 'disconnect' });
      else
        processor.onFrame({
          ...frame(1, pittingCar(1), drivingCar(0.2)(1)),
          SessionNum: { value: [reset === 'session' ? 1 : 0] },
        } as unknown as Telemetry);
      expect(processor.snapshot().fuelTraffic).toBeUndefined();
    }
  });

  it('lets the observed order take over after a quicker than planned pit exit', () => {
    const file = learnedFile();
    file.transit['10:20'][0].windowSeconds += 4;
    const processor = create(memoryStore(file));
    // Four seconds of model error would put a rival 1 s behind on the wrong side.
    const rival = drivingCar(0.14);
    drive(processor, pittingCar, rival, 90);
    expect(processor.snapshot()).toMatchObject({
      inStop: true,
      lossSeconds: 4,
    });
    drive(processor, pittingCar, rival, 99.9, false, 90.1);
    expect(processor.snapshot()).toMatchObject({
      inStop: true,
      lossSeconds: 0,
      behindCarIdx: OPPONENT,
      behindGapSeconds: 1,
    });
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
      pitLane: () =>
        Promise.resolve({ saved: { pitEntryPct: 0.9, pitExitPct: 0.05 } }),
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
    type Subscribe = NonNullable<
      PitStopEstimateDependencies['onPitLaneChange']
    >;
    const withLookup = (
      pitLane: (trackId: string) => Promise<PitLaneTrackData | null>,
      onPitLaneChange?: Subscribe
    ) => {
      const processor = new PitStopEstimateProcessor({
        persistence: memoryStore(),
        referenceLaps: () => references,
        fuel: () => undefined,
        pitLane: async (id) => ({ saved: await pitLane(id) }),
        onPitLaneChange,
      });
      processor.onLifecycle({ type: 'enter', replay: false });
      return processor;
    };
    const lossAt = (processor: PitStopEstimateProcessor, t: number) => {
      drive(processor, drivingCar(0.7), drivingCar(0.2), t, false, t);
      return processor.snapshot().lossSeconds;
    };

    it('uses verified geometry for a cold Road Atlanta start and yields to calibration', async () => {
      const processor = withLookup(async () => lane);
      const atlanta = session();
      atlanta.WeekendInfo.TrackID = 127;
      atlanta.WeekendInfo.TrackLength = '4.0569 km';
      processor.init(atlanta);
      const cold = lossAt(processor, 1);
      expect(cold).toBeGreaterThan(0);
      await settle();
      expect(lossAt(processor, 2)).not.toBe(cold);
      const wrongLength = withLookup(async () => null);
      const other = session();
      other.WeekendInfo.TrackID = 127;
      wrongLength.init(other);
      expect(lossAt(wrongLength, 1)).toBeNull();
    });

    it('deducts braking past an early marker only on the pit approach', async () => {
      const forecast = async (surface: TrackLocation) => {
        const processor = withLookup(async () => ({
          pitEntryPct: 0.87,
          pitExitPct: 0.05,
        }));
        processor.init(session());
        await settle();
        drive(processor, drivingCar(0.5), drivingCar(0.2), 35);
        for (let i = 351; i <= 430; i++) {
          const t = i / 10;
          processor.onFrame(
            frame(
              t,
              { pct: 0.85 + (t - 35) * 0.005, onPitRoad: false, surface },
              drivingCar(0.2)(t)
            )
          );
        }
        return processor.snapshot().lossSeconds ?? NaN;
      };
      const onTrack = await forecast(TrackLocation.OnTrack);
      const approaching = await forecast(TrackLocation.ApproachingPits);
      expect(onTrack - approaching).toBeCloseTo(4, 1);
    });

    it.each([false, true])(
      'reports the forecast separately from learned crossings (community: %s)',
      async (community) => {
        const report = vi.fn<(stop: PitStopReport) => void>();
        const processor = new PitStopEstimateProcessor({
          persistence: memoryStore(),
          referenceLaps: () => references,
          fuel: () => undefined,
          pitLane: async () => ({
            lovely: { pitEntryPct: 0.904, pitExitPct: 0.052 },
            community: community
              ? { pitEntryPct: 0.901, pitExitPct: 0.054 }
              : undefined,
            saved: {
              pitEntryPct: 0.998,
              pitExitPct: 0.053,
              pitExitSource: 'manual',
            },
          }),
          report,
        });
        processor.onLifecycle({ type: 'enter', replay: false });
        processor.init(session());
        await settle();
        drive(processor, pittingCar, drivingCar(0.2));
        const validation = report.mock.calls[0][0].validation;
        expect(validation?.forecastMarkers).toEqual({
          pitEntryPct: community ? 0.901 : 0.904,
          pitEntrySource: community ? 'community' : 'lovely',
          pitExitPct: 0.053,
          pitExitSource: 'manual',
        });
        // The detector brackets the lane with the last off-road-flag frame
        // before entering and the first frame back out.
        expect(validation?.measuredMarkers).toEqual({
          pitEntryPct: pittingCar(39.9).pct,
          pitExitPct: pittingCar(90).pct,
        });
      }
    );

    it('refreshes only the current track after edits and resets without a new session', async () => {
      const unsubscribe = vi.fn();
      const subscribe = vi.fn<Subscribe>(() => unsubscribe);
      const lookup = vi
        .fn()
        .mockResolvedValueOnce(lane)
        .mockResolvedValueOnce({ ...lane, pitExitPct: 0.1 })
        .mockResolvedValue(null);
      const processor = withLookup(lookup, subscribe);
      processor.init(session());
      await settle();
      const before = lossAt(processor, 1);
      if (before === null) throw new Error('Expected an initial forecast');
      const changed = subscribe.mock.calls[0][0];
      changed('20');
      processor.init(session());
      expect(lookup).toHaveBeenCalledOnce();
      changed('10');
      await settle();
      expect(lossAt(processor, 2)).toBeCloseTo(before + 10);
      changed('10');
      await settle();
      expect(lossAt(processor, 3)).toBeNull();
      processor.onLifecycle({ type: 'disconnect' });
      changed('10');
      expect(lookup).toHaveBeenCalledTimes(3);
      processor.dispose();
      expect(unsubscribe).toHaveBeenCalledOnce();
    });

    it('keeps an active countdown on its entry plan when markers change', async () => {
      const subscribe = vi.fn<Subscribe>(() => vi.fn());
      const lookup = vi
        .fn()
        .mockResolvedValueOnce(lane)
        .mockResolvedValue({ ...lane, pitExitPct: 0.1 });
      const updated = withLookup(lookup, subscribe);
      const original = withLookup(async () => lane);
      for (const processor of [updated, original]) processor.init(session());
      await settle();
      for (const processor of [updated, original])
        drive(processor, pittingCar, drivingCar(0.2), 45);
      expect(updated.snapshot().inStop).toBe(true);
      subscribe.mock.calls[0][0]('10');
      await settle();
      expect(lookup).toHaveBeenCalledTimes(2);
      for (const processor of [updated, original])
        drive(processor, pittingCar, drivingCar(0.2), 55, false, 45.1);
      expect(updated.snapshot()).toEqual(original.snapshot());
    });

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

  it.each([false, true])(
    'rearms only on a live offline grid reset with reused session IDs (replay playing: %s)',
    (playing) => {
      const processor = create(memoryStore(learnedFile()));
      const ai = session();
      ai.WeekendInfo.SubSessionID = 0;
      processor.init(ai);
      const sample = (time: number, state: SessionState) =>
        ({
          ...frame(time, drivingCar(0.5)(time), drivingCar(0.3)(time)),
          SessionState: { value: [state] },
          CarIdxLapCompleted: { value: [3, 3] },
          IsReplayPlaying: { value: [playing] },
          IsOnTrack: { value: [state === SessionState.Racing] },
        }) as Telemetry;
      processor.onFrame(sample(765, SessionState.Racing));
      processor.onFrame(sample(0.05, SessionState.GetInCar));
      expect(processor.snapshot().state).toBe('hidden');
      processor.onFrame(sample(180, SessionState.Racing));
      expect(processor.snapshot().state === 'hidden').toBe(playing);
    }
  );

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

  it('recognises sustained acceleration, but resists a single quick lap or stale pre-pit trend', () => {
    const gapFor = (clean: number[], history = clean) => {
      const processor = create(
        memoryStore(learnedFile()),
        vi.fn(),
        [],
        [[100], clean],
        [[100], history]
      );
      processor.onFrame(frame(0, pittingCar(0), drivingCar(0.7)(0)));
      const snap = processor.snapshot();
      return snap.aheadGapSeconds ?? -(snap.behindGapSeconds ?? NaN);
    };
    const quick = gapFor([100]);
    const steady = gapFor([110]);
    expect(quick).not.toBe(steady);
    expect(gapFor([130, 110, 100])).toBe(quick);
    expect(gapFor([110, 110, 100])).toBe(steady);
    expect(gapFor([130, 110, 100], [130, 110, 100, 145])).toBe(steady);
    expect(gapFor([125, 125, 125, 125, 125, 100, 100, 100, 100, 100])).toBe(
      quick
    );
  });

  it('confirms acceleration with a full green circuit and rejects interrupted or implausible laps', () => {
    const gap = (history: number[], pace: number, caution = false) => {
      const processor = create(
        memoryStore(learnedFile()),
        vi.fn(),
        [],
        [[100], history]
      );
      drive(
        processor,
        drivingCar(0.2),
        (t) => drivingCar(2.8 + (t - 110) / pace)(0),
        110,
        (t) => caution && t === 55
      );
      const snap = processor.snapshot();
      return snap.aheadGapSeconds ?? -(snap.behindGapSeconds ?? NaN);
    };
    const fast = gap([98], 96);
    const last = gap([100], 96);
    expect(fast).not.toBe(last);
    expect(gap([130, 110, 100], 96)).toBe(fast);
    expect(gap([130, 110, 100], 96, true)).toBe(last);
    expect(gap([130, 110, 100], 80)).toBe(last);
    expect(gap([130, 110, 100], 102)).toBe(last);
  });

  it('uses green quarter-lap pace only within the bounds of the last lap and median', () => {
    const gapFor = (samples: number[], pace: number) => {
      const processor = new PitStopEstimateProcessor({
        persistence: memoryStore(learnedFile()),
        referenceLaps: () => ({
          ...references,
          bestLaps: [[OPPONENT, referenceLap()]],
        }),
        fuel: () => undefined,
        lapTimes: () => ({
          version: 1,
          sessionNum: 0,
          lapTimes: [],
          lapTimeHistory: [[100], samples],
          cleanLapTimeHistory: [[100], samples],
        }),
      });
      processor.onLifecycle({ type: 'enter', replay: false });
      processor.init(session());
      // Every pace reaches the same point at t=30, so only the projection changes.
      drive(
        processor,
        pittingCar,
        (t) => drivingCar(0.8 + (t - 30) / pace)(0),
        30
      );
      const snap = processor.snapshot();
      return snap.aheadGapSeconds ?? -(snap.behindGapSeconds ?? NaN);
    };
    const laps = [100, 100, 106];
    expect(gapFor(laps, 103)).toBe(gapFor([103], 103));
    expect(gapFor(laps, 108)).toBe(gapFor([106], 108));
    expect(gapFor(laps, 98)).toBe(gapFor([100], 98));
  });

  it('holds a rival on the pit approach in race order without mistaking pit exit for entry', () => {
    const processor = create(memoryStore(learnedFile()));
    const predict = (t: number, pct: number, surface: TrackLocation) => {
      const f = frame(t, drivingCar(0.96)(0), {
        pct,
        surface,
        onPitRoad: false,
      });
      f.SessionState = {
        value: [SessionState.Racing],
      } as Telemetry['SessionState'];
      f.CarIdxLapCompleted = {
        value: [3, 3],
      } as Telemetry['CarIdxLapCompleted'];
      processor.onFrame(f);
      return processor.snapshot();
    };
    expect(predict(0, 0.88, TrackLocation.OnTrack).position?.classAfter).toBe(
      2
    );
    const entering = predict(0.1, 0.881, TrackLocation.ApproachingPits);
    expect(entering.position?.classAfter).toBe(1);
    expect(entering.aheadCarIdx).toBeNull();
    expect(entering.behindCarIdx).toBeNull();
    const exiting = predict(0.2, 0.06, TrackLocation.ApproachingPits);
    expect([exiting.aheadCarIdx, exiting.behindCarIdx]).toContain(OPPONENT);
  });

  it('distinguishes stale last-lap telemetry and sustained faster-class pace from a single quick sector', () => {
    const gap = (options: {
      lap?: number;
      fasterClass?: boolean;
      pace?: number;
      previousPace?: number;
      firstHalfPace?: number;
      history?: number;
      caution?: boolean;
    }) => {
      const { pace = 100, previousPace = pace, history = 100 } = options;
      const samples = [history, history, history];
      const info = session();
      if (options.fasterClass) {
        info.DriverInfo.Drivers[OPPONENT].CarClassID = 31;
        info.DriverInfo.Drivers[OPPONENT].CarClassEstLapTime = 90;
      }
      const processor = new PitStopEstimateProcessor({
        persistence: memoryStore(learnedFile()),
        referenceLaps: () => ({
          ...references,
          bestLaps: [[OPPONENT, referenceLap()]],
        }),
        fuel: () => undefined,
        lapTimes: () => ({
          version: 1,
          sessionNum: 0,
          lapTimes: [],
          lapTimeHistory: [[100], samples],
          cleanLapTimeHistory: [[100], samples],
        }),
      });
      processor.onLifecycle({ type: 'enter', replay: false });
      processor.init(info);
      const duration = options.firstHalfPace ? 120 : 60;
      for (let i = 0; i <= duration * 10; i++) {
        const t = i / 10;
        const previous = Math.min(0, t - duration + pace / 4);
        const firstHalf = Math.min(0, previous + previousPace / 4);
        const pct =
          0.8 +
          firstHalf / (options.firstHalfPace ?? previousPace) +
          (previous - firstHalf) / previousPace +
          (t - duration - previous) / pace;
        const f = frame(
          t,
          drivingCar(1.9)(t - duration),
          drivingCar(pct + 1)(0),
          {
            caution: options.caution && i === 250,
          }
        );
        // Hold the player's tank space constant across both observation windows.
        f.FuelLevel.value[0] = 40;
        f.CarIdxLastLapTime = {
          value: [100, options.lap ?? history],
        } as Telemetry['CarIdxLastLapTime'];
        processor.onFrame(f);
      }
      const snap = processor.snapshot();
      return snap.aheadGapSeconds ?? -(snap.behindGapSeconds ?? NaN);
    };
    const steady = gap({});
    const quick = gap({ history: 95, pace: 95 });
    const slow = gap({ history: 108, pace: 108 });
    expect(quick).not.toBe(steady);
    expect(slow).not.toBe(steady);
    expect(gap({ pace: 108, lap: -1 })).toBe(slow);
    expect(gap({ pace: 108, lap: -1, caution: true })).toBe(steady);
    expect(gap({ pace: 108, lap: 100 })).toBe(steady);
    expect(gap({ pace: 95, fasterClass: true })).toBe(quick);
    expect(gap({ pace: 95, firstHalfPace: 105, fasterClass: true })).toBe(
      steady
    );
    expect(gap({ pace: 95, firstHalfPace: 95, fasterClass: true })).toBe(quick);
    expect(gap({ pace: 95, previousPace: 105, fasterClass: true })).toBe(
      steady
    );
  });

  it('uses only approach crossings from the current run, including across the start line', () => {
    const file = learnedFile();
    file.transit['10:20'][0].entryPct = 0.03;
    const processor = create(memoryStore(file));
    const opponent = drivingCar(0.3);
    // The approach starts at 0.97. Cover 5% of a lap in 7s instead of 5s.
    drive(processor, drivingCar(0.96), opponent, 1);
    drive(
      processor,
      (t) => drivingCar(0.97)(((t - 1) * 5) / 7),
      opponent,
      8,
      false,
      1.1
    );
    expect(processor.snapshot().lossSeconds).toBeCloseTo(59.5, 1);
    processor.onLifecycle({ type: 'disconnect' });
    processor.onLifecycle({ type: 'enter', replay: false });
    processor.init(session());
    processor.onFrame(frame(8.1, drivingCar(0.02)(0), opponent(8.1)));
    expect(processor.snapshot().lossSeconds).toBeCloseTo(61.5, 1);
  });

  it('does not count braking twice when forecasting the nearest car and race position', () => {
    const report = vi.fn();
    const processor = create(memoryStore(learnedFile()), report);
    // Take 8s instead of 6s over the last 300m. The other car at 0.295
    // should be just behind us, not just ahead as a second 2s loss implies.
    const opponent = drivingCar(0.876);
    for (let i = 0; i <= 1100; i++) {
      const t = i / 10;
      const player =
        t < 34
          ? pittingCar(t)
          : t < 42
            ? drivingCar(0.84)((t - 34) * 0.75)
            : pittingCar(t - 2);
      const f = frame(t, player, opponent(t));
      f.SessionState = {
        value: [SessionState.Racing],
      } as Telemetry['SessionState'];
      f.CarIdxLapCompleted = {
        value: [2, 2],
      } as Telemetry['CarIdxLapCompleted'];
      processor.onFrame(f);
      if (i === 419 || i === 420) {
        expect(processor.snapshot()).toMatchObject({
          behindCarIdx: OPPONENT,
          aheadCarIdx: null,
          position: { classBefore: 1, classAfter: 1 },
        });
        expect(processor.snapshot().lossSeconds).toBeCloseTo(59.5, 1);
      }
    }
    // Validation still compares total losses over the full window.
    const sent = report.mock.calls[0][0] as PitStopReport;
    expect(sent.predicted?.lossSeconds).toBeCloseTo(61.5);
    expect(sent.predicted?.approachLossSeconds).toBeCloseTo(1.975);
    expect(sent.predictedBehindCarIdx).toBe(OPPONENT);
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

  it('keeps a drive-through out of the lane history', () => {
    const store = memoryStore();
    const report = vi.fn();
    const processor = create(store, report);
    drive(processor, (t) => pittingCar(t < 50 ? t : t + 20), drivingCar(0.2));
    expect(store.addTransit).not.toHaveBeenCalled();
    expect(report.mock.calls[0][0].validation.laneRejected).toBe(
      'driveThrough'
    );
  });

  it('keeps qualifying service local and excludes it from lane learning', () => {
    const store = memoryStore();
    const processor = create(store);
    const qualifying = session('Open Qualify');
    Object.assign(qualifying.WeekendInfo, {
      Official: 1,
      SubSessionID: 12345,
      SimMode: 'full',
    });
    processor.init(qualifying);
    drive(processor, pittingCar, drivingCar(0.3));
    expect(store.addService).toHaveBeenCalledWith(
      'default:20',
      expect.objectContaining({
        raceKind: 'official',
        sessionType: 'Open Qualify',
      })
    );
    expect(processor.snapshot().state).toBe('hidden');
    expect(store.addTransit).not.toHaveBeenCalled();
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

describe('official race spectator', () => {
  it('requires a live official race and excludes leagues, AI and replay files', () => {
    const s = inSubsession(12345);
    s.WeekendInfo.Official = 1;
    s.WeekendInfo.SimMode = 'full';
    expect(officialRace(s, 0)).toBe(true);
    expect(officialRace(s, 1)).toBe(false);
    s.WeekendInfo.SimMode = 'replay';
    expect(officialRace(s, 0)).toBe(false);
    s.WeekendInfo.SimMode = 'full';
    s.WeekendInfo.LeagueID = 12;
    expect(raceKind(s)).toBe('hosted');
    s.WeekendInfo.LeagueID = 0;
    s.DriverInfo.Drivers[1].CarIsAI = 1;
    expect(raceKind(s)).toBe('ai');
    expect(officialRace(s, 0)).toBe(false);
  });

  const watch = (
    mode: 'live' | 'missing' | 'replay' | 'caution' | 'no lap',
    store = memoryStore()
  ) => {
    const s = inSubsession(12345);
    s.WeekendInfo.Official = 1;
    s.WeekendInfo.SimMode = 'full';
    s.DriverInfo.DriverCarIdx = -1;
    const refs: ReferenceLapsSnapshot = {
      ...references,
      bestLaps: mode === 'no lap' ? [] : [[1, referenceLap()]],
    };
    const processor = new PitStopEstimateProcessor({
      persistence: store,
      referenceLaps: () => refs,
      fuel: () => undefined,
    });
    processor.onLifecycle({ type: 'enter', replay: mode === 'replay' });
    processor.init(s);
    for (let i = 0; i <= 1100; i++) {
      if (mode === 'missing' && i >= 600 && i <= 620) continue;
      const t = i / 10;
      processor.onFrame({
        ...frame(t, drivingCar(0.2)(t), pittingCar(t), {
          caution: mode === 'caution' && i === 500,
        }),
        IsOnTrack: { value: [false] },
        IsReplayPlaying: { value: [true] },
        SessionState: { value: [SessionState.Racing] },
        CarIdxLapCompleted: {
          value: [Math.floor(3.2 + t / 100), t < 80 ? 3 : 4],
        },
      } as Telemetry);
    }
    expect(store.addService).not.toHaveBeenCalled();
    return store;
  };
  it('keeps one class observation across reconnects and never infers service', () => {
    const store = watch('live');
    watch('live', store);
    expect(store.addTransit).toHaveBeenCalledOnce();
    expect(store.read().transit['10:21'][0]).toMatchObject({
      source: 'opponent',
      raceKind: 'official',
      observation: {
        subSessionId: 12345,
        sessionNum: 0,
        carIdx: 1,
        lap: 3,
        classBefore: 1,
        classAfter: 2,
      },
    });
  });
  it.each(['missing', 'replay', 'caution', 'no lap'] as const)(
    'rejects %s',
    (mode) => {
      expect(watch(mode).addTransit).not.toHaveBeenCalled();
    }
  );
});

describe('memoryOverlay', () => {
  it('learns in memory without touching saved data', () => {
    const base = memoryStore();
    const overlay = memoryOverlay(base);
    overlay.addTransit('10:20', learnedFile().transit['10:20'][0]);
    expect(overlay.read().transit['10:20']).toHaveLength(1);
    expect(base.read().transit['10:20']).toBeUndefined();
    expect(base.addTransit).not.toHaveBeenCalled();
  });

  it('keeps the saved model caps per key and per source', () => {
    const overlay = memoryOverlay(memoryStore(learnedFile()));
    const [saved] = learnedFile().transit['10:20'];
    const extra = MAX_SAMPLES_PER_KEY + 3;
    for (let at = 2; at < 2 + extra; at++) {
      overlay.addTransit('10:20', { ...saved, at, source: 'opponent' });
      overlay.addService('default:20', { at } as never);
    }

    const transit = overlay.read().transit['10:20'];
    const opponents = transit.filter((entry) => entry.source === 'opponent');
    expect(transit.filter((entry) => entry.source === 'player')).toHaveLength(
      1
    );
    expect(opponents).toHaveLength(MAX_SAMPLES_PER_KEY);
    expect(opponents[0].at).toBe(2 + extra - MAX_SAMPLES_PER_KEY);
    const service = overlay.read().service['default:20'];
    expect(service).toHaveLength(MAX_SAMPLES_PER_KEY);
    expect(service[service.length - 1].at).toBe(1 + extra);
  });
});
