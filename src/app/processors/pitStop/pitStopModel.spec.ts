import { describe, expect, it } from 'vitest';
import type {
  FuelLapData,
  PitServiceSample,
  PitStopModelFile,
  PitTransitSample,
  ReferenceLap,
} from '@irdashies/types';
import {
  fuelStopNeeded,
  isProvisionalLane,
  liveServiceEstimate,
  newTyreClock,
  median,
  modelLaneLoss,
  normaliseLapPct,
  pctAtTime,
  projectTraffic,
  rejoinOffset,
  resolveLaneLoss,
  resolveServiceRule,
  serviceEstimate,
  serviceSeconds,
  spanSeconds,
  timeAtPct,
  tyreCount,
  advanceTyres,
} from './pitStopModel';

/** A lap of `seconds`, with the first half of the lap driven twice as slowly. */
const referenceLap = (
  seconds = 90,
  points = 100,
  uneven = false
): ReferenceLap => {
  const pointPos = new Float32Array(points);
  const times = new Float32Array(points);
  for (let i = 0; i < points; i++) {
    const pct = i / points;
    pointPos[i] = pct;
    times[i] = uneven
      ? pct < 0.5
        ? (pct * (seconds * 4)) / 3
        : (seconds * 2) / 3 + ((pct - 0.5) * (seconds * 2)) / 3
      : pct * seconds;
  }
  return {
    pointPos,
    times,
    tangents: new Float32Array(points),
    interval: 1 / points,
    pointsCount: points,
    startTime: 1000,
    finishTime: 1000 + seconds,
    lastTrackedPct: 0.999,
    isCleanLap: true,
  };
};

const emptyFile = (): PitStopModelFile => ({
  version: 1,
  transit: {},
  service: {},
  overrides: {},
  order: [],
});

const context = {
  at: 1,
  build: 'b',
  seriesId: 1,
  trackId: 10,
  carId: 20,
  carClassId: 30,
  ruleSet: 'default',
};

const transit = (
  overrides: Partial<PitTransitSample> = {}
): PitTransitSample => ({
  ...context,
  source: 'opponent',
  pitSpeedLimitKph: 60,
  entryPct: 0.9,
  exitPct: 0.05,
  windowSeconds: 60,
  stationarySeconds: 25,
  referenceSeconds: 15,
  windowStartPct: 0.88,
  windowEndPct: 0.08,
  ...overrides,
});

const ownTransit = (overrides: Partial<PitTransitSample> = {}) =>
  transit({ source: 'player', ...overrides });

const service = (
  overrides: Partial<PitServiceSample> = {}
): PitServiceSample => ({
  ...context,
  serviceSeconds: 44,
  fuelAddedLitres: 60,
  fuelSeconds: 24,
  tankLitres: 100,
  tankPct: 1,
  tyresChanged: 0b1111,
  repairSeconds: 0,
  fastRepair: false,
  tearOff: false,
  ...overrides,
});

describe('median', () => {
  it('handles odd, even and empty input', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
    expect(median([])).toBeNull();
  });
});

describe('normaliseLapPct', () => {
  it.each([
    [0, 0],
    [0.5, 0.5],
    [-0.00001, 0.99999],
    [1, 0],
    [1.004, 0.004],
  ])('keeps or wraps %s to %s', (pct, expected) => {
    expect(normaliseLapPct(pct)).toBeCloseTo(expected, 8);
  });

  it.each([-1, -0.02, 1.02, NaN, Infinity])('rejects %s', (pct) => {
    expect(normaliseLapPct(pct)).toBe(-1);
  });
});

describe('reference lap lookups', () => {
  const lap = referenceLap(90, 100, true);

  it('reads time at a position, slow half first', () => {
    expect(timeAtPct(lap, 0.25)).toBeCloseTo(30);
    expect(timeAtPct(lap, 0.75)).toBeCloseTo(75);
  });

  it('interpolates between recorded points across unrecorded ones', () => {
    const gappy = referenceLap(90, 100);
    const recorded: [number, number][] = [[0, 0]];
    for (let i = 0; i < 100; i++) {
      const missing = i < 7 || (i > 20 && i < 45) || i % 3 === 0 || i > 94;
      gappy.times[i] = 90 * (i / 100) ** 2;
      if (missing) gappy.pointPos[i] = -1;
      else recorded.push([gappy.pointPos[i], gappy.times[i]]);
    }
    recorded.push([1, 90]);
    for (let pct = 0; pct < 1; pct += 0.0037) {
      const next = recorded.findIndex(([pos]) => pos > pct);
      const [fromPos, fromTime] = recorded[next - 1];
      const [toPos, toTime] = recorded[next];
      const ratio = (pct - fromPos) / (toPos - fromPos);
      expect(timeAtPct(gappy, pct)).toBeCloseTo(
        fromTime + ratio * (toTime - fromTime),
        8
      );
    }
  });

  it('inverts time back to position', () => {
    expect(pctAtTime(lap, 30)).toBeCloseTo(0.25);
    expect(pctAtTime(lap, 75)).toBeCloseTo(0.75);
    expect(pctAtTime(lap, -15)).toBeCloseTo(0.75);
  });

  it('measures spans across start/finish', () => {
    expect(spanSeconds(lap, 0.75, 0.25)).toBeCloseTo(45);
  });
});

