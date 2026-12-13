import { describe, expect, it } from 'vitest';
import { demoCarsBehind } from './widgetDemo';

const gaps = (elapsedSec: number, count = 3, threshold = -1.5) =>
  demoCarsBehind(count, threshold, elapsedSec).map((car) => car.distance);

describe('demoCarsBehind', () => {
  it('closes the gaps as time passes', () => {
    const before = demoCarsBehind(3, -1.5, 0);
    const after = demoCarsBehind(3, -1.5, 1);
    for (const car of before) {
      const later = after.find((other) => other.carIdx === car.carIdx);
      expect(later?.distance).toBeGreaterThan(car.distance);
      expect(later?.percent).toBeGreaterThan(car.percent);
    }
  });

  it('keeps every car within the detection range and lists the closest first', () => {
    for (const elapsedSec of [0, 3.7, 11, 19.9, 42]) {
      const cars = gaps(elapsedSec, 10, -4);
      expect(cars).toEqual([...cars].sort((a, b) => b - a));
      for (const gap of cars) {
        expect(gap).toBeLessThanOrEqual(-0.2);
        expect(gap).toBeGreaterThanOrEqual(-4);
      }
    }
  });

  it('stays within the smallest threshold the slider allows', () => {
    for (const elapsedSec of [0, 2, 7.5, 13]) {
      for (const car of demoCarsBehind(10, -0.3, elapsedSec)) {
        expect(car.distance).toBeGreaterThanOrEqual(-0.3);
        expect(car.distance).toBeLessThanOrEqual(-0.2);
      }
    }
  });

  it('sends a car that has caught up back to the end of the range', () => {
    const [closest] = demoCarsBehind(1, -1.5, 0);
    const later = demoCarsBehind(1, -1.5, 3.5)[0];
    expect(later.carIdx).toBe(closest.carIdx);
    expect(later.distance).toBeLessThan(closest.distance);
  });

  it('shows the configured number of drivers', () => {
    expect(demoCarsBehind(4)).toHaveLength(4);
  });
});
