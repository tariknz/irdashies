import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionState } from '@irdashies/types';

const state = vi.hoisted(() => ({
  snapshot: {} as Record<string, number[] | undefined>,
  classEstLapTimes: [] as number[],
  hiddenDrivers: [] as { CarIdx: number; CarClassEstLapTime: number }[],
}));

vi.mock('@irdashies/context', () => ({
  useLapTimeHistory: () => [],
  useCarIdxClassEstLapTime: () => state.classEstLapTimes,
  useSessionLeagueHiddenDrivers: () => state.hiddenDrivers,
  standingsSelectors: {
    carIdxLap: (snapshot: Record<string, unknown>) => snapshot.carIdxLap,
    carIdxLapDistPct: (snapshot: Record<string, unknown>) =>
      snapshot.carIdxLapDistPct,
  },
  useStandingsSelector: (
    selector: (snapshot: Record<string, unknown>) => unknown
  ) => selector(state.snapshot),
}));

vi.mock('./useSessionLapCount', () => ({
  useSessionLapCount: () => ({
    isFixedLapRace: false,
    totalLaps: 0,
    timeRemaining: 300,
    timeTotal: 1800,
    state: SessionState.Racing,
    sessionNum: 0,
  }),
}));

import { useClassLapEstimates } from './useClassLapEstimates';

type Standings = Parameters<typeof useClassLapEstimates>[0];

const standings = [
  ['A', [{ carIdx: 0, position: 1, lastLap: 5, fastestTime: 100 }]],
  ['B', [{ carIdx: 1, position: 2, lastLap: 5, fastestTime: 120 }]],
] as unknown as Standings;

const totals = () => {
  const { result } = renderHook(() => useClassLapEstimates(standings, true));
  return {
    A: result.current.A?.total ?? NaN,
    B: result.current.B?.total ?? NaN,
  };
};

describe('useClassLapEstimates with league mode', () => {
  beforeEach(() => {
    state.classEstLapTimes = [];
    state.hiddenDrivers = [{ CarIdx: 9, CarClassEstLapTime: 90 }];
    state.snapshot = {
      carIdxLap: [6, 6, 0, 0, 0, 0, 0, 0, 0, 7],
      carIdxLapDistPct: [0.5, 0.4, 0, 0, 0, 0, 0, 0, 0, 0.3],
    };
  });

  it('gives the shown P1 class no overrun without league positions', () => {
    const { A, B } = totals();
    expect(A).toBeCloseTo(300 / 100 + 5 + 0.5);
    const overrun = (Math.ceil(A) - A) * 100;
    expect(B).toBeCloseTo(300 / 120 + 5 + 0.4 + overrun / 120);
  });

  it('adds the hidden real leader’s overrun to every shown class', () => {
    state.snapshot.carIdxSimPosition = [2, 3, 0, 0, 0, 0, 0, 0, 0, 1];
    const leaderLaps = 300 / 90 + 6 + 0.3;
    const overrun = (Math.ceil(leaderLaps) - leaderLaps) * 90;

    const { A, B } = totals();
    expect(A).toBeCloseTo(300 / 100 + 5 + 0.5 + overrun / 100);
    expect(B).toBeCloseTo(300 / 120 + 5 + 0.4 + overrun / 120);
  });

  it('prefers the hidden leader’s best lap to its class estimate', () => {
    state.snapshot.carIdxSimPosition = [2, 3, 0, 0, 0, 0, 0, 0, 0, 1];
    state.snapshot.carIdxBestLapTime = [100, 120, 0, 0, 0, 0, 0, 0, 0, 100];
    const leaderLaps = 300 / 100 + 6 + 0.3;
    const overrun = (Math.ceil(leaderLaps) - leaderLaps) * 100;

    const { A } = totals();
    expect(A).toBeCloseTo(300 / 100 + 5 + 0.5 + overrun / 100);
  });

  it('takes the leader class from the real positions when it is shown', () => {
    state.snapshot.carIdxSimPosition = [3, 1, 0, 0, 0, 0, 0, 0, 0, 2];
    const { A, B } = totals();
    expect(B).toBeCloseTo(300 / 120 + 5 + 0.4);
    const overrun = (Math.ceil(B) - B) * 120;
    expect(A).toBeCloseTo(300 / 100 + 5 + 0.5 + overrun / 100);
  });
});