describe('resolveLaneLoss', () => {
  const base = {
    trackId: 10,
    carId: 20,
    carClassId: 30,
    reference: referenceLap(),
    entryPct: 0.9,
    exitPct: 0.05,
    trackLengthMetres: 5000,
    pitSpeedLimitKph: 60,
  };

  it('prefers samples for the same track and car', () => {
    const file = emptyFile();
    file.transit['10:20'] = [ownTransit({ windowSeconds: 60 })];
    file.transit['10:21'] = [ownTransit({ carId: 21, windowSeconds: 80 })];
    const result = resolveLaneLoss({ ...base, file });
    expect(result).toMatchObject({ seconds: 20, source: 'learnedCar' });
  });

  it("prefers the player's own lane samples over opponents' in the same car", () => {
    const file = emptyFile();
    file.transit['10:20'] = [
      transit({ at: 1, source: 'player', windowSeconds: 57 }),
      transit({ at: 2, windowSeconds: 63 }),
      transit({ at: 3, windowSeconds: 63 }),
      transit({ at: 4, windowSeconds: 64 }),
    ];
    expect(resolveLaneLoss({ ...base, file })).toMatchObject({
      seconds: 17,
      source: 'learnedCar',
    });
  });

  it("falls back to the player's stops in other cars of the class", () => {
    const file = emptyFile();
    file.transit['10:20'] = [transit({ windowSeconds: 60 })];
    file.transit['10:21'] = [ownTransit({ carId: 21, windowSeconds: 62 })];
    expect(resolveLaneLoss({ ...base, file })).toMatchObject({
      seconds: 22,
      source: 'learnedClass',
    });
    expect(resolveLaneLoss({ ...base, file, carClassId: 99 })?.source).toBe(
      'model'
    );
  });

  describe('with only other cars measured', () => {
    // 750 m of lane in 32.6 s, minus 13.5 s on track, plus the 6 s allowance.
    const lane = { ...base, pitSpeedLimitKph: (750 / 32.6) * 3.6 };

    it('keeps the model when the other cars disagree with it', () => {
      const file = emptyFile();
      file.transit['10:20'] = [transit({ windowSeconds: 72 })];
      const result = resolveLaneLoss({ ...lane, file });
      expect(result?.source).toBe('model');
      expect(result?.seconds).toBeCloseTo(25.1);
    });

    it('takes the midpoint when the other cars agree with it', () => {
      const file = emptyFile();
      file.transit['10:20'] = [transit({ windowSeconds: 68 })];
      const result = resolveLaneLoss({ ...lane, file });
      expect(result?.source).toBe('otherCars');
      expect(result?.seconds).toBeCloseTo(26.55);
      expect(result?.nearSeconds).toBeCloseTo(23.55);
      expect(result?.farSeconds).toBeCloseTo(29.55);
    });

    it('uses other cars alone, with a wider range, when there is no model', () => {
      const file = emptyFile();
      file.transit['10:20'] = [transit({ windowSeconds: 72 })];
      expect(resolveLaneLoss({ ...lane, file, entryPct: null })).toEqual({
        seconds: 32,
        nearSeconds: 27,
        farSeconds: 37,
        source: 'otherCars',
      });
    });

    it('prefers the same car, then the same class, then any car', () => {
      const file = emptyFile();
      file.transit['10:20'] = [transit({ windowSeconds: 60 })];
      file.transit['10:21'] = [transit({ carId: 21, windowSeconds: 61 })];
      file.transit['10:22'] = [
        transit({ carId: 22, carClassId: 31, windowSeconds: 62 }),
      ];
      const loss = (carId: number, carClassId: number) =>
        resolveLaneLoss({ ...lane, file, entryPct: null, carId, carClassId })
          ?.seconds;
      expect(loss(20, 30)).toBe(20);
      expect(loss(99, 31)).toBe(22);
      expect(loss(99, 99)).toBe(21);
    });
  });

  it('marks only losses not measured by the player as provisional', () => {
    expect(isProvisionalLane('model')).toBe(true);
    expect(isProvisionalLane('otherCars')).toBe(true);
    expect(isProvisionalLane('learnedCar')).toBe(false);
    expect(isProvisionalLane('learnedClass')).toBe(false);
  });

  it('ignores drive-throughs', () => {
    const file = emptyFile();
    file.transit['10:20'] = [
      ownTransit({ at: 1, windowSeconds: 60 }),
      ownTransit({ at: 2, windowSeconds: 30, stationarySeconds: 0 }),
      ownTransit({ at: 3, windowSeconds: 30, stationarySeconds: 1.9 }),
    ];
    expect(resolveLaneLoss({ ...base, file })).toMatchObject({
      seconds: 20,
      nearSeconds: 19,
      source: 'learnedCar',
    });
  });

  it('uses the median of the five newest samples, so one bad stop does not skew it', () => {
    const file = emptyFile();
    file.transit['10:20'] = [
      ownTransit({ at: 1, windowSeconds: 200 }),
      ownTransit({ at: 2, windowSeconds: 60 }),
      ownTransit({ at: 3, windowSeconds: 61 }),
      ownTransit({ at: 4, windowSeconds: 59 }),
      ownTransit({ at: 5, windowSeconds: 90 }),
      ownTransit({ at: 6, windowSeconds: 60 }),
    ];
    expect(resolveLaneLoss({ ...base, file })?.seconds).toBe(20);
  });

  it('does not learn from long stops, where the car is usually damaged', () => {
    const file = emptyFile();
    file.transit['10:20'] = [
      ownTransit({ at: 1, windowSeconds: 60 }),
      ownTransit({ at: 2, windowSeconds: 466, stationarySeconds: 417 }),
    ];
    const result = resolveLaneLoss({ ...base, file });
    expect(result?.seconds).toBe(20);
    expect(result?.farSeconds).toBe(21);
  });

  it('fills a missing reference time from the current reference lap', () => {
    const file = emptyFile();
    file.transit['10:20'] = [ownTransit({ referenceSeconds: null })];
    // 0.88 to 0.08 is 0.2 of a 90 s lap at even pace.
    expect(resolveLaneLoss({ ...base, file })?.seconds).toBeCloseTo(17);
  });

  it('keeps an older measured sample when newer ones cannot be measured yet', () => {
    const file = emptyFile();
    file.transit['10:20'] = [
      ownTransit({ at: 1, windowSeconds: 60 }),
      ...[2, 3, 4, 5, 6].map((at) =>
        ownTransit({ at, windowSeconds: 70, referenceSeconds: null })
      ),
    ];
    expect(resolveLaneLoss({ ...base, file, reference: null })).toMatchObject({
      seconds: 20,
      source: 'learnedCar',
    });
    expect(resolveLaneLoss({ ...base, file })?.seconds).toBeCloseTo(27);
  });

  it('models the loss when nothing has been learned', () => {
    const result = resolveLaneLoss({ ...base, file: emptyFile() });
    // 750 m at 60 km/h = 45 s, minus 13.5 s on track, plus 6 s allowance.
    expect(result).toMatchObject({ source: 'model' });
    expect(result?.seconds).toBeCloseTo(37.5);
  });

  it('refuses a lane longer than a quarter lap', () => {
    expect(
      modelLaneLoss({ ...base, file: emptyFile(), entryPct: 0.5, exitPct: 0.9 })
    ).toBeNull();
  });
});

