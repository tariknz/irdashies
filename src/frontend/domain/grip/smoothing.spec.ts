import { describe, expect, it } from 'vitest';
import { smoothTowards } from './smoothing';

describe('smoothTowards', () => {
  it('passes the new value straight through when smoothing is off', () => {
    expect(smoothTowards(0, 1.5, 16, 0)).toBe(1.5);
    expect(smoothTowards(0, 1.5, 16, -10)).toBe(1.5);
  });

  it('holds the previous value when no time has passed', () => {
    expect(smoothTowards(1, 3, 0, 60)).toBeCloseTo(1, 10);
  });

  it('covers about 63% of a step after one time constant', () => {
    expect(smoothTowards(0, 1, 60, 60)).toBeCloseTo(1 - Math.exp(-1), 10);
  });

  it('moves part of the way towards the new value, never past it', () => {
    const result = smoothTowards(0, 1, 16, 60);
    expect(result).toBeGreaterThan(0);
    expect(result).toBeLessThan(1);
  });

  it('smooths the same amount regardless of sample rate', () => {
    // 60 ms of 60 Hz samples versus 60 ms of 25 Hz samples.
    let fast = 0;
    for (let i = 0; i < 6; i += 1) fast = smoothTowards(fast, 1, 10, 60);
    let slow = 0;
    for (let i = 0; i < 3; i += 1) slow = smoothTowards(slow, 1, 20, 60);
    expect(fast).toBeCloseTo(slow, 10);
  });

  it('jumps to the new value after a long gap', () => {
    expect(smoothTowards(0, 1, 60_000, 60)).toBeCloseTo(1, 10);
  });

  it('ignores a nonsensical negative or NaN dt', () => {
    expect(smoothTowards(0, 1, -5, 60)).toBe(1);
    expect(smoothTowards(0, 1, Number.NaN, 60)).toBe(1);
  });
});
