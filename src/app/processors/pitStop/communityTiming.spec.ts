import { it, expect } from 'vitest';
import { summarizeTiming, aggregateTiming } from './communityTiming';
import type { PitStopModelFile } from '@irdashies/types';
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
      { ...sample, source: 'opponent' },
      { ...sample, stationarySeconds: 0 },
      { ...sample, referenceSeconds: null },
    ],
  };
  expect(summarizeTiming({ transit } as unknown as PitStopModelFile)).toEqual({
    '127:5:724': { seconds: 23, count: 1 },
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
