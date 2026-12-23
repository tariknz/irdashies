import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { getWidgetDefaultConfig } from '@irdashies/types';
import {
  activeReactiveColumns,
  applyReactiveVisibility,
  reactiveVisibilityKey,
  useReactiveColumns,
  type ReactiveConfig,
  type ReactiveRow,
} from './reactiveColumns';

const config = (
  reactiveColumns: string[],
  extra: Record<string, unknown> = {}
) =>
  ({
    reactiveColumns,
    pitStatus: { enabled: true },
    iratingChange: { enabled: true },
    gap: { enabled: true },
    lastTime: { enabled: true },
    lapTimeDeltas: { enabled: true, numLaps: 3 },
    displayOrder: ['position', 'driverName', 'pitStatus', 'gap'],
    driverName: { enabled: true, showStatusBadges: true },
    ...extra,
  }) as ReactiveConfig & Record<string, { enabled?: boolean } | unknown>;

/** A car on track, never pitted: nothing for the PIT column to show. */
const car = (
  carIdx: number,
  extra: Partial<ReactiveRow> = {}
): ReactiveRow => ({
  carIdx,
  onPitRoad: false,
  carTrackSurface: 3,
  prevCarTrackSurface: 3,
  lastLap: 5,
  currentSessionType: 'Race',
  ...extra,
});

const visible = (
  cfg: ReturnType<typeof config>,
  rows: ReactiveRow[],
  column: string
) => {
  const key = reactiveVisibilityKey(activeReactiveColumns(cfg), rows, {
    config: cfg,
  });
  const next = applyReactiveVisibility(cfg, key) as Record<
    string,
    { enabled?: boolean }
  >;
  return !!next[column]?.enabled;
};

describe('reactive columns', () => {
  it('are off for new and existing profiles until the user turns one on', () => {
    expect(getWidgetDefaultConfig('standings').reactiveColumns).toEqual([]);
    expect(getWidgetDefaultConfig('relative').reactiveColumns).toEqual([]);
    expect(activeReactiveColumns({})).toEqual([]);
  });

  it('ignore a column left reactive but switched off', () => {
    const cfg = config(['pitStatus', 'gap'], { gap: { enabled: false } });
    expect(activeReactiveColumns(cfg)).toEqual(['pitStatus']);
  });

  it('hide a column until some driver has data for it', () => {
    const cfg = config(['gap']);
    expect(visible(cfg, [car(1), car(2)], 'gap')).toBe(false);
    expect(visible(cfg, [car(1), car(2, { gap: 1.2 })], 'gap')).toBe(true);
  });

  it('leave columns that are not reactive alone', () => {
    const cfg = config(['gap']);
    expect(visible(cfg, [car(1)], 'lastTime')).toBe(true);
  });

  it('keep the Tyre column hidden while every compound is unknown', () => {
    const cfg = config(['compound'], { compound: { enabled: true } });
    // LMU reports an unknown compound as -1, which the cell does not draw.
    const unknown = car(1, { tireCompound: -1 });
    const unknownWheels = car(2, {
      tireCompound: -1,
      wheelCompounds: [-1, -1, -1, -1],
    });
    expect(visible(cfg, [unknown, unknownWheels], 'compound')).toBe(false);
    expect(
      visible(cfg, [unknown, car(3, { tireCompound: 0 })], 'compound')
    ).toBe(true);
    // A mixed set shows its four wheels even with one unknown.
    expect(
      visible(
        cfg,
        [car(4, { tireCompound: -1, wheelCompounds: [-1, 1, 1, 1] })],
        'compound'
      )
    ).toBe(true);
  });
  describe('PIT column', () => {
    const cfg = config(['pitStatus']);

    it('stays hidden while no car has a pit status', () => {
      expect(visible(cfg, [car(1), car(2)], 'pitStatus')).toBe(false);
    });

    it.each<[string, Partial<ReactiveRow>]>([
      ['a DNF', { dnf: true }],
      ['a pit request before entry', { pitRequested: true }],
      ['a tow', { carTrackSurface: 1, prevCarTrackSurface: 3 }],
      ['a car in its pit stall', { onPitRoad: true, carTrackSurface: 2 }],
      ['a past stop', { lastPitLap: 3 }],
    ])('shows for %s, as the cell draws it', (_, status) => {
      expect(visible(cfg, [car(1), car(7, status)], 'pitStatus')).toBe(true);
    });

    it('shows an LMU retirement when the name cell does not', () => {
      const retired = [car(1), car(7, { finishState: 'DNF' })];
      expect(visible(cfg, retired, 'pitStatus')).toBe(false);

      const noBadges = config(['pitStatus'], {
        driverName: { enabled: true, showStatusBadges: false },
      });
      expect(visible(noBadges, retired, 'pitStatus')).toBe(true);
    });
  });

  it('grow lap deltas one column per lap of data, up to the setting', () => {
    const cfg = config(['lapTimeDeltas']);
    const laps = (deltas: number[]) => {
      const key = reactiveVisibilityKey(
        ['lapTimeDeltas'],
        [car(1, { lapTimeDeltas: deltas })],
        { config: cfg }
      );
      return applyReactiveVisibility(cfg, key).lapTimeDeltas;
    };
    expect(laps([])).toMatchObject({ enabled: false });
    expect(laps([0.4])).toMatchObject({ enabled: true, numLaps: 1 });
    expect(laps([0.4, -0.1])).toMatchObject({ enabled: true, numLaps: 2 });
    expect(laps([0.4, -0.1, 0.2, 0.3])).toMatchObject({ numLaps: 3 });
  });
});