describe('resolveServiceRule and serviceSeconds', () => {
  const base = {
    ruleSet: 'default',
    carId: 20,
    carClassId: 30,
    carPath: 'ferrari296gt3',
    tankLitres: 100,
  };
  const request = { fuelLitres: 60, tyres: 4, repairSeconds: 0 };

  it('adds overhead, fuel and tyres under default rules (2.5 + 24 + 20)', () => {
    const resolved = resolveServiceRule({ ...base, file: emptyFile() });
    expect(resolved).toMatchObject({
      tableRow: 'gt3',
      fuelRateSource: 'table',
      overheadSource: 'generic',
    });
    expect(serviceSeconds(resolved.rule, request)).toBeCloseTo(46.5);
  });

  it('overlaps fuel and tyres under IMSA and DTM', () => {
    const imsa = resolveServiceRule({
      ...base,
      ruleSet: 'imsa',
      file: emptyFile(),
    });
    expect(serviceSeconds(imsa.rule, request)).toBeCloseTo(26.5);
    const dtm = resolveServiceRule({
      ...base,
      ruleSet: 'dtm',
      file: emptyFile(),
    });
    expect(serviceSeconds(dtm.rule, request)).toBeCloseTo(26.5);
  });

  it('runs repairs alongside the rest of the service', () => {
    const { rule } = resolveServiceRule({ ...base, file: emptyFile() });
    const seconds = (repairSeconds: number) =>
      serviceSeconds(rule, { ...request, repairSeconds });
    expect(seconds(10)).toBeCloseTo(46.5);
    expect(seconds(60)).toBeCloseTo(62.5);
  });

  it('adds nothing for a drive-through with no service', () => {
    const resolved = resolveServiceRule({ ...base, file: emptyFile() });
    expect(
      serviceSeconds(resolved.rule, {
        fuelLitres: 0,
        tyres: 0,
        repairSeconds: 0,
      })
    ).toBe(0);
  });

  it('learns the overhead from a fuel-only stop', () => {
    const file = emptyFile();
    // Stopped 9.6 s, fuelling 6.9 s of it: 2.7 s waiting at either end.
    file.service['default:20'] = [
      service({
        tyresChanged: 0,
        fuelAddedLitres: 17,
        fuelSeconds: 6.9,
        serviceSeconds: 8.5,
        stationarySeconds: 9.6,
      }),
    ];
    const resolved = resolveServiceRule({ ...base, file });
    expect(resolved.overheadSource).toBe('learnedCar');
    expect(resolved.rule.overheadSeconds).toBeCloseTo(2.7);
    expect(
      serviceSeconds(resolved.rule, {
        fuelLitres: 17,
        tyres: 0,
        repairSeconds: 0,
      })
    ).toBeCloseTo(9.6);
  });

  it('does not learn a long unexplained wait as overhead', () => {
    const file = emptyFile();
    // 195.9 s stopped with 6.1 s of fuelling, no tyres and no repair reported.
    file.service['default:20'] = [
      service({
        tyresChanged: 0,
        fuelAddedLitres: 15,
        fuelSeconds: 6.1,
        serviceSeconds: 194,
        stationarySeconds: 195.9,
      }),
    ];
    const resolved = resolveServiceRule({ ...base, file });
    expect(resolved.overheadSource).toBe('generic');
    expect(resolved.rule.overheadSeconds).toBeCloseTo(2.5);
  });

  it('does not learn a 7 s unexplained wait as overhead', () => {
    const file = emptyFile();
    file.service['default:20'] = [
      service({ tyresChanged: 0, fuelSeconds: 6, stationarySeconds: 13 }),
    ];
    expect(resolveServiceRule({ ...base, file }).overheadSource).toBe(
      'generic'
    );
  });

  it('learns the overhead from normal stops alongside a long one', () => {
    const file = emptyFile();
    file.service['default:20'] = [
      service({
        at: 1,
        tyresChanged: 0,
        fuelSeconds: 6.1,
        stationarySeconds: 195.9,
      }),
      service({
        at: 2,
        tyresChanged: 0,
        fuelSeconds: 6.9,
        stationarySeconds: 9.6,
      }),
    ];
    const resolved = resolveServiceRule({ ...base, file });
    expect(resolved.overheadSource).toBe('learnedCar');
    expect(resolved.rule.overheadSeconds).toBeCloseTo(2.7);
  });

  it.each([
    ['mandatory', { repairSeconds: 40 }],
    ['optional', { optionalRepairSeconds: 150 }],
  ])(
    'learns neither overhead nor tyre time from a stop with %s repairs',
    (_kind, repair) => {
      const file = emptyFile();
      file.service['default:20'] = [
        service({
          at: 1,
          tyresChanged: 0,
          fuelSeconds: 6,
          stationarySeconds: 14,
          ...repair,
        }),
        service({
          at: 2,
          fuelSeconds: 30,
          stationarySeconds: 60,
          ...repair,
        }),
      ];
      const resolved = resolveServiceRule({ ...base, file });
      expect(resolved.overheadSource).toBe('generic');
      expect(resolved.tyreSource).toBe('table');
      expect(resolved.rule.fourTyreSeconds).toBe(20);
    }
  );

  it('does not learn a long wait after a tyre change as tyre time', () => {
    const file = emptyFile();
    // 20 s table time: 150 s of tyre work is a wait, not a tyre change.
    file.service['default:20'] = [
      service({
        fuelSeconds: 30,
        serviceSeconds: 180,
        stationarySeconds: 182.5,
      }),
    ];
    const resolved = resolveServiceRule({ ...base, file });
    expect(resolved.tyreSource).toBe('table');
    expect(resolved.rule.fourTyreSeconds).toBe(20);
  });

  it('leaves time waited after service ended out of the tyre time', () => {
    const file = emptyFile();
    file.service['default:20'] = [
      service({ fuelSeconds: 30, serviceSeconds: 51, stationarySeconds: 75 }),
    ];
    expect(resolveServiceRule({ ...base, file }).rule.fourTyreSeconds).toBe(21);
  });

  it('learns tyre time net of the overhead when the time stopped is known', () => {
    const file = emptyFile();
    file.service['default:20'] = [
      service({
        at: 1,
        tyresChanged: 0,
        fuelAddedLitres: 20,
        fuelSeconds: 10,
        stationarySeconds: 13,
      }),
      service({
        at: 2,
        fuelAddedLitres: 60,
        fuelSeconds: 30,
        serviceSeconds: 50,
        stationarySeconds: 51,
      }),
    ];
    const resolved = resolveServiceRule({ ...base, file });
    expect(resolved.rule.overheadSeconds).toBeCloseTo(3);
    // 51 stopped, minus 3 overhead, minus 30 fuelling.
    expect(resolved.rule.fourTyreSeconds).toBeCloseTo(18);
  });

  it('learns tyre time from service time on older samples', () => {
    const file = emptyFile();
    file.service['default:20'] = [
      service({ fuelAddedLitres: 60, fuelSeconds: 30, serviceSeconds: 48 }),
    ];
    const resolved = resolveServiceRule({ ...base, file });
    expect(resolved.fuelRateSource).toBe('learnedCar');
    expect(resolved.rule.fuelLitresPerSecond).toBeCloseTo(2);
    expect(resolved.tyreSource).toBe('learnedCar');
    expect(resolved.rule.fourTyreSeconds).toBeCloseTo(18);
    expect(resolved.overheadSource).toBe('generic');
  });

  it('keeps the table tyre time under simultaneous rules when fuel finished last', () => {
    const file = emptyFile();
    file.service['imsa:20'] = [
      service({ ruleSet: 'imsa', fuelSeconds: 24, serviceSeconds: 24.5 }),
    ];
    const resolved = resolveServiceRule({ ...base, ruleSet: 'imsa', file });
    expect(resolved.tyreSource).toBe('table');
    expect(resolved.rule.fourTyreSeconds).toBe(20);
  });

  it('does not learn tyre time from a stop with fuel added but no fuel time', () => {
    const file = emptyFile();
    file.service['default:20'] = [
      service({
        at: 1,
        fuelAddedLitres: 0,
        fuelSeconds: null,
        serviceSeconds: 18,
      }),
      service({ at: 2, fuelSeconds: null, serviceSeconds: 48 }),
    ];
    const resolved = resolveServiceRule({ ...base, file });
    expect(resolved.tyreSource).toBe('learnedCar');
    expect(resolved.rule.fourTyreSeconds).toBeCloseTo(18);
  });

  it('learns tyre time under the overridden sequencing', () => {
    const file = emptyFile();
    file.service['default:20'] = [
      service({ fuelSeconds: 24, serviceSeconds: 25 }),
    ];
    file.overrides['default:20'] = { sequencing: 'simultaneous' };
    const resolved = resolveServiceRule({ ...base, file });
    expect(resolved.rule.sequencing).toBe('simultaneous');
    expect(resolved.tyreSource).toBe('table');
    expect(resolved.rule.fourTyreSeconds).toBe(20);
  });

  it('applies hand-edited overrides last', () => {
    const file = emptyFile();
    file.service['default:20'] = [service()];
    file.overrides['default:20'] = { fourTyreSeconds: 12, overheadSeconds: 1 };
    const resolved = resolveServiceRule({ ...base, file });
    expect(resolved.tyreSource).toBe('override');
    expect(resolved.rule.fourTyreSeconds).toBe(12);
    expect(resolved.overheadSource).toBe('override');
    expect(resolved.rule.overheadSeconds).toBe(1);
  });

  it('uses a generic rule with a wide band for a car not in the table', () => {
    const resolved = resolveServiceRule({
      ...base,
      carPath: 'dallarail15',
      file: emptyFile(),
    });
    expect(resolved.fuelRateSource).toBe('generic');
    const estimate = serviceEstimate(resolved, request);
    // 8 s for a generic rate, plus 1 s for an unlearned overhead.
    expect(estimate.farSeconds - estimate.seconds).toBe(9);
  });
});

