import { describe, expect, it } from 'vitest';
import {
  createLmuSessionLengthState,
  lmuSessionTimeTotal,
} from './sessionLength';

const SENTINEL = -2147483648;

describe('lmuSessionTimeTotal', () => {
  it('reports the race length, not the clock time it ends at', () => {
    const state = createLmuSessionLengthState();
    const frames = [
      { gamePhase: 0, endET: 64, sessionTimeRemaining: 1800 },
      { gamePhase: 3, endET: SENTINEL, sessionTimeRemaining: 1800 },
      { gamePhase: 3, endET: 128, sessionTimeRemaining: 1800 },
      { gamePhase: 5, endET: 1928, sessionTimeRemaining: 1799.8 },
      { gamePhase: 5, endET: 1928, sessionTimeRemaining: 1689.8 },
      { gamePhase: 8, endET: 1928, sessionTimeRemaining: -12 },
    ];

    expect(frames.map((raw) => lmuSessionTimeTotal(raw, 7, state))).toEqual([
      1800, 1800, 1800, 1800, 1800, 1800,
    ]);
  });

  it('forgets the length when the session changes', () => {
    const state = createLmuSessionLengthState();
    lmuSessionTimeTotal(
      { gamePhase: 3, endET: SENTINEL, sessionTimeRemaining: 1800 },
      7,
      state
    );

    expect(
      lmuSessionTimeTotal(
        { gamePhase: 5, endET: 3630, sessionTimeRemaining: 3342 },
        8,
        state
      )
    ).toBe(3630);
  });

  it('takes the new length when a race is restarted', () => {
    const state = createLmuSessionLengthState();
    lmuSessionTimeTotal(
      { gamePhase: 3, endET: SENTINEL, sessionTimeRemaining: 1800 },
      7,
      state
    );
    lmuSessionTimeTotal(
      { gamePhase: 3, endET: SENTINEL, sessionTimeRemaining: 300 },
      7,
      state
    );

    expect(
      lmuSessionTimeTotal(
        { gamePhase: 5, endET: 366, sessionTimeRemaining: 290 },
        7,
        state
      )
    ).toBe(300);
  });

  it('falls back to mEndET when it joined after the green', () => {
    const state = createLmuSessionLengthState();

    expect(
      lmuSessionTimeTotal(
        { gamePhase: 5, endET: 1928, sessionTimeRemaining: 1000 },
        7,
        state
      )
    ).toBe(1928);
  });

  it('ignores a remaining time that is not a session length', () => {
    const state = createLmuSessionLengthState();

    expect(
      lmuSessionTimeTotal(
        { gamePhase: 3, endET: 128, sessionTimeRemaining: 604800 },
        7,
        state
      )
    ).toBe(128);
  });

  it('uses the remaining time before the green without state', () => {
    expect(
      lmuSessionTimeTotal(
        {
          gamePhase: 3,
          endET: SENTINEL,
          sessionTimeRemaining: 1800,
        },
        7
      )
    ).toBe(1800);
    expect(
      lmuSessionTimeTotal(
        {
          gamePhase: 5,
          endET: 1928,
          sessionTimeRemaining: 1799.8,
        },
        7
      )
    ).toBe(1928);
  });
});
