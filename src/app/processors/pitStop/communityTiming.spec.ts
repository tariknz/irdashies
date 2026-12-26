import { it, expect } from 'vitest';
import { resolveServiceRule, serviceSeconds } from './pitStopModel';
import {
  summarizeTiming,
  summarizeObservations,
  aggregateTiming,
  communityService,
  timingKey,
} from './communityTiming';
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
it('publishes transition medians separately with the same consensus threshold', () => {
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
  const events = Array.from({ length: 5 }, (_, i) => ({
    distinct_id: String(i),
    properties: { schema: 2, timings },
  }));
  expect(aggregateTiming(events.slice(0, 4))).toEqual({});
  expect(aggregateTiming(events)['approach:127:5:724']).toMatchObject({
    seconds: -0.25,
    contributors: 5,
  });
});

it('replaces old contributions and requires five independent agreeing sources', () => {
  const event = (id: number, seconds: number) => ({
    distinct_id: String(id),
    properties: { timings: { '127:5:724': { seconds, count: 1 } } },
  });
  const events = [
    event(1, 45),
    event(1, 23),
    event(2, 22),
    event(3, 23),
    event(4, 24),
  ];
  expect(aggregateTiming(events)).toEqual({});
  expect(aggregateTiming([...events, event(5, 23), event(6, 169)])).toEqual({
    '127:5:724': { seconds: 23, contributors: 5, spread: 2 },
  });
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
const votes = Array.from({ length: 5 }, (_, i) => ({
  event: 'pit_timing_summary',
  distinct_id: 'private-' + i,
  timestamp: '2026-12-01T00:00:00Z',
  properties: { schema: 2, timings: summary },
}));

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

it('gives each installation one vote even for large histories and out-of-order exports', () => {
  const removed = {
    ...votes[0],
    timestamp: '2026-12-02T00:00:00Z',
    properties: { schema: 2, timings: {} },
  };
  expect(aggregateTiming([removed, ...votes])).toEqual({});
  expect(aggregateTiming([...votes.slice(0, 4), ...votes.slice(0, 4)])).toEqual(
    {}
  );
  const unrelated = { ...votes[0], event: 'other' };
  const pilot = { ...votes[0], properties: { schema: 1, timings: summary } };
  expect(
    aggregateTiming([null, {}, unrelated, pilot, ...votes.slice(1)])
  ).toEqual({});
  const malicious = {
    ...votes[0],
    properties: {
      schema: 2,
      timings: { 'fuel10:imsa:173': { seconds: 20, count: 10000 } },
    },
  };
  expect(aggregateTiming([malicious, ...votes.slice(1)])).toEqual({});
  const outlier = { ...malicious, distinct_id: 'outlier' };
  const table = aggregateTiming([...votes, outlier]);
  expect(table['fuel10:imsa:173']).toEqual({
    seconds: 4,
    spread: 0.1,
    contributors: 5,
  });
  expect(JSON.stringify(table)).not.toContain('private');
  expect(
    aggregateTiming([
      ...votes,
      outlier,
      { ...outlier, distinct_id: 'another' },
    ])['fuel10:imsa:173']
  ).toBeUndefined();
});

it('matches car and rules, counts the hold once, and yields per component to local samples and overrides', () => {
  const table = aggregateTiming(votes);
  const file = model();
  const input = {
    file,
    carId: 173,
    carClassId: 2708,
    ruleSet: 'imsa',
    carPath: 'ferrari296gt3',
    tankLitres: 100,
    community: communityService(table, 173, 'imsa'),
  };
  const resolved = resolveServiceRule(input);
  expect(resolved).toMatchObject({
    fuelRateSource: 'community',
    tyreSource: 'community',
    overheadSource: 'community',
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
    communityService(table, 160, 'imsa'),
    communityService(table, 173, 'default'),
    communityService(table, 173, 'custom'),
  ]) {
    expect(
      resolveServiceRule({ ...input, community: other }).fuelRateSource
    ).toBe('table');
  }
  file.service['imsa:173'] = [{ ...fuel, fuelSeconds: 5 }];
  file.overrides['imsa:173'] = { overheadSeconds: 3.5 };
  expect(resolveServiceRule(input)).toMatchObject({
    fuelRateSource: 'learnedCar',
    tyreSource: 'community',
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
it('requires independent races and installations, including for overlapping spectator feeds', () => {
  const event = (id: number, ...races: number[]) => ({
    distinct_id: String(id),
    properties: {
      timings: {},
      schema: 2,
      observations: races.flatMap((r) =>
        summarizeObservations(observations(r))
      ),
    },
  });
  const ids = [1, 2, 3, 4, 5];
  expect(aggregateTiming(ids.map((id) => event(id, 1)))).toEqual({});
  expect(aggregateTiming([event(1, ...ids)])).toEqual({});
  expect(aggregateTiming(ids.map((id) => event(id, id)))).toEqual({
    'observed:434:2708:720': { seconds: 23, contributors: 5, spread: 2 },
  });
});
