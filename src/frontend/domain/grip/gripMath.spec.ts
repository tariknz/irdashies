import { describe, expect, it } from 'vitest';
import {
  GRIP_ENVELOPE_BUCKET_COUNT,
  angleForBucket,
  bucketForAngle,
  gForceAngle,
  gForceMagnitude,
  latAccelToG,
  msToG,
  projectEnvelopePoint,
  projectGPoint,
} from './gripMath';

describe('msToG', () => {
  it('converts standard gravity to 1g', () => {
    expect(msToG(9.80665)).toBeCloseTo(1, 10);
  });

  it('converts zero to zero', () => {
    expect(msToG(0)).toBe(0);
  });
});

describe('latAccelToG', () => {
  it('flips the sign so leftward iRacing acceleration plots to the left', () => {
    expect(latAccelToG(9.80665)).toBeCloseTo(-1, 10);
  });

  it('flips the sign so rightward iRacing acceleration plots to the right', () => {
    expect(latAccelToG(-9.80665)).toBeCloseTo(1, 10);
  });

  it('keeps zero at zero', () => {
    expect(latAccelToG(0)).toBeCloseTo(0, 10);
  });
});

describe('gForceAngle / gForceMagnitude', () => {
  it('reads pure forward acceleration as angle 0', () => {
    expect(gForceAngle(0, 1)).toBeCloseTo(0, 10);
    expect(gForceMagnitude(0, 1)).toBeCloseTo(1, 10);
  });

  it('reads pure braking as angle +/-pi', () => {
    expect(Math.abs(gForceAngle(0, -1))).toBeCloseTo(Math.PI, 10);
  });

  it('reads pure rightward lateral as angle pi/2', () => {
    expect(gForceAngle(1, 0)).toBeCloseTo(Math.PI / 2, 10);
  });

  it('reads pure leftward lateral as angle -pi/2', () => {
    expect(gForceAngle(-1, 0)).toBeCloseTo(-Math.PI / 2, 10);
  });

  it('combines lateral and longitudinal into one magnitude', () => {
    expect(gForceMagnitude(3, 4)).toBeCloseTo(5, 10);
  });
});

describe('bucketForAngle / angleForBucket', () => {
  it('buckets angle 0 into the first bucket', () => {
    expect(bucketForAngle(0)).toBe(0);
  });

  it('wraps negative angles into the same range as positive ones', () => {
    expect(bucketForAngle(-0.001)).toBe(bucketForAngle(Math.PI * 2 - 0.001));
  });

  it('wraps angles beyond one full turn', () => {
    expect(bucketForAngle(Math.PI * 2 + 0.1)).toBe(bucketForAngle(0.1));
  });

  it('never returns an out-of-range bucket, even at the wrap boundary', () => {
    const bucket = bucketForAngle(Math.PI * 2 - 1e-9);
    expect(bucket).toBeGreaterThanOrEqual(0);
    expect(bucket).toBeLessThan(GRIP_ENVELOPE_BUCKET_COUNT);
  });

  it('round-trips a bucket back to an angle inside that same bucket', () => {
    for (let bucket = 0; bucket < GRIP_ENVELOPE_BUCKET_COUNT; bucket++) {
      const angle = angleForBucket(bucket);
      expect(bucketForAngle(angle)).toBe(bucket);
    }
  });
});

describe('projectGPoint', () => {
  it('projects pure forward acceleration straight up (negative screen y)', () => {
    const point = projectGPoint(0, 1, 2, 100);
    expect(point.x).toBeCloseTo(0, 10);
    expect(point.y).toBeCloseTo(-50, 10);
  });

  it('projects pure rightward lateral to positive screen x', () => {
    const point = projectGPoint(1, 0, 2, 100);
    expect(point.x).toBeCloseTo(50, 10);
    expect(point.y).toBeCloseTo(0, 10);
  });

  it('places the origin at zero g', () => {
    expect(projectGPoint(0, 0, 2, 100)).toEqual({ x: 0, y: 0 });
  });

  it('clamps a sample beyond maxG to the rim, preserving direction', () => {
    const point = projectGPoint(0, 8, 2, 100);
    expect(point.x).toBeCloseTo(0, 10);
    expect(point.y).toBeCloseTo(-100, 10);
  });

  it('clamps a combined sample to the rim along the same ray', () => {
    const point = projectGPoint(6, 8, 2, 100); // magnitude 10, direction (0.6, 0.8)
    const distance = Math.hypot(point.x, point.y);
    expect(distance).toBeCloseTo(100, 6);
    expect(point.x / point.y).toBeCloseTo(6 / -8, 6);
  });
});

describe('projectEnvelopePoint', () => {
  it('agrees with projectGPoint for the same lat/long pair', () => {
    const latG = 1.2;
    const longG = -0.6;
    const expected = projectGPoint(latG, longG, 2, 100);
    const actual = projectEnvelopePoint(
      gForceMagnitude(latG, longG),
      gForceAngle(latG, longG),
      2,
      100
    );
    expect(actual.x).toBeCloseTo(expected.x, 6);
    expect(actual.y).toBeCloseTo(expected.y, 6);
  });

  it('clamps a magnitude beyond maxG to the rim', () => {
    const point = projectEnvelopePoint(5, 0, 2, 100);
    expect(point.y).toBeCloseTo(-100, 10);
  });
});