describe('useReactiveColumns', () => {
  it('reveals recorded tyres when current compounds are unknown', () => {
    let publish: (
      snapshot: import('@irdashies/types').TyreHistoryUpdate
    ) => void = vi.fn();
    vi.stubGlobal('channelBridge', {
      subscribe: (_: string, next: typeof publish) => {
        publish = next;
        return () => undefined;
      },
    });
    const cfg = config(['compound'], {
      compound: { enabled: true, history: 'all' },
    });
    const { result, unmount } = renderHook(() =>
      useReactiveColumns(cfg, () => [car(1, { tireCompound: -1 })], {})
    );
    try {
      expect(result.current.settings?.compound?.enabled).toBe(false);
      act(() =>
        publish({
          cars: { 2: { count: 1, all: [0], changes: [0] } },
          countsAvailable: false,
        })
      );
      expect(result.current.settings?.compound?.enabled).toBe(false);
      act(() =>
        publish({
          cars: { 1: { count: 1, all: [0], changes: [0] } },
          countsAvailable: false,
        })
      );
      expect(result.current.settings?.compound?.enabled).toBe(true);
    } finally {
      unmount();
      vi.unstubAllGlobals();
    }
  });

  it('does no work and keeps a fixed width with no reactive column', () => {
    const rows = vi.fn(() => [car(1)]);
    const cfg = config([]);
    const { result } = renderHook(() => useReactiveColumns(cfg, rows, {}));
    expect(result.current).toEqual({ settings: cfg, fitContent: false });
    expect(result.current.settings).toBe(cfg);
    expect(rows).not.toHaveBeenCalled();
  });

  it('keeps rendering at fixed width for a malformed saved preference', () => {
    const cfg = config([], { reactiveColumns: { pitStatus: true } });
    const rows = vi.fn(() => [car(1)]);
    const { result } = renderHook(() => useReactiveColumns(cfg, rows, {}));
    expect(result.current).toEqual({ settings: cfg, fitContent: false });
    expect(rows).not.toHaveBeenCalled();
  });

  it('fits the content while a reactive column is switched on', () => {
    const { result } = renderHook(() =>
      useReactiveColumns(config(['gap']), () => [car(1)], {})
    );
    expect(result.current.fitContent).toBe(true);
    expect(
      (result.current.settings as Record<string, { enabled?: boolean }>).gap
        .enabled
    ).toBe(false);
  });

  it('keeps the same settings while new data leaves the same columns visible', () => {
    const cfg = config(['gap']);
    let rows = [car(1, { gap: 1.2 })];
    const { result, rerender } = renderHook(() =>
      useReactiveColumns(cfg, () => rows, {})
    );
    const first = result.current.settings;
    rows = [car(1, { gap: 1.5 })];
    rerender();
    expect(result.current.settings).toBe(first);
  });
});
