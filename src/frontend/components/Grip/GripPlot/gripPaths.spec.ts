import { describe, expect, it } from 'vitest';
import {
  createTrailBuffer,
  pushTrailSample,
} from '@irdashies/domain/grip/trailBuffer';
import {
  buildEnvelopePath,
  buildTrailBandPath,
  envelopePoints,
  trailBandPoints,
} from './gripPaths';

describe('envelopePoints', () => {
  it('returns one point per bucket that has recorded something', () => {
    expect(envelopePoints([1, 1, 1, 1], 2, 100)).toHaveLength(4);
    expect(envelopePoints([1, 0, 1, 0], 2, 100)).toHaveLength(2);
  });

  it('skips empty buckets instead of drawing them at the centre', () => {
    const points = envelopePoints([0, 1, 0, 0], 2, 100);
    expect(points).toHaveLength(1);
    expect(Math.hypot(points[0].x, points[0].y)).toBeGreaterThan(0);
  });

  it('is empty when nothing has been recorded', () => {
    expect(envelopePoints([0, 0, 0, 0], 2, 100)).toEqual([]);
  });

  it('places the first bucket of four forward-right (x positive, y negative)', () => {
    const [point] = envelopePoints([2, 0, 0, 0], 2, 100);
    expect(point.x).toBeGreaterThan(0);
    expect(point.y).toBeLessThan(0);
  });

  it('clamps buckets beyond maxG to the rim', () => {
    const [point] = envelopePoints([10, 0, 0, 0], 2, 100);
    expect(Math.hypot(point.x, point.y)).toBeCloseTo(100, 5);
  });
});

describe('buildEnvelopePath', () => {
  it('draws a closed path through the recorded buckets', () => {
    const d = buildEnvelopePath([1, 1, 1, 1], 2, 100);
    expect(d.startsWith('M')).toBe(true);
    expect(d.endsWith('Z')).toBe(true);
  });

  it('is empty when nothing has been recorded', () => {
    expect(buildEnvelopePath([0, 0, 0, 0], 2, 100)).toBe('');
  });
});

describe('trailBandPoints', () => {
  const trailOf = (count: number) => {
    const trail = createTrailBuffer(50);
    for (let i = 0; i < count; i += 1) pushTrailSample(trail, i * 0.1, 0);
    return trail;
  };

  it('is empty with fewer than two samples', () => {
    expect(trailBandPoints(trailOf(1), 0, 4, 2, 100)).toEqual([]);
  });

  it('is empty for a band that owns no segments yet', () => {
    // Two samples is a single segment, which belongs to the last band only.
    expect(trailBandPoints(trailOf(2), 0, 4, 2, 100)).toEqual([]);
    expect(trailBandPoints(trailOf(2), 3, 4, 2, 100)).toHaveLength(2);
  });

  it('covers every segment exactly once across bands, sharing boundaries', () => {
    const trail = trailOf(9); // 8 segments over 4 bands = 2 per band
    const bands = [0, 1, 2, 3].map((b) => trailBandPoints(trail, b, 4, 2, 100));
    for (const points of bands) expect(points).toHaveLength(3);
    for (let b = 0; b < 3; b += 1) {
      expect(bands[b + 1][0]).toEqual(bands[b][bands[b].length - 1]);
    }
  });

  it('follows the ring buffer oldest-first after it wraps', () => {
    const trail = createTrailBuffer(3);
    for (const x of [0.2, 0.4, 0.6, 0.8]) pushTrailSample(trail, x, 0);
    const xs = trailBandPoints(trail, 0, 1, 10, 100).map((p) => p.x);
    expect(xs).toHaveLength(3);
    expect(xs).toEqual([...xs].sort((a, b) => a - b));
  });
});

describe('buildTrailBandPath', () => {
  it('is empty when the band has no points', () => {
    expect(buildTrailBandPath(createTrailBuffer(10), 0, 4, 2, 100)).toBe('');
  });

  it('starts with a move command when the band has points', () => {
    const trail = createTrailBuffer(10);
    for (let i = 0; i < 6; i += 1) pushTrailSample(trail, i * 0.1, i * 0.05);
    expect(buildTrailBandPath(trail, 0, 1, 2, 100).startsWith('M')).toBe(true);
  });
});