describe('liveServiceEstimate', () => {
  // 2.5 L/s, 20 s for four tyres, 2.5 s overhead of which 1 s is the release.
  const resolve = (ruleSet = 'default') =>
    resolveServiceRule({
      ruleSet,
      carId: 20,
      carClassId: 30,
      carPath: 'ferrari296gt3',
      tankLitres: 100,
      file: emptyFile(),
    });
  const live = {
    stationarySeconds: 0,
    active: true,
    done: false,
    exited: false,
    request: { fuelLitres: 60, tyres: 4, repairSeconds: 0 },
    fuelAddedLitres: 0,
    repairLeftSeconds: 0,
    optRepairLeftSeconds: 0,
    tyresLeftSeconds: 20,
  };
  const nothing = { fuelLitres: 0, tyres: 0, repairSeconds: 0 };

  it.each([{ done: true }, { exited: true }])(
    'is exactly the time stopped once %o',
    (state) => {
      const result = liveServiceEstimate(resolve(), {
        ...live,
        ...state,
        stationarySeconds: 31.2,
        optRepairLeftSeconds: 90,
      });
      expect(result).toMatchObject({
        seconds: 31.2,
        nearSeconds: 31.2,
        farSeconds: 31.2,
      });
    }
  );

  it('is the full estimate before service starts, later if it starts late', () => {
    const waiting = { ...live, active: false };
    const resolved = resolve();
    expect(
      liveServiceEstimate(resolved, { ...waiting, stationarySeconds: 1 })
    ).toEqual(serviceEstimate(resolved, live.request));
    // 10 s waiting, 44 s of work and 1 s to release.
    expect(
      liveServiceEstimate(resolved, { ...waiting, stationarySeconds: 10 })
        .seconds
    ).toBeCloseTo(55);
  });

  it('holds the total steady while fuelling to plan', () => {
    const total = (stationarySeconds: number, fuelAddedLitres: number) =>
      liveServiceEstimate(resolve(), {
        ...live,
        stationarySeconds,
        fuelAddedLitres,
      }).seconds;
    expect(total(1.5, 0)).toBeCloseTo(46.5);
    expect(total(11.5, 25)).toBeCloseTo(46.5);
    // Fuelling 4 s behind plan.
    expect(total(15.5, 25)).toBeCloseTo(50.5);
  });

  it('takes the longer of fuel and tyres when the two overlap', () => {
    const result = liveServiceEstimate(resolve('imsa'), {
      ...live,
      stationarySeconds: 4.5,
      request: { fuelLitres: 10, tyres: 4, repairSeconds: 0 },
      fuelAddedLitres: 7.5,
      tyresLeftSeconds: 17,
    });
    expect(result.seconds).toBeCloseTo(22.5);
  });

  it('waits for repairs, but leaves optional ones out of the near bound', () => {
    const repairing = {
      ...live,
      stationarySeconds: 10,
      request: nothing,
      tyresLeftSeconds: 0,
      repairLeftSeconds: 15,
      optRepairLeftSeconds: 90,
    };
    expect(liveServiceEstimate(resolve(), repairing)).toMatchObject({
      nearSeconds: 26,
      seconds: 101,
      farSeconds: 101,
    });
  });

  it('narrows the range as the work runs out', () => {
    const result = liveServiceEstimate(resolve(), {
      ...live,
      stationarySeconds: 25,
      request: { ...nothing, fuelLitres: 60 },
      tyresLeftSeconds: 0,
      fuelAddedLitres: 59,
    });
    expect(result.seconds).toBeCloseTo(26.4);
    expect(result.nearSeconds).toBeCloseTo(26);
    expect(result.farSeconds).toBeCloseTo(26.8);
  });
});

