import { expect, it } from 'vitest';
import { laneBaseline } from './laneBaselines';
import catalogue from './laneBaselines.json';
import { MAX_LANE_FRACTION } from './pitStopModel';

const ferrari = { carId: 173, carClassId: 4011, carPath: 'ferrari296gt3' };
const bmw = { carId: 132, carClassId: 4011, carPath: 'bmwm4gt3' };
const markers = {
  pitEntryPct: 0.957,
  pitExitPct: 0.088,
  pitEntrySource: 'lovely',
  pitExitSource: 'lovely',
} as const;

it('matches measured losses to the exact car, layout and limiter speed', () => {
  expect(laneBaseline(127, 4057, 72.42, ferrari, 'official', markers)).toEqual({
    source: 'measured',
    seconds: 21.49,
  });
  expect(
    laneBaseline(127, 4057, 80, ferrari, 'official', markers)
  ).toBeUndefined();
  expect(
    laneBaseline(127, 3000, 72.42, ferrari, 'official', markers)
  ).toBeUndefined();
  expect(
    laneBaseline(99999, 4057, 72.42, ferrari, 'official', markers)
  ).toBeUndefined();
});

it('uses official race medians only within the matching class', () => {
  expect(laneBaseline(127, 4057, 72.42, bmw, 'official', markers)).toEqual({
    source: 'observed',
    seconds: 22.02,
  });
  const prototype = { carId: 200, carClassId: 4029, carPath: 'porsche963gtp' };
  expect(
    laneBaseline(127, 4057, 72.42, prototype, 'official', markers)
  ).toEqual({
    source: 'observed',
    seconds: 25.27,
  });
  expect(
    laneBaseline(127, 4057, 72.42, prototype, 'hosted', markers)?.source
  ).toBe('calculated');
  expect(
    laneBaseline(
      127,
      4057,
      72.42,
      { ...prototype, carClassId: 0 },
      'official',
      markers
    )
  ).toBeUndefined();
});

it('prefers a car calculation to its class and rejects different marker geometry', () => {
  expect(laneBaseline(127, 4057, 72.42, bmw, 'ai', markers)).toEqual({
    source: 'calculated',
    seconds: 21.97,
  });
  expect(
    laneBaseline(127, 4057, 72.42, bmw, 'ai', { ...markers, pitExitPct: 0.12 })
  ).toBeUndefined();
});

it('bundles only numeric estimates, vehicle keys and aggregate sample counts', () => {
  for (const [id, row] of Object.entries(catalogue)) {
    expect(id).toMatch(/^[1-9]\d*$/);
    expect(row.metres).toBeGreaterThan(0);
    expect(row.kph).toBeGreaterThan(0);
    const distance = (1 + row.exit - row.entry) % 1;
    expect(distance).toBeGreaterThan(0);
    expect(distance).toBeLessThanOrEqual(MAX_LANE_FRACTION);
    for (const [key, value] of Object.entries(row.calculated)) {
      expect(key).toMatch(/^(class-\d+|[a-z][a-z0-9]+)$/);
      expect(value).toBeGreaterThan(0);
      expect(value).toBeLessThan(180);
    }
    if ('measured' in row)
      for (const m of Object.values(row.measured)) {
        expect(m.stops).toBeGreaterThanOrEqual(1);
        expect(m.seconds).toBeGreaterThan(0);
      }
    if ('observed' in row)
      for (const o of Object.values(row.observed)) {
        expect(o.races).toBeGreaterThanOrEqual(1);
        expect(o.cars).toBeGreaterThanOrEqual(3 * o.races);
        expect(o.seconds).toBeGreaterThan(0);
      }
  }
});
