import { parseCatalogue } from '../../../shared/pitTimingCatalogue';
import { it, expect } from 'vitest';
import {
  resolveServiceRule,
  serviceSeconds,
  serviceEstimate,
} from './pitStopModel';
import {
  summarizeTiming,
  summarizeObservations,
  catalogueLane,
  catalogueService,
  timingKey,
} from './pitTimingCatalogue';
import type { PitStopModelFile, PitServiceSample } from '@irdashies/types';

it('shares only measured player transits with a known reference and a stop', () => {
  const sample = {
    source: 'player',
    trackId: 127,
    carClassId: 5,
    pitSpeedLimitKph: 72.42,
    windowSeconds: 50,
    stationarySeconds: 10,
    referenceSeconds: 17,
  };
  const transit = {
    key: [
      sample,
      { ...sample, carClassId: 0, carId: 173 },
      { ...sample, source: 'opponent' },
      { ...sample, stationarySeconds: 0 },
      { ...sample, referenceSeconds: null },
    ],
  };
  const file = { transit, service: {} } as unknown as PitStopModelFile;
  expect(summarizeTiming(file)).toEqual({
    '127:5:724': { seconds: 23, count: 1 },
    '127:car-173:724': { seconds: 23, count: 1 },
  });
});
it('summarizes approach and merge separately from the lane loss', () => {
  const m = model();
  const sample = {
    source: 'player',
    trackId: 127,
    carClassId: 5,
    pitSpeedLimitKph: 72.42,
    windowSeconds: 50,
    stationarySeconds: 10,
    referenceSeconds: 17,
    approachSeconds: -0.25,
    mergeSeconds: 1.75,
  };
  m.transit['127:173'] = [
    sample,
    { ...sample, source: 'opponent', mergeSeconds: 8 },
  ] as PitStopModelFile['transit'][string];
  const timings = summarizeTiming(m);
  expect(timings['approach:127:5:724']).toEqual({ seconds: -0.25, count: 1 });
  expect(timings['merge:127:5:724']).toEqual({ seconds: 1.75, count: 1 });
  expect(timings['127:5:724']).toEqual({ seconds: 23, count: 1 });
});

const model = (): PitStopModelFile => ({
  version: 1,
  service: {},
  transit: {},
  overrides: {},
  order: [],
});
const fuel: PitServiceSample = {
  at: 123,
  build: 'private-build',
  seriesId: 999,
  trackId: 434,
  carId: 173,
  carClassId: 2708,
  ruleSet: 'imsa',
  serviceSeconds: 7,
  stationarySeconds: 8,
  fuelAddedLitres: 15,
  fuelSeconds: 6,
  tankLitres: 100,
  tankPct: 1,
  tyresChanged: 0,
  repairSeconds: 0,
  optionalRepairSeconds: 0,
  fastRepair: false,
  tearOff: true,
};
const tyres = {
  ...fuel,
  serviceSeconds: 21,
  stationarySeconds: 23,
  fuelAddedLitres: 0,
  fuelSeconds: null,
  tyresChanged: 15,
};
const summary = {
  'fuel10:imsa:173': { count: 1, seconds: 4 },
  'overhead:imsa:173': { count: 1, seconds: 2 },
  'tyres4:imsa:173': { count: 1, seconds: 23 },
};

it('does not put every unclassified car into the same lane bucket', () => {
  expect(timingKey(145, 0, 72, 160)).toBe('145:car-160:720');
  expect(timingKey(145, 0, 72, 173)).not.toBe(timingKey(145, 0, 72, 160));
  expect(timingKey(145, 5, 72, 160)).toBe(timingKey(145, 5, 72, 173));
});

it('isolates fuel, overhead and four-tyre times without exporting raw details', () => {
  const file = model();
  file.service['imsa:173'] = [
    fuel,
    tyres,
    { ...fuel, tyresChanged: 15 },
    { ...tyres, tyresChanged: 3 },
    { ...tyres, fastRepair: true },
    { ...fuel, repairSeconds: 5 },
    { ...fuel, optionalRepairSeconds: 1 },
    { ...fuel, optionalRepairSeconds: undefined },
    { ...fuel, stationarySeconds: 13 },
    { ...fuel, fuelAddedLitres: 1 },
    { ...fuel, ruleSet: 'private-tag' },
    { ...fuel, ruleSet: 'private-imsa-tag' },
    { ...fuel, fuelSeconds: null },
  ];
  expect(summarizeTiming(file)).toEqual(summary);
});