describe('advanceTyres', () => {
  const rule = (sequencing: 'fuelThenTyres' | 'simultaneous') => ({
    fuelLitresPerSecond: 2.5,
    fourTyreSeconds: 20,
    sequencing,
    overheadSeconds: 2.5,
  });
  const run = (
    sequencing: 'fuelThenTyres' | 'simultaneous',
    steps: [at: number, fuelLitres: number, tyres: number, active?: boolean][]
  ) => {
    const clock = newTyreClock();
    return steps.map(([stationarySeconds, fuelLitres, tyres, active = true]) =>
      advanceTyres(clock, rule(sequencing), {
        active,
        stationarySeconds,
        fuelAddedLitres: 0,
        request: { fuelLitres, tyres, repairSeconds: 0 },
      })
    );
  };

  it('waits for fuel, then counts down', () => {
    expect(
      run('fuelThenTyres', [
        [1, 60, 4],
        [20, 60, 4],
        [25, 0, 4],
        [30, 0, 4],
      ])
    ).toEqual([20, 20, 15, 10]);
  });

  it('counts down alongside fuel when the two overlap', () => {
    expect(
      run('simultaneous', [
        [1, 60, 4],
        [11, 60, 4],
      ])
    ).toEqual([20, 10]);
  });

  it('adds tyres requested during service, and starts again for a second one', () => {
    expect(
      run('fuelThenTyres', [
        [1, 0, 2],
        [6, 0, 4],
        [30, 0, 4],
        [31, 0, 4, false],
        [32, 0, 4],
      ])
    ).toEqual([10, 15, 0, 0, 20]);
  });

  it('does not count twice when flags clear one tyre at a time', () => {
    expect(
      run('fuelThenTyres', [
        [1, 0, 4],
        [6, 0, 3],
        [11, 0, 2],
      ])
    ).toEqual([20, 15, 10]);
  });
});

