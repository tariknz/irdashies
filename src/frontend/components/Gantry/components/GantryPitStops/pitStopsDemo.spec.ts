import { describe, expect, it } from 'vitest';
import { demoPitStopFrame } from './pitStopsDemo';

describe('demoPitStopFrame', () => {
  it('keeps the same timestamp through a phase so running timers count up', () => {
    const first = demoPitStopFrame(1, 101_000);
    const later = demoPitStopFrame(6, 106_000);
    expect(later.receivedAt).toBe(first.receivedAt);
    expect(first.receivedAt).toBe(100_000);
  });

  it('starts a new timestamp when the phase changes', () => {
    const inProgress = demoPitStopFrame(9, 109_000);
    const finished = demoPitStopFrame(11, 111_000);
    expect(finished.receivedAt).toBe(110_000);
    expect(finished.receivedAt).not.toBe(inProgress.receivedAt);
  });
});