it('matches car and rules, counts the hold once, and yields per component to local samples and overrides', () => {
  const table = {
    'fuel10:imsa:173': { seconds: 4, spread: 0.1, contributors: 5 },
    'overhead:imsa:173': { seconds: 2, spread: 0.25, contributors: 5 },
    'tyres4:imsa:173': { seconds: 23, spread: 1, contributors: 5 },
  };
  expect(parseCatalogue({ version: 2, timings: table })).toEqual(table);
  const file = model();
  const input = {
    file,
    carId: 173,
    carClassId: 2708,
    ruleSet: 'imsa',
    carPath: 'ferrari296gt3',
    tankLitres: 100,
    catalogue: catalogueService(table, 173, 'imsa'),
  };
  const resolved = resolveServiceRule(input);
  expect(resolved).toMatchObject({
    fuelRateSource: 'consensus',
    tyreSource: 'consensus',
    overheadSource: 'consensus',
  });
  expect(
    serviceSeconds(resolved.rule, {
      tyres: 4,
      fuelLitres: 15,
      repairSeconds: 0,
    })
  ).toBe(23);
  expect(
    serviceSeconds(resolved.rule, {
      tyres: 0,
      fuelLitres: 15,
      repairSeconds: 0,
    })
  ).toBe(8);
  for (const other of [
    catalogueService(table, 160, 'imsa'),
    catalogueService(table, 173, 'default'),
    catalogueService(table, 173, 'custom'),
  ]) {
    expect(
      resolveServiceRule({ ...input, catalogue: other }).fuelRateSource
    ).toBe('table');
  }
  file.service['imsa:173'] = [{ ...fuel, fuelSeconds: 5 }];
  file.overrides['imsa:173'] = { overheadSeconds: 3.5 };
  expect(resolveServiceRule(input)).toMatchObject({
    fuelRateSource: 'learnedCar',
    tyreSource: 'consensus',
    overheadSource: 'override',
    rule: {
      fuelLitresPerSecond: 3,
      overheadSeconds: 3.5,
      fourTyreSeconds: 19.5,
    },
  });
  file.overrides['imsa:173'] = { fourTyreSeconds: 15 };
  expect(resolveServiceRule(input).tyreSource).toBe('override');
});

const observations = (subSessionId: number, indices = [1, 2, 3]) => {
  const file = model();
  file.transit.k = indices.map((carIdx) => ({
    ...fuel,
    source: 'opponent',
    raceKind: 'official',
    observation: { subSessionId, sessionNum: 2, carIdx, lap: 5 },
    entryPct: 0.9,
    exitPct: 0.02,
    pitSpeedLimitKph: 72,
    windowSeconds: carIdx === 4 ? 95 : 53,
    stationarySeconds: 10,
    referenceSeconds: 20,
    windowStartPct: 0.88,
    windowEndPct: 0.08,
  }));
  return file;
};
it('shares only consensus lane loss from different cars, without raw identifiers or services', () => {
  const file = observations(12345678, [1, 2, 2, 3, 4]);
  const [sample] = file.transit.k;
  file.transit.k.push(
    { ...sample, raceKind: 'ai' },
    { ...sample, raceKind: 'hosted' }
  );
  expect(summarizeObservations(file)).toEqual([
    {
      race: expect.stringMatching(/^[a-f0-9]{24}$/),
      key: '434:2708:720',
      seconds: 23,
      count: 3,
    },
  ]);
  expect(summarizeTiming(file)).toEqual({});
  expect(summarizeObservations(observations(1, [1, 1, 2]))).toEqual([]);
  expect(summarizeObservations(observations(1, [1, 2, 4]))).toEqual([]);
});

const seed = {
  source: 'baseline',
  seconds: 22,
  spread: 4,
  contributors: 0,
} as const;
const vote = { seconds: 18, spread: 2, contributors: 5 };
it('uses only matching layouts and speed limits after the exact class lookup', () => {
  const table = {
    'layout:127:724': seed,
    '127:4011:724': { ...seed, seconds: 21 },
    '127:4029:724': vote,
  };
  expect(parseCatalogue({ version: 2, timings: table })).toEqual(table);
  expect(catalogueLane(table, 127, 4011, 72.42, 173).baseline?.seconds).toBe(
    21
  );
  expect(catalogueLane(table, 127, 4029, 72.42, 173)).toMatchObject({
    catalogue: vote,
    baseline: undefined,
  });
  expect(catalogueLane(table, 127, 0, 72.42, 173).baseline).toEqual(seed);
  expect(catalogueLane(table, 127, 4011, 80, 173).baseline).toBeUndefined();
  expect(catalogueLane(table, 128, 4011, 72.42, 173).baseline).toBeUndefined();
});
it('matches a rounded speed only to a unique nearby seed on the same layout', () => {
  const table = { 'layout:145:724': seed };
  const lookup = (speed: number) => catalogueLane(table, 145, 0, speed, 160);
  expect(lookup(72).baseline).toBe(seed);
  expect(lookup(72.9).baseline).toBe(seed);
  expect(lookup(72.91).baseline).toBeUndefined();
  expect(lookup(71.89).baseline).toBeUndefined();
  expect(lookup(80).baseline).toBeUndefined();
  const nearby = { ...table, 'layout:145:716': { ...seed, seconds: 24 } };
  expect(catalogueLane(nearby, 145, 0, 72, 160).baseline).toBeUndefined();
  expect(catalogueLane(nearby, 145, 0, 72.1, 160).baseline).toBe(seed);
  const exact = { ...nearby, 'layout:145:720': { ...seed, seconds: 25 } };
  expect(catalogueLane(exact, 145, 0, 72, 160).baseline?.seconds).toBe(25);
});