describe('tyreCount', () => {
  it('counts the four tyre bits only', () => {
    expect(tyreCount(0b1111)).toBe(4);
    expect(tyreCount(0b0011)).toBe(2);
    expect(tyreCount(0b1110000)).toBe(0);
  });
});

describe('rejoinOffset', () => {
  it('steps back along the reference lap', () => {
    const lap = referenceLap(90, 100, true);
    // At 0.75 the player is 75 s into the lap; 30 s earlier is 0.375.
    expect(rejoinOffset(0.75, 30, lap, null)).toEqual({
      offsetPct: expect.closeTo(0.375, 3),
      lapsLost: 0,
    });
  });

  it('wraps back across start/finish', () => {
    const lap = referenceLap(90);
    const result = rejoinOffset(0.1, 27, lap, null);
    expect(result?.offsetPct).toBeCloseTo(0.3);
  });

  it('counts whole laps lost on very long stops', () => {
    const result = rejoinOffset(0.5, 200, referenceLap(90), null);
    expect(result?.lapsLost).toBe(2);
    expect(result?.offsetPct).toBeCloseTo(20 / 90);
  });

  it('puts the rejoin point on the player after an exact whole-lap loss', () => {
    const lap = referenceLap(100);
    for (const playerPct of [0.1, 0.3, 0.37, 0.55, 0.77, 0.93]) {
      expect(rejoinOffset(playerPct, 100, lap, null)).toEqual({
        offsetPct: 0,
        lapsLost: 1,
      });
    }
  });

  it('assumes even pace without a reference lap', () => {
    expect(rejoinOffset(0.5, 45, null, 90)).toEqual({
      offsetPct: 0.5,
      lapsLost: 0,
    });
    expect(rejoinOffset(0.5, 45, null, null)).toBeNull();
  });
});

