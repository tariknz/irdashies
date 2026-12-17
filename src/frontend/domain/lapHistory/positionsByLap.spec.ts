import { describe, expect, it } from 'vitest';
import { positionsByLap } from './lapSeries';
import type { LapCrossing } from './types';

const crossing = (
  lap: number,
  sessionTime: number,
  classPosition = 0
): LapCrossing => ({
  lap,
  sessionTime,
  classPosition,
  inPit: false,
  offTrack: false,
  lapped: false,
});

describe('positionsByLap crossing ties', () => {
  it('uses positions from the next crossing when scoring still shows the old order', () => {
    const cars = new Map([
      [1, [crossing(1, 19), crossing(2, 39, 1)]],
      [2, [crossing(1, 20, 2), crossing(2, 40, 3)]],
      [3, [crossing(1, 20, 3), crossing(2, 41, 2)]],
      [4, [crossing(1, 21), crossing(2, 42, 4)]],
    ]);

    for (const field of [cars, new Map([...cars].reverse())]) {
      const points = positionsByLap(field);
      // The next crossing times themselves put car 2 back ahead on lap 2.
      expect(points.get(2)).toEqual([
        { lap: 1, value: 3 },
        { lap: 2, value: 2 },
      ]);
      expect(points.get(3)).toEqual([
        { lap: 1, value: 2 },
        { lap: 2, value: 3 },
      ]);
    }
  });

  it.each([
    { next: [3, 1, 2], expected: [3, 1, 2] },
    { next: [3, 0, 1], expected: [1, 2, 3] },
    { next: [3, 1, 1], expected: [1, 2, 3] },
    { next: [4, 1, 2], expected: [1, 2, 3] },
  ])(
    'ranks a three-way tie consistently with next positions $next',
    ({ next, expected }) => {
      const cars = next.map((position, i) => [
        crossing(1, 20),
        crossing(2, 40 + i, position),
      ]);
      for (const order of [
        [0, 1, 2],
        [0, 2, 1],
        [1, 0, 2],
        [1, 2, 0],
        [2, 0, 1],
        [2, 1, 0],
      ]) {
        const points = positionsByLap(new Map(order.map((i) => [i, cars[i]])));
        expect(cars.map((_, i) => points.get(i)?.[0].value)).toEqual(expected);
      }
    }
  );

  it('falls back to car index until both cars have crossed the very next lap', () => {
    const cars = new Map([
      [8, [crossing(1, 20, 1), crossing(2, 40, 1)]],
      [4, [crossing(1, 20, 2), crossing(3, 60, 2)]],
    ]);
    expect(positionsByLap(cars).get(4)?.[0]).toEqual({ lap: 1, value: 1 });
  });

  it('uses only the earliest crossing of a repeated lap for tie-breaking', () => {
    const cars = new Map([
      [1, [crossing(2, 80, 1), crossing(1, 20), crossing(2, 40, 2)]],
      [2, [crossing(1, 20), crossing(2, 41, 1), crossing(2, 81, 2)]],
    ]);
    expect(positionsByLap(cars).get(2)).toEqual([
      { lap: 1, value: 1 },
      { lap: 2, value: 2 },
    ]);
  });

  it('keeps distinct times at full precision even when both position readings disagree', () => {
    const cars = new Map([
      [1, [crossing(1, 20.000000000001, 1), crossing(2, 40, 1)]],
      [2, [crossing(1, 20, 2), crossing(2, 41, 2)]],
    ]);
    expect(positionsByLap(cars).get(2)?.[0]).toEqual({ lap: 1, value: 1 });
  });
});
