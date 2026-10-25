import { describe, expect, it } from 'vitest';
import {
  createTrailBuffer,
  pushTrailSample,
} from '@irdashies/domain/grip/trailBuffer';
import { buildEnvelopePath, buildTrailBandPath } from './gripPaths';

describe('buildEnvelopePath', () => {
  it('draws one closed point per bucket', () => {
    const d = buildEnvelopePath([1, 1, 1, 1], 2, 100);
    expect(d.startsWith('M')).toBe(true);
    expect(d.endsWith('Z')).toBe(true);
    expect(d.match(/[ML]/g)).toHaveLength(4);
  });

  it('places a forward-only bucket above the centre (y negative)', () => {
    // Four buckets: the first is centred at 45 degrees (forward-right).
    const d = buildEnvelopePath([2, 0, 0, 0], 2, 100);
    const [x, y] = d.slice(1).split('L')[0].split(' ').map(Number);
    expect(x).toBeGreaterThan(0);
    expect(y).toBeLessThan(0);
  });

  it('clamps buckets beyond maxG to the rim', () => {
    const d = buildEnvelopePath([10, 0, 0, 0], 2, 100);
    const [x, y] = d.slice(1).split('L')[0].split(' ').map(Number);
    expect(Math.hypot(x, y)).toBeCloseTo(100, 0);
  });
});

describe('buildTrailBandPath', () => {
  const trailOf = (count: number) => {
    const trail = createTrailBuffer(50);
    for (let i = 0; i < count; i += 1) pushTrailSample(trail, i * 0.1, 0);
    return trail;
  };

  it('is empty with fewer than two samples', () => {
    expect(buildTrailBandPath(trailOf(1), 0, 4, 2, 100)).toBe('');
  });

  it('is empty for a band that owns no segments yet', () => {
    // Two samples is a single segment, which belongs to the last band only.
    expect(buildTrailBandPath(trailOf(2), 0, 4, 2, 100)).toBe('');
    expect(buildTrailBandPath(trailOf(2), 3, 4, 2, 100)).not.toBe('');
  });

  it('covers every segment exactly once across bands, sharing boundaries', () => {
    const trail = trailOf(9); // 8 segments over 4 bands = 2 per band
    const bands = [0, 1, 2, 3].map((b) =>
      buildTrailBandPath(trail, b, 4, 2, 100)
    );
    for (const d of bands) expect(d.match(/[ML]/g)).toHaveLength(3);
    const lastPoint = (d: string) => d.slice(d.lastIndexOf('L') + 1);
    const firstPoint = (d: string) => d.slice(1, d.indexOf('L'));
    expect(firstPoint(bands[1])).toBe(lastPoint(bands[0]));
    expect(firstPoint(bands[2])).toBe(lastPoint(bands[1]));
    expect(firstPoint(bands[3])).toBe(lastPoint(bands[2]));
  });

  it('follows the ring buffer oldest-first after it wraps', () => {
    const trail = createTrailBuffer(3);
    for (const x of [0.2, 0.4, 0.6, 0.8]) pushTrailSample(trail, x, 0);
    const d = buildTrailBandPath(trail, 0, 1, 10, 100);
    const xs = d
      .split(/[ML]/)
      .filter(Boolean)
      .map((point) => Number(point.split(' ')[0]));
    expect(xs).toEqual([...xs].sort((a, b) => a - b));
    expect(xs).toHaveLength(3);
  });
});