describe('fuelStopNeeded', () => {
  const lap = (
    fuelUsed: number,
    extra: Partial<FuelLapData> = {}
  ): FuelLapData => ({
    lapNumber: 1,
    fuelUsed,
    lapTime: 90,
    isGreenFlag: true,
    isValidForCalc: true,
    isOutLap: false,
    timestamp: 0,
    ...extra,
  });

  it('compares fuel on board with laps left times median usage', () => {
    const laps = [lap(3), lap(3.2), lap(2.8)];
    expect(fuelStopNeeded(20, 10, true, laps)).toBe(true);
    expect(fuelStopNeeded(31, 10, true, laps)).toBe(false);
  });

  it.each([
    ['an out lap', { isOutLap: true }],
    ['an in lap', { isInLap: true }],
    ['a caution lap', { isGreenFlag: false }],
    ['an invalid lap', { isValidForCalc: false }],
  ])('does not count %s as a usable lap', (_, extra) => {
    expect(fuelStopNeeded(31, 10, true, [lap(3), lap(3)])).toBe(false);
    expect(fuelStopNeeded(31, 10, true, [lap(9, extra), lap(3)])).toBeNull();
  });

  it('is unknown without a race estimate or enough laps', () => {
    expect(fuelStopNeeded(20, 10, false, [lap(3), lap(3)])).toBeNull();
    expect(fuelStopNeeded(20, 10, true, [lap(3)])).toBeNull();
  });
});

