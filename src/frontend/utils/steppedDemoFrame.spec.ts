import { describe, expect, it, vi } from 'vitest';
import { everySeconds, steppedDemoFrame } from './steppedDemoFrame';

describe('steppedDemoFrame', () => {
  it('returns the same frame until the step changes', () => {
    const build = vi.fn((elapsedSec: number) => ({ elapsedSec }));
    const at = steppedDemoFrame(everySeconds(1), build);
    const first = at(0);
    expect(at(0.05)).toBe(first);
    expect(at(0.95)).toBe(first);
    const second = at(1.02);
    expect(second).not.toBe(first);
    expect(second.elapsedSec).toBe(1.02);
    expect(build).toHaveBeenCalledTimes(2);
  });

  it('rebuilds when the demo clock restarts inside the same step', () => {
    const build = vi.fn((elapsedSec: number) => ({ elapsedSec }));
    const at = steppedDemoFrame(everySeconds(10), build);
    const before = at(4);
    const restarted = at(0);
    expect(restarted).not.toBe(before);
    expect(build).toHaveBeenCalledTimes(2);
  });
});
