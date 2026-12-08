import { describe, expect, it } from 'vitest';
import {
  createLmuSessionLengthState,
  lmuSessionTimeTotal,
  resetLmuSessionLengthState,
} from './sessionLength';

const SENTINEL = -2147483648;

const frame = (
  gamePhase: number,
  currentET: number,
  endET: number,
  sessionTimeRemaining: number,
  session = 10
) => ({
  trackName: 'Imola',
  session,
  serverName: 'Server',
  gamePhase,
  currentET,
  endET,
  sessionTimeRemaining,
});

describe('lmuSessionTimeTotal', () => {
  it('reports the race length, not the clock time it ends at', () => {
    const state = createLmuSessionLengthState();
    const frames = [
      frame(0, 10, 64, 1800),
      frame(3, 67, SENTINEL, 1800),
      frame(3, 127.2, 128, 1800),
      frame(5, 127.8, 1928, 1799.8),
      frame(5, 237.8, 1928, 1689.8),
      frame(8, 1940, 1928, -12),
    ];

    expect(frames.map((raw) => lmuSessionTimeTotal(raw, state))).toEqual([
      1800, 1800, 1800, 1800, 1800, 1800,
    ]);
  });

  it('forgets the length when the session changes', () => {
    const state = createLmuSessionLengthState();
    lmuSessionTimeTotal(frame(3, 67, SENTINEL, 1800), state);

    expect(lmuSessionTimeTotal(frame(5, 300, 3630, 3342, 11), state)).toBe(
      3630
    );
  });

  it('forgets the length when the session clock goes backwards', () => {
    const state = createLmuSessionLengthState();
    lmuSessionTimeTotal(frame(3, 127.2, 128, 1800), state);
    lmuSessionTimeTotal(frame(5, 900, 1928, 1028), state);

    expect(lmuSessionTimeTotal(frame(5, 400, 2100, 1700), state)).toBe(2100);
  });

  it('forgets the length when the sim reports a session boundary', () => {
    const state = createLmuSessionLengthState();
    const withEvents = (
      raw: ReturnType<typeof frame>,
      sessionStartEvents: number,
      sessionEndEvents: number
    ) => ({ ...raw, sessionStartEvents, sessionEndEvents });
    lmuSessionTimeTotal(withEvents(frame(3, 127.2, 128, 1800), 16, 16), state);
    lmuSessionTimeTotal(withEvents(frame(5, 300, 1928, 1628), 16, 16), state);

    expect(
      lmuSessionTimeTotal(withEvents(frame(5, 900, 2500, 1600), 17, 17), state)
    ).toBe(2500);
  });

  it('keeps the length across the green while the session callbacks hold', () => {
    const state = createLmuSessionLengthState();
    const totals = [
      frame(3, 127.2, 128, 1800),
      frame(5, 127.8, 1928, 1799.8),
    ].map((raw) =>
      lmuSessionTimeTotal(
        { ...raw, sessionStartEvents: 16, sessionEndEvents: 16 },
        state
      )
    );

    expect(totals).toEqual([1800, 1800]);
  });

  it('takes the new length when a race is restarted', () => {
    const state = createLmuSessionLengthState();
    lmuSessionTimeTotal(frame(3, 67, SENTINEL, 1800), state);
    lmuSessionTimeTotal(frame(3, 5, SENTINEL, 300), state);

    expect(lmuSessionTimeTotal(frame(5, 76, 366, 290), state)).toBe(300);
  });

  it('forgets the length when reset', () => {
    const state = createLmuSessionLengthState();
    lmuSessionTimeTotal(frame(3, 127.2, 128, 1800), state);
    resetLmuSessionLengthState(state);

    expect(lmuSessionTimeTotal(frame(5, 900, 1928, 1028), state)).toBe(1928);
  });

  it('falls back to mEndET when it joined after the green', () => {
    const state = createLmuSessionLengthState();

    expect(lmuSessionTimeTotal(frame(5, 928, 1928, 1000), state)).toBe(1928);
  });

  it('ignores a remaining time that is not a session length', () => {
    const state = createLmuSessionLengthState();

    expect(lmuSessionTimeTotal(frame(3, 127, 128, 604800), state)).toBe(128);
  });

  it('leaves practice and qualifying on mEndET', () => {
    const state = createLmuSessionLengthState();

    expect(lmuSessionTimeTotal(frame(0, 250, 3600, 2349.5, 1), state)).toBe(
      3600
    );
    expect(lmuSessionTimeTotal(frame(4, 250, 3600, 2349.5, 5), state)).toBe(
      3600
    );
  });

  it('uses the remaining time before the green without state', () => {
    expect(lmuSessionTimeTotal(frame(3, 67, SENTINEL, 1800))).toBe(1800);
    expect(lmuSessionTimeTotal(frame(5, 127.8, 1928, 1799.8))).toBe(1928);
  });
});
