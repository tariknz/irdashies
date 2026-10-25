import { describe, expect, it } from 'vitest';
import {
  createTrailBuffer,
  pushTrailSample,
  trailIndex,
  type TrailBuffer,
} from './trailBuffer';

const samplesOldestFirst = (trail: TrailBuffer): number[] =>
  Array.from({ length: trail.count }, (_, n) => trail.xs[trailIndex(trail, n)]);

describe('trailBuffer', () => {
  it('starts empty', () => {
    const trail = createTrailBuffer(4);
    expect(trail.count).toBe(0);
    expect(trail.xs).toHaveLength(4);
    expect(trail.ys).toHaveLength(4);
  });

  it('returns samples oldest first before it wraps', () => {
    const trail = createTrailBuffer(4);
    pushTrailSample(trail, 1, 10);
    pushTrailSample(trail, 2, 20);
    pushTrailSample(trail, 3, 30);
    expect(samplesOldestFirst(trail)).toEqual([1, 2, 3]);
  });

  it('overwrites the oldest sample once full', () => {
    const trail = createTrailBuffer(3);
    for (const x of [1, 2, 3, 4, 5]) pushTrailSample(trail, x, x * 10);
    expect(trail.count).toBe(3);
    expect(samplesOldestFirst(trail)).toEqual([3, 4, 5]);
  });

  it('keeps x and y paired', () => {
    const trail = createTrailBuffer(2);
    for (const x of [1, 2, 3]) pushTrailSample(trail, x, x * 10);
    const newest = trailIndex(trail, trail.count - 1);
    expect(trail.xs[newest]).toBe(3);
    expect(trail.ys[newest]).toBe(30);
  });

  it('never grows past its capacity', () => {
    const trail = createTrailBuffer(3);
    for (let i = 0; i < 100; i += 1) pushTrailSample(trail, i, i);
    expect(trail.xs).toHaveLength(3);
    expect(trail.count).toBe(3);
  });
});
