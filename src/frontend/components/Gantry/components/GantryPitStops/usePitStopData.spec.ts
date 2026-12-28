import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PitStopsSnapshot } from '@irdashies/types';
import type { useLeagueView } from '@irdashies/context';
import { usePitStopData } from './usePitStopData';

const mocks = vi.hoisted(() => ({
  replayVersion: 0,
  view: undefined as ReturnType<typeof useLeagueView>,
  snapshot: null as PitStopsSnapshot | null,
  standingsByClass: [] as unknown[],
  excludedCars: [] as unknown[],
}));

vi.mock('@irdashies/context', async (importOriginal) => ({
  leaguePitStops: (await importOriginal<typeof import('@irdashies/context')>())
    .leaguePitStops,
  useLeagueView: () => mocks.view,
  useReplayContextSnapshot: () =>
    mocks.replayVersion
      ? {
          mode: 'replayFile',
          subSessionId: '1001',
          version: mocks.replayVersion,
          provenance: mocks.replayVersion === 1 ? 'archived' : 'reconstructed',
        }
      : { mode: 'live' },
  useTrackStateSelector: () => 0,
  trackStateSelectors: { sessionNum: () => null },
  usePitStopsSnapshot: () => mocks.snapshot,
  useSessionDrivers: () => [],
}));
vi.mock('../../hooks/useGantrySessionData', () => ({
  useGantrySessionData: () => ({
    standingsByClass: mocks.standingsByClass,
    excludedCars: mocks.excludedCars,
  }),
}));
vi.mock('../../hooks/useGantrySettings', () => ({
  useGantrySettings: () => undefined,
}));
vi.mock('../../hooks/useGantrySessionHold', () => ({
  useHeld: <T>(value: T) => value,
}));

const snapshot = (version: number): PitStopsSnapshot => ({
  subSessionId: 1001,
  sessionNum: 0,
  sessionTime: 100,
  stops: [],
  version,
});

let clock = 0;

beforeEach(() => {
  clock = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => (clock += 1000));
  mocks.snapshot = snapshot(1);
  mocks.standingsByClass = [];
  mocks.excludedCars = [];
});

afterEach(() => vi.restoreAllMocks());

describe('usePitStopData', () => {
  it('keeps the timer baseline until a new snapshot arrives', () => {
    const { result, rerender } = renderHook(() => usePitStopData());
    const first = result.current.receivedAt;

    mocks.standingsByClass = [];
    rerender();
    expect(result.current.receivedAt).toBe(first);

    mocks.snapshot = snapshot(2);
    rerender();
    expect(result.current.receivedAt).toBeGreaterThan(first);
  });

  it('reloads the current pit session without displaying the other capture', async () => {
    const older = Promise.withResolvers<PitStopsSnapshot>();
    const newer = Promise.withResolvers<PitStopsSnapshot>();
    const original = {
      ...snapshot(1),
      stops: [4, 9].map((carIdx) => ({
        id: carIdx,
        carIdx,
        kind: 'service',
        lap: 5,
        entryTime: 50,
        exitTime: 80,
        driverNameIn: 'Anna',
        driverNameOut: 'Anna',
        classPositionIn: 4,
        classPositionOut: 5,
        leagueClass: 'cup/pro',
        leagueClassPositionIn: 1,
        leagueClassPositionOut: 2,
      })),
    };
    const getStops = vi
      .fn()
      .mockResolvedValueOnce(original)
      .mockReturnValueOnce(older.promise)
      .mockReturnValueOnce(newer.promise);
    mocks.replayVersion = 1;
    window.replayRebuildBridge = {
      getStops,
      selectCapture: vi.fn(),
      start: vi.fn(),
      resume: vi.fn(),
      cancel: vi.fn(),
      finishScan: vi.fn(),
    };
    try {
      const { result, rerender } = renderHook(() => usePitStopData());
      await waitFor(() => expect(result.current.sessionNum).toBe(0));
      expect(result.current.rows).toHaveLength(2);
      mocks.view = {
        classOf: new Map(),
        classKeyOf: new Map([[4, 'cup/pro']]),
        hidden: new Set([9]),
        nicknames: new Map([['Anna', 'Ace']]),
      };
      rerender();
      expect(result.current.rows.map((row) => row.stop)).toMatchObject([
        {
          carIdx: 4,
          driverNameIn: 'Ace',
          driverNameOut: 'Ace',
          classPositionIn: 1,
          classPositionOut: 2,
        },
      ]);
      mocks.view = undefined;
      rerender();
      expect(result.current.rows).toHaveLength(2);
      expect(result.current.rows[0].stop.driverNameIn).toBe('Anna');
      mocks.replayVersion = 2;
      rerender();
      expect(result.current.sessionNum).toBeNull();
      // A rescan advances the context version with the same provenance.
      mocks.replayVersion = 3;
      rerender();
      expect(result.current.sessionNum).toBeNull();
      await act(async () => {
        newer.resolve({
          ...snapshot(3),
          stops: [original.stops[1] as PitStopsSnapshot['stops'][number]],
        });
      });
      expect(result.current.rows.map((row) => row.stop.carIdx)).toEqual([9]);
      await act(async () => {
        older.resolve(snapshot(2));
      });
      expect(result.current.rows.map((row) => row.stop.carIdx)).toEqual([9]);
      expect(getStops.mock.calls).toEqual([
        [1, 0],
        [2, 0],
        [3, 0],
      ]);
    } finally {
      mocks.replayVersion = 0;
      mocks.view = undefined;
      window.replayRebuildBridge = undefined;
    }
  });
  it('drops the stops of excluded cars', () => {
    const stop = (id: number, carIdx: number) =>
      ({
        id,
        carIdx,
        kind: 'service',
        lap: 5,
        entryTime: 50,
        exitTime: 80,
        stallTime: 60,
        stallSeconds: 10,
        stallEnteredAt: null,
        classPositionIn: 2,
        classPositionOut: 3,
      }) as unknown as PitStopsSnapshot['stops'][number];
    mocks.snapshot = { ...snapshot(3), stops: [stop(1, 4), stop(2, 9)] };
    mocks.excludedCars = [{ carIdx: 9 }];

    const { result } = renderHook(() => usePitStopData());

    expect(result.current.rows.map((row) => row.stop.carIdx)).toEqual([4]);
  });
});