it('infers only a compatible AI seed for a missing class and preserves car-specific votes', () => {
  const imsa = { ...seed, seconds: 21 };
  const layout = { ...seed, seconds: 26 };
  const table = {
    '434:2708:644': seed,
    '434:4011:644': imsa,
    'layout:434:644': layout,
  };
  expect(catalogueLane(table, 434, 0, 64.37, 173, 'imsa').baseline).toBe(imsa);
  expect(catalogueLane(table, 434, 0, 64.37, 173, 'default').baseline).toBe(
    seed
  );
  expect(catalogueLane(table, 434, 0, 64.37, 176, 'imsa').baseline).toBe(seed);
  expect(catalogueLane(table, 434, 0, 64.37, 173).baseline).toBe(layout);
  expect(catalogueLane(table, 434, 0, 64.37, 9999, 'imsa').baseline).toBe(
    layout
  );
  expect(catalogueLane(table, 434, 4029, 64.37, 173, 'imsa').baseline).toBe(
    layout
  );
  expect(catalogueLane(table, 434, 2708, 64.37, 173, 'imsa').baseline).toBe(
    seed
  );
  expect(
    catalogueLane(
      { ...table, '434:car-173:644': vote },
      434,
      0,
      64.37,
      173,
      'imsa'
    )
  ).toMatchObject({
    catalogue: vote,
    baseline: undefined,
  });
  expect(timingKey(434, 0, 64.37, 173)).toBe('434:car-173:644');
});

it('never borrows votes, observed times or transitions for an inferred class or speed', () => {
  const table = {
    '434:4011:644': vote,
    'approach:434:4011:644': vote,
    'observed:434:4011:644': vote,
    '434:2708:644': seed,
  };
  expect(catalogueLane(table, 434, 0, 64.37, 173, 'imsa')).toEqual({
    baseline: seed,
    catalogue: undefined,
    catalogueObserved: undefined,
  });
  expect(catalogueLane(table, 434, 4011, 64, 173)).toEqual({
    baseline: undefined,
    catalogue: undefined,
    catalogueObserved: undefined,
  });
  expect(catalogueLane(table, 434, 2708, 64, 173).baseline).toBe(seed);
});

it('requires explicit v2 seeds with zero votes and restricted keys', () => {
  const key = '127:4011:724';
  expect(parseCatalogue({ version: 1, timings: { [key]: seed } })).toBeNull();
  for (const timings of [
    { [key]: { ...seed, contributors: 5 } },
    { [key]: { ...vote, contributors: 0 } },
    { 'layout:127:724': vote },
    { 'observed:127:4011:724': seed },
    { '127:car-173:724': seed },
    { 'tyres4:imsa:173': seed },
    { 'fuel10:default:173': { ...seed, spread: 2 } },
    { 'overhead:default:173': { ...seed, seconds: 2, spread: 1 } },
  ])
    expect(parseCatalogue({ version: 2, timings })).toBeNull();
});
it('uses database service spreads only for the matching car and rules', () => {
  const timings = {
    'fuel10:default:173': { ...seed, seconds: 4, spread: 0.4 },
    'tyres4:default:173': seed,
  };
  expect(parseCatalogue({ version: 2, timings })).toEqual(timings);
  const input = {
    file: model(),
    carId: 173,
    carClassId: 2708,
    ruleSet: 'default',
    carPath: 'ferrari296gt3',
    tankLitres: 100,
    catalogue: catalogueService(timings, 173, 'default'),
  };
  const rule = resolveServiceRule(input);
  expect(rule).toMatchObject({
    fuelRateSource: 'baseline',
    tyreSource: 'baseline',
    rule: { fuelLitresPerSecond: 2.5 },
  });
  expect(
    serviceSeconds(rule.rule, { tyres: 4, fuelLitres: 0, repairSeconds: 0 })
  ).toBe(22);
  const band = (fuelLitres: number) => {
    const value = serviceEstimate(rule, {
      tyres: 0,
      fuelLitres,
      repairSeconds: 0,
    });
    return value.farSeconds - value.seconds;
  };
  expect(band(30) - band(10)).toBeCloseTo(0.8);
  expect(
    catalogueService(timings, 173, 'imsa')?.tenLitreSeconds
  ).toBeUndefined();
  expect(
    catalogueService(timings, 160, 'default')?.fourTyreStopSeconds
  ).toBeUndefined();
  input.file.overrides['default:173'] = { fuelLitresPerSecond: 2 };
  expect(resolveServiceRule(input)).toMatchObject({
    fuelRateSource: 'override',
    fuelBaselineSpread: undefined,
  });
});
