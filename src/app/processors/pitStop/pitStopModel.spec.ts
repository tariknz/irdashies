import { assert, describe, expect, it } from 'vitest';
import type {
  FuelLapData,
  PitServiceSample,
  PitStopModelFile,
  PitTransitSample,
  ReferenceLap,
} from '@irdashies/types';
import { PitObserver, type ObserverField } from './observer';
import {
  adjustModelApproach,
  advanceTyres,
  newTyreClock,
  liveServiceEstimate,
  fuelStopNeeded,
  median,
  modelLaneLoss,
  pctAtTime,
  projectTraffic,
  rejoinOffset,
  rejoinSplitSeconds,
  resolveLaneLoss,
  resolveServiceRule,
  serviceEstimate,
  serviceSeconds,
  spanSeconds,
  timeAtPct,
  tyreCount,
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

describe('reference lap lookups', () => {
  const lap = referenceLap(90, 100, true);

  it('reads time at a position, slow half first', () => {
    expect(timeAtPct(lap, 0.25)).toBeCloseTo(30);
    expect(timeAtPct(lap, 0.75)).toBeCloseTo(75);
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

  it('learns each transition independently at the same speed and preserves the measured total', () => {
    const file = emptyFile();
    file.transit['10:20'] = [
      transit({ source: 'player', approachSeconds: -0.5, mergeSeconds: 1 }),
      transit({ source: 'player', approachSeconds: -0.1 }),
      transit({ source: 'player', mergeSeconds: 2 }),
      transit({ source: 'player', mergeSeconds: 9, pitSpeedLimitKph: 80 }),
      transit({ source: 'player', approachSeconds: 9, stationarySeconds: 0 }),
      transit({ source: 'opponent', mergeSeconds: 9 }),
    ];
    expect(resolveLaneLoss({ ...base, file })).toMatchObject({
      seconds: 20,
      approachSeconds: -0.3,
      mergeSeconds: 1.5,
    });
  });

  it('prefers samples for the same track and car', () => {
    const file = emptyFile();
    file.transit['10:20'] = [
      transit({ source: 'player', windowSeconds: 59 }),
      transit({ source: 'player', at: 2, windowSeconds: 61 }),
    ];
    file.transit['10:21'] = [
      transit({ source: 'player', carId: 21, windowSeconds: 80 }),
    ];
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

  it('prefers a player stop in another car of the class over AI in the same car', () => {
    const file = emptyFile();
    file.transit['10:20'] = [transit(), transit({ at: 2 })];
    file.transit['10:21'] = [
      transit({ source: 'player', carId: 21, windowSeconds: 62 }),
    ];
    expect(resolveLaneLoss({ ...base, file })).toMatchObject({
      seconds: 22,
      source: 'learnedClass',
    });
    expect(resolveLaneLoss({ ...base, file, carClassId: 99 })?.source).toBe(
      'model'
    );
  });

  it('limits the influence of a field of slower AI and widens the band without geometry', () => {
    const file = emptyFile();
    const input = { ...base, file };
    file.transit['10:20'] = [1, 2, 3].map((at) =>
      transit({ at, windowSeconds: 84.5 })
    );
    expect(resolveLaneLoss(input)).toEqual(modelLaneLoss(input));
    expect(resolveLaneLoss({ ...input, entryPct: null })).toMatchObject({
      seconds: 44.5,
      nearSeconds: 39.5,
      farSeconds: 49.5,
      source: 'otherCars',
    });
    file.transit['10:20'] = [1, 2].map((at) =>
      transit({ at, windowSeconds: 79.5 })
    );
    const model = modelLaneLoss(input);
    assert(model);
    expect(resolveLaneLoss(input)?.seconds).toBeCloseTo(
      (model.seconds + 39.5) / 2
    );
  });

  it('skips a drive-through already in storage', () => {
    const file = emptyFile();
    file.transit['10:20'] = [
      transit({ source: 'player', stationarySeconds: 0 }),
    ];
    expect(resolveLaneLoss({ ...base, file })?.source).toBe('model');
  });

  it('keeps the geometry estimate after a lone Watkins Glen warmup stop', () => {
    const file = emptyFile();
    const warmup = transit({
      carId: 21,
      referenceSeconds: null,
      windowSeconds: 98.1583,
      stationarySeconds: 41.6833,
      windowStartPct: 0.89773,
      windowEndPct: 0.13339,
      entryPct: 0.953215,
      exitPct: 0.040918,
      pitSpeedLimitKph: 64.37,
    });
    file.transit['10:21'] = [warmup];
    const input = {
      ...base,
      file,
      reference: referenceLap(107.34),
      trackLengthMetres: 5407,
      pitSpeedLimitKph: warmup.pitSpeedLimitKph,
      entryPct: warmup.entryPct,
      exitPct: warmup.exitPct,
    };
    expect(resolveLaneLoss(input)).toEqual(modelLaneLoss(input));
    // Never fill an opponent's missing reference with the player's pace,
    // even if we have enough such stops to form a median.
    file.transit['10:21'].push({ ...warmup, at: 2 }, { ...warmup, at: 3 });
    expect(resolveLaneLoss(input)?.source).toBe('model');
  });

  it('keeps a consensus estimate ahead of opponent observations', () => {
    const file = emptyFile();
    const input = { ...base, file, catalogue: { seconds: 23, spread: 2 } };
    file.transit['10:20'] = [transit()];
    expect(resolveLaneLoss(input)?.source).toBe('consensus');
    file.transit['10:20'].push(transit({ at: 2, windowSeconds: 76 }));
    expect(resolveLaneLoss({ ...base, file })?.source).toBe('model');
    file.transit['10:20'].push(transit({ at: 3, windowSeconds: 61 }));
    expect(resolveLaneLoss(input)).toMatchObject({
      source: 'consensus',
      seconds: 23,
    });
  });

  it('uses the median of the five newest samples, so one bad stop does not skew it', () => {
    const file = emptyFile();
    file.transit['10:20'] = [
      transit({ source: 'player', at: 1, windowSeconds: 200 }),
      transit({ source: 'player', at: 2, windowSeconds: 60 }),
      transit({ source: 'player', at: 3, windowSeconds: 61 }),
      transit({ source: 'player', at: 4, windowSeconds: 59 }),
      transit({ source: 'player', at: 5, windowSeconds: 90 }),
      transit({ source: 'player', at: 6, windowSeconds: 60 }),
    ];
    expect(resolveLaneLoss({ ...base, file })?.seconds).toBe(20);
  });

  it('does not learn from long stops, where the car is usually damaged', () => {
    const file = emptyFile();
    file.transit['10:20'] = [
      transit({ source: 'player', at: 1, windowSeconds: 60 }),
      transit({ source: 'player', at: 2, windowSeconds: 60 }),
      transit({
        source: 'player',
        at: 3,
        windowSeconds: 466,
        stationarySeconds: 417,
      }),
    ];
    const result = resolveLaneLoss({ ...base, file });
    expect(result?.seconds).toBe(20);
    expect(result?.farSeconds).toBe(21);
  });

  it('fills a missing player reference time from the current reference lap', () => {
    const file = emptyFile();
    file.transit['10:20'] = [
      transit({ source: 'player', referenceSeconds: null }),
    ];
    // 0.88 to 0.08 is 0.2 of a 90 s lap at even pace.
    expect(resolveLaneLoss({ ...base, file })?.seconds).toBeCloseTo(17);
  });

  it('keeps an older measured sample when newer ones cannot be measured yet', () => {
    const file = emptyFile();
    file.transit['10:20'] = [
      transit({ at: 1, source: 'player', windowSeconds: 60 }),
      ...[2, 3, 4, 5, 6].map((at) =>
        transit({
          at,
          source: 'player',
          windowSeconds: 70,
          referenceSeconds: null,
        })
      ),
    ];
    expect(resolveLaneLoss({ ...base, file, reference: null })).toMatchObject({
      seconds: 20,
      source: 'learnedCar',
    });
    expect(resolveLaneLoss({ ...base, file })?.seconds).toBeCloseTo(27);
  });

  it('prefers local measurements at the current limit, then a consensus estimate', () => {
    const file = emptyFile();
    file.transit['10:20'] = [transit({ source: 'player' })];
    const input = { ...base, file, catalogue: { seconds: 23, spread: 2 } };
    expect(resolveLaneLoss(input)?.source).toBe('learnedCar');
    expect(resolveLaneLoss({ ...input, pitSpeedLimitKph: 80 })).toMatchObject({
      source: 'consensus',
      nearSeconds: 21,
      farSeconds: 25,
    });
  });
  it('ranks local learning and applicable consensus above seeded timings', () => {
    const file = emptyFile();
    const input = {
      ...base,
      file,
      reference: null,
      nominalLapSeconds: 90,
      raceKind: 'official' as const,
      baseline: { seconds: 21, spread: 4 },
      catalogueObserved: { seconds: 25, spread: 2 },
    };
    expect(resolveLaneLoss(input)).toMatchObject({
      source: 'observed',
      seconds: 25,
      nearSeconds: 22,
      farSeconds: 28,
    });
    expect(resolveLaneLoss({ ...input, raceKind: 'ai' })).toEqual(
      modelLaneLoss(input)
    );
    expect(
      resolveLaneLoss({ ...input, catalogue: { seconds: 23, spread: 2 } })
        ?.source
    ).toBe('consensus');
    file.transit['10:20'] = [transit({ source: 'player' })];
    expect(resolveLaneLoss(input)?.source).toBe('learnedCar');
  });

  it('prefers geometry with either nominal pace or a reference lap to a seed', () => {
    const input = {
      ...base,
      file: emptyFile(),
      baseline: { seconds: 33, spread: 3.5 },
    };
    const cold = { ...input, reference: null, nominalLapSeconds: 100 };
    expect(resolveLaneLoss(cold)?.source).toBe('model');
    expect(resolveLaneLoss(cold)).toEqual(modelLaneLoss(cold));
    expect(resolveLaneLoss(input)).toEqual(modelLaneLoss(input));
  });

  it('falls back to the seed and its uncertainty without pace or usable markers', () => {
    const input = {
      ...base,
      file: emptyFile(),
      baseline: { seconds: 33, spread: 3.5 },
    };
    expect(resolveLaneLoss({ ...input, reference: null })).toMatchObject({
      source: 'baseline',
      seconds: 33,
      nearSeconds: 29.5,
      farSeconds: 36.5,
    });
    expect(resolveLaneLoss({ ...input, entryPct: null })?.source).toBe(
      'baseline'
    );
    expect(resolveLaneLoss({ ...input, exitPct: input.entryPct })?.source).toBe(
      'baseline'
    );
  });
  it('models the loss when nothing has been learned', () => {
    const result = resolveLaneLoss({ ...base, file: emptyFile() });
    // 45 s on the limiter minus 13.5 s racing, plus braking, box and exit.
    expect(result).toMatchObject({ source: 'model' });
    expect(result?.seconds).toBeCloseTo(36.89);
  });

  it('allows less time to accelerate when the racing line slows after the exit', () => {
    const input = {
      ...base,
      file: emptyFile(),
      reference: referenceLap(90, 100, true),
    };
    // Two equal-length lanes on different halves of the same circuit.
    const lossBeyondLimiter = (entryPct: number, exitPct: number) => {
      const lane = modelLaneLoss({ ...input, entryPct, exitPct });
      const racing = spanSeconds(input.reference, entryPct, exitPct);
      assert(lane?.brakingSeconds !== undefined && racing !== null);
      return lane.seconds - lane.brakingSeconds - 45 + racing;
    };
    expect(lossBeyondLimiter(0.1, 0.25)).toBeLessThan(
      lossBeyondLimiter(0.6, 0.75)
    );
  });

  it('replaces braking progressively, including a faster pit approach across the line', () => {
    const lane = modelLaneLoss({
      ...base,
      file: emptyFile(),
      entryPct: 0.01,
      exitPct: 0.16,
    });
    assert(lane?.brakingSeconds !== undefined);
    expect(adjustModelApproach(lane, 1, 150)).toBe(lane);
    expect(adjustModelApproach(lane, 1, 50).seconds).toBeCloseTo(
      lane.seconds + 1 - lane.brakingSeconds / 2
    );
    const atLine = adjustModelApproach(lane, -0.6, 0);
    expect(atLine.seconds).toBeCloseTo(
      lane.seconds - lane.brakingSeconds - 0.6
    );
    expect(atLine.farSeconds - atLine.nearSeconds).toBeCloseTo(10);
    const learned = {
      seconds: 15,
      nearSeconds: 14,
      farSeconds: 16,
      source: 'learnedCar' as const,
    };
    expect(adjustModelApproach(learned, 2, 0)).toBe(learned);
  });

  it('uses pit speed and nominal pace when there is no track reference', () => {
    const input = {
      ...base,
      file: emptyFile(),
      reference: null,
      nominalLapSeconds: 90,
    };
    expect(modelLaneLoss(input)?.seconds).toBeCloseTo(36.89);
    expect(
      modelLaneLoss({ ...input, pitSpeedLimitKph: 80 })?.seconds
    ).toBeLessThan(30);
    expect(modelLaneLoss({ ...input, nominalLapSeconds: 0 })).toBeNull();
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

  it('overlaps repairs with the service', () => {
    const resolved = resolveServiceRule({ ...base, file: emptyFile() });
    expect(
      serviceSeconds(resolved.rule, { ...request, repairSeconds: 10 })
    ).toBeCloseTo(46.5);
    expect(
      serviceSeconds(resolved.rule, { ...request, repairSeconds: 60 })
    ).toBeCloseTo(62.5);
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

  it.each([{}, { repairSeconds: 192 }, { fastRepair: true }])(
    'excludes old repair and abnormal delays while retaining fuel flow %j',
    (flags) => {
      const file = emptyFile();
      file.service['default:20'] = [
        service({
          tyresChanged: 0,
          stationarySeconds: Object.keys(flags).length ? 8.6 : 195.9,
          fuelAddedLitres: 15,
          fuelSeconds: 6.1,
          ...flags,
        }),
      ];
      expect(resolveServiceRule({ ...base, file })).toMatchObject({
        overheadSource: 'generic',
        fuelRateSource: 'learnedCar',
      });
    }
  );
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

  it('ignores long waits and optional repairs in saved timing samples', () => {
    const file = emptyFile();
    file.service['default:20'] = [
      service({ tyresChanged: 0, fuelSeconds: 10, stationarySeconds: 17 }),
      service({
        tyresChanged: 0,
        fuelSeconds: 10,
        stationarySeconds: 13,
        optionalRepairSeconds: 5,
      }),
      service({
        tyresChanged: 15,
        fuelSeconds: 10,
        stationarySeconds: 150,
        serviceSeconds: 30,
      }),
    ];
    const resolved = resolveServiceRule({ ...base, file });
    expect(resolved.overheadSource).toBe('generic');
    expect(resolved.rule.fourTyreSeconds).toBeCloseTo(20);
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

  it('offers early departure only while optional repairs are the last job', () => {
    const repair = {
      ...live,
      request: nothing,
      stationarySeconds: 15,
      optRepairLeftSeconds: 106,
      tyresLeftSeconds: 0,
    };
    expect(liveServiceEstimate(resolve(), repair)).toMatchObject({
      seconds: 122,
      leaveNowSeconds: 16,
    });
    for (const change of [
      { repairLeftSeconds: 1 },
      { tyresLeftSeconds: 1 },
      { active: false },
      { done: true },
      { exited: true },
      { optRepairLeftSeconds: 0 },
    ]) {
      expect(
        liveServiceEstimate(resolve(), { ...repair, ...change }).leaveNowSeconds
      ).toBeUndefined();
    }
  });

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

  it('scales fuel uncertainty by the litres left once service starts', () => {
    const resolved = { ...resolve(), fuelBaselineSpread: 0.4 };
    const request = { ...nothing, fuelLitres: 80 };
    const stop = {
      ...live,
      request,
      stationarySeconds: 30,
      tyresLeftSeconds: 0,
      fuelAddedLitres: 70,
    };
    const estimate = liveServiceEstimate(resolved, stop);
    expect(estimate.seconds).toBeCloseTo(35);
    expect(estimate.nearSeconds).toBeCloseTo(34.6);
    expect(estimate.farSeconds).toBeCloseTo(35.4);
    expect(
      liveServiceEstimate(resolved, {
        ...stop,
        active: false,
        stationarySeconds: 0,
      })
    ).toEqual(serviceEstimate(resolved, request));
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

  it('matches the Brands Hatch partial set and charges setup only once', () => {
    const sequential = { ...rule('fuelThenTyres'), fourTyreSeconds: 40 };
    const clock = newTyreClock();
    const update = (tyres: number) =>
      advanceTyres(clock, sequential, {
        stationarySeconds: 0,
        active: true,
        fuelAddedLitres: 0,
        request: { fuelLitres: 0, tyres, repairSeconds: 0 },
      });
    expect(update(0)).toBe(0);
    expect(update(2)).toBe(23);
    expect(update(4)).toBe(40);
    expect(update(0)).toBe(40);
    expect(run('simultaneous', [[0, 0, 2]])).toEqual([10]);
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
    ).toEqual([11.5, 15, 0, 0, 20]);
  });

  it('keeps tyre work in progress when flags clear early at Road Atlanta', () => {
    expect(
      run('simultaneous', [
        [0, 15, 4],
        [1, 15, 3],
        [3, 15, 2],
        [12, 0, 0],
        [18, 0, 0],
      ])
    ).toEqual([20, 19, 17, 8, 2]);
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

describe('rejoinSplitSeconds', () => {
  it('uses only the part of a split correction supported by both laps', () => {
    expect(rejoinSplitSeconds(40, 100, 100, 62, 39)).toBe(39);
    expect(rejoinSplitSeconds(40, 100, 100, 58, 43)).toBe(42);
    expect(rejoinSplitSeconds(40, 100, 100, 62, 41)).toBeNull();
    expect(rejoinSplitSeconds(40, 100, 100, 62, null)).toBe(38);
    expect(rejoinSplitSeconds(40, 100, 100, 58, null)).toBeNull();
  });

  it('rejects a changed pace, a disrupted split and timing noise', () => {
    expect(rejoinSplitSeconds(40, 100, 110, 72, 38)).toBeNull();
    expect(rejoinSplitSeconds(40, 100, 100, 70, 30)).toBeNull();
    expect(rejoinSplitSeconds(40, 100, 100, 60.1, 39)).toBeNull();
  });
});

describe('PitObserver', () => {
  it('keeps the entry forecast separate from later stops in the same pit cycle', () => {
    // Reduced Road America lap 12. Five rivals follow the leader into
    // the lane over 27 seconds. Only completed stops can inform the forecast.
    const observer = new PitObserver();
    const pcts = [0.954, 0.93, 0.85, 0.78, 0.75, 0.73];
    const field: ObserverField = {
      race: { playerIdx: 5, completed: pcts.map(() => 11), classOf: () => 1 },
      pcts,
      onPitRoad: pcts.map(() => false),
      laps: new Map(pcts.map((_, i) => [i, referenceLap(123)])),
    };
    for (const i of [3, 4]) {
      observer.enter(field, i, 10, 1);
      const stop = observer.finish(field, i, 1, 2, 42.6, 0.132);
      expect(stop?.predictedClass).toBeUndefined();
      expect(stop?.revisedClass).toBeUndefined();
    }
    const onPitRoad = pcts.map((_, i) => i === 0);
    observer.enter({ ...field, onPitRoad }, 0, 12, 1);
    for (let i = 1; i < pcts.length; i++) {
      onPitRoad[i] = true;
      observer.committed(i, 1, (car) => onPitRoad[car]);
    }
    onPitRoad[0] = false;
    const exit = {
      ...field,
      onPitRoad,
      pcts: [0.132, 0.05, 0.02, 0.01, 0.005, 0.001],
      race: { ...field.race, completed: pcts.map(() => 12) },
    };
    expect(observer.finish(exit, 0, 1, 2, 42.9, 0.132)).toMatchObject({
      classBefore: 1,
      predictedClass: 6,
      revisedClass: 1,
      classAfter: 1,
    });
    // Ignore a different class, duplicate events and commitments after exit.
    observer.enter(
      { ...field, onPitRoad: [true, false, false, false, false, false] },
      0,
      13,
      1
    );
    observer.committed(1, 2, () => true);
    observer.committed(2, 1, () => true);
    observer.committed(2, 1, () => true);
    observer.committed(3, 1, () => false);
    expect(observer.finish(exit, 0, 1, 2, 42.9, 0.132)).toMatchObject({
      predictedClass: 6,
      revisedClass: 5,
    });
    // The same field with rivals already committed at entry holds P1.
    observer.enter({ ...field, onPitRoad }, 0, 14, 1);
    expect(observer.finish(exit, 0, 1, 2, 42.9, 0.132)?.predictedClass).toBe(1);
    observer.reset();
    observer.enter(field, 0, 15, 1);
    expect(
      observer.finish(exit, 0, 1, 2, 42.9, 0.132)?.revisedClass
    ).toBeUndefined();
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

  it('uses a close rival’s split in both class and physical order, only before entry', () => {
    const cars = {
      ...base,
      exitPct: 0.7,
      race: {
        playerIdx: 0,
        completed: [3, 3, 3, 3],
        classOf: (i: number) => (i === 3 ? 20 : 10),
      },
      carPcts: [0.5, 0.29, 0.1, 0.28],
      carLapSeconds: () => 100,
      entryGaps: new Float64Array(4),
    };
    const calls: number[] = [];
    const segmentSeconds = (i: number, _end: number, expected: number) => {
      calls.push(i);
      return expected - 2;
    };
    const forecast = projectTraffic({ ...cars, segmentSeconds });
    expect(forecast).toMatchObject({
      ahead: 1,
      position: { classAfter: 2, overallAfter: 2 },
      classTraffic: { ahead: 1 },
    });
    expect(cars.entryGaps[1]).toBeCloseTo(1);
    expect(Number.isNaN(cars.entryGaps[3])).toBe(true);
    const live = projectTraffic({
      ...cars,
      segmentSeconds,
      inStop: true,
      tieSeconds: 1,
      previous: forecast,
    });
    expect(live.classTraffic?.ahead).toBe(1);
    const changed = projectTraffic({
      ...cars,
      segmentSeconds,
      inStop: true,
      tieSeconds: 1,
      previous: live,
      lossSeconds: 10,
      offsetPct: 0.1,
    });
    expect(changed.classTraffic?.behindGap).toBeCloseTo(11);
    expect(calls).toEqual([1]);
  });

  it('retains a third car’s side during a close call and releases it at the measurement point', () => {
    const field = {
      ...base,
      race: { playerIdx: 0, completed: [3, 3, 3, 3], classOf: () => 10 },
      exitPct: 0.7,
      carPcts: [0.5, 0.301, 0.299, 0.306],
      carLapSeconds: () => 100,
      entryGaps: new Float64Array(4),
    };
    const previous = projectTraffic(field);
    expect(previous.position?.classAfter).toBe(3);
    const live = {
      ...field,
      previous,
      inStop: true,
      carPcts: [0.5, 0.301, 0.299, 0.293],
    };
    expect(
      projectTraffic({ ...live, tieSeconds: 1 }).position?.classAfter
    ).toBe(3);
    expect(
      projectTraffic({ ...live, tieSeconds: 0 }).position?.classAfter
    ).toBe(2);
    projectTraffic({ ...field, include: (i) => i !== 3 });
    expect(Number.isNaN(field.entryGaps[3])).toBe(true);
  });

  it.each([false, true])(
    'keeps a distant pack in running order across the line (reversed indices: %s)',
    (reverse) => {
      const close = reverse ? 2 : 1;
      const field = {
        ...base,
        playerPct: 0.95,
        race: { playerIdx: 0, completed: [4, 5, 5], classOf: () => 1 },
        carPcts: reverse ? [0.95, 0.104, 0.1] : [0.95, 0.1, 0.104],
        carLapSeconds: (idx: number) => (idx === close ? 100 : 104),
      };
      const forecast = projectTraffic(field);
      expect(forecast.classTraffic?.ahead).toBe(close);
      expect(forecast.classTraffic?.aheadGap).toBeCloseTo(35);
      expect(forecast.position?.classAfter).toBe(3);
      expect(
        projectTraffic({
          ...field,
          carLapSeconds: (i) => (i === close ? 100 : 115),
        }).classTraffic?.ahead
      ).not.toBe(close);
      expect(
        projectTraffic({
          ...field,
          carPcts: [0.95, 0.104, 0.1],
          lossSeconds: 0,
          offsetPct: 0,
        }).classTraffic?.ahead
      ).toBe(2);
    }
  );

  it('keeps the leader of a trailing pack unless that car is in the pits', () => {
    const field = {
      ...base,
      race: { playerIdx: 0, completed: [2, 2, 2], classOf: () => 1 },
      carPcts: [0.5, 0.15, 0.146],
      carLapSeconds: (i: number) => (i === 1 ? 100 : 96),
    };
    expect(projectTraffic(field).classTraffic).toMatchObject({ behind: 1 });
    expect(
      projectTraffic({
        ...field,
        include: (i) => i !== 1,
        pitLossSeconds: () => 0.2,
      }).classTraffic?.behind
    ).toBe(2);
  });

  it('keeps a marginal pass tied during a stop, then reports the true order as the band closes', () => {
    const input = {
      ...base,
      race: {
        playerIdx: 0,
        completed: [3, 3, 3],
        classOf: (idx: number) => (idx === 2 ? 20 : 10),
      },
      carLapSeconds: () => 100,
      carPcts: [0.5, 0.297, 0.299],
    };
    const previous = projectTraffic(input);
    expect(previous.behind).toBe(2);
    expect(previous.classTraffic?.behind).toBe(1);
    const close = { ...input, previous, carPcts: [0.5, 0.302, 0.29] };
    expect(projectTraffic({ ...close, tieSeconds: 0.5 })).toMatchObject({
      behind: 1,
      behindGap: 0,
      ahead: null,
      classTraffic: { behind: 1, behindGap: 0, ahead: null },
      position: { classAfter: 1, overallAfter: 1 },
    });
    for (const tieSeconds of [0.1, 0]) {
      expect(projectTraffic({ ...close, tieSeconds })).toMatchObject({
        ahead: 1,
        classTraffic: { ahead: 1 },
        position: { classAfter: 2, overallAfter: 2 },
      });
    }
    expect(
      projectTraffic({ ...close, tieSeconds: 1, carPcts: [0.5, 0.32, 0.29] })
        .ahead
    ).toBe(1);
  });

  it('breaks equivalent displayed gaps in favour of the last neighbour only during a stop', () => {
    const input = {
      ...base,
      carPcts: [0.3161, 0.3162],
      carLapSeconds: () => 100,
    };
    const previous = projectTraffic({ ...input, carPcts: [0.317, 0.3162] });
    expect(projectTraffic({ ...input, previous }).ahead).toBe(0);
    expect(projectTraffic({ ...input, previous, tieSeconds: 1 }).ahead).toBe(1);
    expect(
      projectTraffic({
        ...input,
        previous,
        tieSeconds: 1,
        carPcts: [0.314, 0.3162],
      }).ahead
    ).toBe(0);
  });

  it('accounts for a rival’s remaining pit loss in track gaps and class position together', () => {
    const forecast = (seconds: number | null, released = true) =>
      projectTraffic({
        ...base,
        carPcts: [0.5, 0.4],
        carLapSeconds: () => 100,
        race: { playerIdx: 0, completed: [3, 3], classOf: () => 10 },
        include: () => false,
        pitLossSeconds: () => seconds,
        pitNeighbour: () => released,
      });
    expect(forecast(5)).toMatchObject({
      ahead: 1,
      position: { classAfter: 2, overallAfter: 2 },
      classTraffic: { ahead: 1 },
    });
    expect(forecast(5, false)).toMatchObject({
      ahead: null,
      behind: null,
      position: { classAfter: 2, overallAfter: 2 },
      classTraffic: { ahead: null, behind: null },
    });
    expect(forecast(15)).toMatchObject({
      behind: 1,
      position: { classAfter: 1 },
      classTraffic: { behind: 1 },
    });
    expect(forecast(15).behindGap).toBeCloseTo(5);
    expect(forecast(60).behindGap).toBeCloseTo(10);
    expect(forecast(null)).toMatchObject({
      ahead: null,
      behind: null,
      position: { classAfter: 1 },
    });
  });

  it('keeps track neighbours distinct from class and overall race order across the line', () => {
    const race = {
      playerIdx: 0,
      completed: [5, 4, 5, 5, 5, 6, 4],
      classOf: (i: number) => (i === 3 ? 20 : 10),
    };
    const input = {
      ...base,
      playerPct: 0.1,
      carPcts: [0.1, 0.95, 0.08, 0.06, 0.3, 0.04, 0.03],
      carLapSeconds: () => 100,
      race,
    };
    // The car at 0.95 is just behind on the previous lap. Car 6 is a full lap back.
    expect(projectTraffic(input).position).toEqual({
      classBefore: 3,
      classAfter: 5,
      overallBefore: 3,
      overallAfter: 6,
    });
    expect(
      projectTraffic({ ...input, lossSeconds: 120 }).position?.classAfter
    ).toBe(6);
    expect(
      projectTraffic({ ...input, race: undefined }).position
    ).toBeUndefined();
  });

  it('allows a gain when a slower car ahead loses more than the stop on the way to pit exit', () => {
    const result = projectTraffic({
      ...base,
      exitPct: 0.95,
      lossSeconds: 5,
      offsetPct: 0.05,
      carPcts: [0.5, 0.55],
      carLapSeconds: () => 150,
      race: { playerIdx: 0, completed: [2, 2], classOf: () => 10 },
    });
    expect(result.position).toEqual({
      classBefore: 2,
      classAfter: 1,
      overallBefore: 2,
      overallAfter: 1,
    });
  });

  it('finds the next class rivals beyond closer prototypes in one projection', () => {
    const result = projectTraffic({
      ...base,
      race: {
        playerIdx: 0,
        completed: [2, 2, 2, 2, 2],
        classOf: (i) => (i === 1 || i === 2 ? 20 : 10),
      },
      carPcts: [0.5, 0.31, 0.29, 0.38, 0.26],
      carLapSeconds: () => 100,
    });
    expect(result).toMatchObject({
      ahead: 1,
      behind: 2,
      classTraffic: { ahead: 3, behind: 4 },
      position: { classAfter: 2, overallAfter: 3 },
    });
    expect(result.classTraffic?.aheadGap).toBeCloseTo(8);
    expect(result.classTraffic?.behindGap).toBeCloseTo(4);
  });

  it('never puts the class leader behind a last-place rejoin because of a lap wrap', () => {
    const input = {
      ...base,
      carPcts: [0.5, 0.29, 0.42, 0.28],
      carLapSeconds: () => 100,
      sameClass: (i: number) => i !== 3,
      include: (i: number) => i !== 0,
    };
    const result = projectTraffic({
      ...input,
      race: {
        playerIdx: 0,
        completed: [4, 5, 4, 4],
        classOf: (i) => (i === 3 ? 20 : 10),
      },
    });
    expect(result).toMatchObject({
      behind: 1,
      classTraffic: { ahead: 2, behind: null, behindGap: null },
    });
    expect(projectTraffic(input).classTraffic).toMatchObject({
      ahead: 2,
      behind: 1,
    });
  });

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

  it('keeps the map and race order on the same fallback lap when clean pace differs', () => {
    // A 100 s coordinate lap places the marker at 0.30. The player takes
    // 12 s to reach 0.60, so the 100 s rival gains 2 s on approach.
    const fallbackLapSeconds = 100;
    const offset = rejoinOffset(0.5, 20, null, fallbackLapSeconds);
    if (!offset) throw new Error('Expected a fallback rejoin point');
    const result = projectTraffic({
      ...base,
      reference: null,
      fallbackLapSeconds,
      offsetPct: offset.offsetPct,
      exitPct: 0.6,
      playerLapSeconds: 120,
      carPcts: [0.5, 0.27],
      carLapSeconds: () => 100,
      race: { playerIdx: 0, completed: [4, 4], classOf: () => 10 },
    });
    expect(result.ahead).toBeNull();
    expect(result.behind).toBe(1);
    expect(result.behindGap).toBeCloseTo(1);
    expect(result.classTraffic?.behind).toBe(1);
    expect(result.classTraffic?.behindGap).toBeCloseTo(1);
    expect(result.position?.classAfter).toBe(1);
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