describe('projectTraffic', () => {
  // Player at 0.5 on an even 100 s lap, rejoining 0.2 of a lap back at 0.3.
  const base = {
    playerPct: 0.5,
    offsetPct: 0.2,
    lossSeconds: 20,
    exitPct: null,
    reference: referenceLap(100),
    fallbackLapSeconds: null,
    playerLapSeconds: 100,
    include: () => true,
  };

  it('matches plain positions when every car runs the player pace', () => {
    const result = projectTraffic({
      ...base,
      carPcts: [0.35, 0.25],
      carLapSeconds: () => 100,
    });
    expect(result).toMatchObject({ ahead: 0, behind: 1 });
    expect(result.aheadGap).toBeCloseTo(5);
    expect(result.behindGap).toBeCloseTo(5);
  });

  it('moves a faster class ahead and drops a slower car behind', () => {
    // 60 s until rejoin. Car 1 at 90 s laps gains 6.7 s and passes the
    // rejoin point; car 2 at 120 s laps loses 10 s.
    const result = projectTraffic({
      ...base,
      lossSeconds: 60,
      carPcts: [0.35, 0.25, 0.32],
      carLapSeconds: (carIdx) => [100, 90, 120][carIdx],
    });
    expect(result.ahead).toBe(1);
    expect(result.aheadGap).toBeCloseTo(1.67, 1);
    expect(result.behind).toBe(2);
    expect(result.behindGap).toBeCloseTo(8, 1);
  });

  it('counts the drive to pit exit as time for other cars to move', () => {
    const near = projectTraffic({
      ...base,
      carPcts: [0.25],
      carLapSeconds: () => 90,
    });
    const far = projectTraffic({
      ...base,
      exitPct: 0.9,
      carPcts: [0.25],
      carLapSeconds: () => 90,
    });
    // 20 s until rejoin keeps the faster car behind; 60 s takes it past.
    expect(near.behind).toBe(0);
    expect(near.behindGap).toBeCloseTo(2.78, 1);
    expect(far.ahead).toBe(0);
    expect(far.aheadGap).toBeCloseTo(1.67, 1);
  });

  it('drives the player to pit exit at its own pace but keeps stop time fixed', () => {
    const rejoin = (playerLapSeconds: number) =>
      projectTraffic({
        ...base,
        exitPct: 0.6,
        playerLapSeconds,
        carPcts: [0.29],
        carLapSeconds: () => 100,
      });
    const onReference = rejoin(100);
    expect(onReference.behind).toBe(0);
    expect(onReference.behindGap).toBeCloseTo(1);
    const slowerPlayer = rejoin(120);
    expect(slowerPlayer.ahead).toBe(0);
    expect(slowerPlayer.aheadGap).toBeCloseTo(1);
  });

  it('moves a car at the player pace against the reference rejoin point', () => {
    const result = projectTraffic({
      ...base,
      playerLapSeconds: 120,
      carPcts: [0.29],
      carLapSeconds: () => 120,
    });
    expect(result.behind).toBe(0);
    expect(result.behindGap).toBeCloseTo(1 + 20 / 6);
  });

  it('measures on the fallback lap that placed the rejoin point', () => {
    const result = projectTraffic({
      ...base,
      reference: null,
      fallbackLapSeconds: 100,
      playerLapSeconds: 120,
      exitPct: 0.6,
      carPcts: [0.27],
      carLapSeconds: () => 100,
    });
    expect(result.ahead).toBeNull();
    expect(result.behind).toBe(0);
    expect(result.behindGap).toBeCloseTo(1);
  });

  it('drops a car in the pits back by the time it has still to lose', () => {
    const result = projectTraffic({
      ...base,
      carPcts: [0.35, 0.36],
      carLapSeconds: () => 100,
      carLossSeconds: (carIdx) => (carIdx === 0 ? 12 : 0),
    });
    expect(result).toMatchObject({ ahead: 1, behind: 0 });
    expect(result.aheadGap).toBeCloseTo(6);
    expect(result.behindGap).toBeCloseTo(7);
  });

  it('uses the player pace for a car with no lap time', () => {
    const result = projectTraffic({
      ...base,
      lossSeconds: 60,
      carPcts: [0.25],
      carLapSeconds: () => 0,
    });
    expect(result.behind).toBe(0);
    expect(result.behindGap).toBeCloseTo(5);
  });
});
