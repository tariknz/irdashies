import { describe, it, expect, beforeEach, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import type { StandingsWidgetSettings } from '@irdashies/types';
import { getWidgetDefaultConfig } from '@irdashies/types';
import { mountFixture } from '../../../testing/renderWithFixture';
import type { ReplayFixture } from '../../../testing/replayFixture';
import roadAmerica from '../../../../test-data/fixtures/multiclass-road-america.json';
import {
  useDriverStandings,
  useDriverStandingsWithExcluded,
} from './useDriverStandings';
import { useDriverLivePositions } from './useDriverLivePositions';

const fixture = roadAmerica as unknown as ReplayFixture;

const config = (
  overrides: Partial<StandingsWidgetSettings['config']> = {}
): StandingsWidgetSettings['config'] => ({
  ...(getWidgetDefaultConfig('standings') as StandingsWidgetSettings['config']),
  ...overrides,
});

const flatten = <T,>(grouped: [string, T[]][]): T[] =>
  grouped.flatMap(([, drivers]) => drivers);

it.each([
  {
    pct: 0.53,
    livePositions: true,
    displayMode: 'time' as const,
    expected: 97,
  },
  {
    pct: 0.53,
    livePositions: true,
    displayMode: 'laps' as const,
    expected: 97,
  },
  {
    pct: 0.49,
    livePositions: true,
    displayMode: 'time' as const,
    expected: 101,
  },
  {
    pct: 0.49,
    livePositions: true,
    displayMode: 'laps' as const,
    expected: { value: undefined, laps: -1 },
  },
  {
    pct: 0.49,
    livePositions: false,
    displayMode: 'time' as const,
    expected: 97,
  },
])(
  'assembles the P10/P11 interval with P11 at $pct, display $displayMode and live positions $livePositions',
  ({ pct, livePositions, displayMode, expected }) => {
    const drivers = Array.from({ length: 11 }, (_, i) => ({
      CarIdx: i,
      UserName: `Driver ${i}`,
      CarNumber: `${i + 1}`,
      CarClassID: 1,
      CarClassShortName: 'GT3',
      CarClassEstLapTime: 100,
    }));
    const pcts = drivers.map((_, i) => (i === 10 ? pct : 0.8 - i / 30));
    const laps = drivers.map((_, i) => (i === 10 ? 9 : 10));
    const capture: ReplayFixture = {
      ...fixture,
      driverInfo: { DriverCarIdx: '9', PaceCarIdx: '-1' },
      drivers,
      sessions: [
        {
          SessionNum: 0,
          SessionType: 'Race',
          ResultsPositions: drivers.map((_, i) => ({
            CarIdx: i,
            Position: i + 1,
            ClassPosition: i,
            LapsComplete: laps[i] - 1,
            FastestTime: 100,
            LastTime: 100,
          })),
        },
      ],
      frames: [
        {
          SessionTime: 1000,
          SessionNum: 0,
          SessionState: 4,
          CamCarIdx: 9,
          CarIdxLap: laps,
          CarIdxLapCompleted: laps.map((lap) => lap - 1),
          CarIdxLapDistPct: pcts,
          CarIdxEstTime: pcts.map((pct) => pct * 100),
          CarIdxF2Time: drivers.map((_, i) => (i === 10 ? 127 : (i * 30) / 9)),
          CarIdxClass: drivers.map(() => 1),
          CarIdxTrackSurface: drivers.map(() => 3),
          CarIdxOnPitRoad: drivers.map(() => false),
        },
      ],
    };
    const harness = mountFixture(capture);
    const { result } = renderHook(
      () =>
        useDriverStandings(
          config({
            gap: { enabled: false },
            interval: { enabled: true, displayMode },
          }),
          { showAll: true, livePositions }
        ),
      { wrapper: harness.wrapper }
    );
    const rows = flatten(result.current);
    expect(rows.find((driver) => driver.carIdx === 9)?.classPosition).toBe(10);
    expect(rows.find((driver) => driver.carIdx === 10)?.classPosition).toBe(11);
    const interval = rows.find((driver) => driver.carIdx === 10)?.interval;
    if (typeof expected === 'number') expect(interval).toBeCloseTo(expected, 3);
    else expect(interval).toEqual(expected);
  }
);

it('keeps the grid interval while the race has no live order yet', () => {
  const drivers = Array.from({ length: 11 }, (_, i) => ({
    CarIdx: i,
    UserName: `Driver ${i}`,
    CarNumber: `${i + 1}`,
    CarClassID: 1,
    CarClassShortName: 'GT3',
    CarClassEstLapTime: 100,
  }));
  const pcts = drivers.map((_, i) => 0.6 - i / 400);
  const staleLaps = drivers.map((_, i) => (i === 9 ? 4 : 0));
  const capture: ReplayFixture = {
    ...fixture,
    driverInfo: { DriverCarIdx: '9', PaceCarIdx: '-1' },
    drivers,
    sessions: [
      {
        SessionNum: 0,
        SessionType: 'Race',
        ResultsPositions: drivers.map((_, i) => ({
          CarIdx: i,
          Position: i + 1,
          ClassPosition: i,
          LapsComplete: 0,
          FastestTime: -1,
          LastTime: -1,
        })),
      },
    ],
    frames: [
      {
        SessionTime: 1000,
        SessionNum: 0,
        SessionState: 3,
        CamCarIdx: 9,
        CarIdxLap: staleLaps,
        CarIdxLapCompleted: drivers.map(() => -1),
        CarIdxLapDistPct: pcts,
        CarIdxEstTime: pcts.map((pct) => pct * 100),
        CarIdxF2Time: drivers.map(() => 0),
        CarIdxClass: drivers.map(() => 1),
        CarIdxTrackSurface: drivers.map(() => 3),
        CarIdxOnPitRoad: drivers.map(() => false),
      },
    ],
  };
  const harness = mountFixture(capture);
  const { result } = renderHook(
    () =>
      useDriverStandings(
        config({
          gap: { enabled: true },
          interval: { enabled: true, displayMode: 'time' },
        }),
        { showAll: true, livePositions: true }
      ),
    { wrapper: harness.wrapper }
  );
  const interval = flatten(result.current).find(
    (driver) => driver.carIdx === 10
  )?.interval;
  expect(interval).toBeTypeOf('number');
  expect(interval).toBeLessThan(5);
});

/**
 * The standings assembly behind the Standings widget and Gantry. It groups by
 * class, slices the field down to what a widget shows, and augments with gap,
 * interval and position change — none of which was covered before.
 */
describe('class standings over a real multiclass field', () => {
  let harness: ReturnType<typeof mountFixture>;

  beforeEach(() => {
    harness = mountFixture(fixture);
  });

  it('groups the field into its three classes', () => {
    const { result } = renderHook(
      () => useDriverStandings(config(), { showAll: true }),
      { wrapper: harness.wrapper }
    );

    const names = result.current
      .map(([, drivers]) => drivers[0]?.carClass.name)
      .filter(Boolean);
    expect(new Set(names)).toEqual(new Set(['GTP', 'Dallara P217', 'IMSA23']));
  });

  it('puts every driver in exactly one class group', () => {
    const { result } = renderHook(
      () => useDriverStandings(config(), { showAll: true }),
      { wrapper: harness.wrapper }
    );

    const all = flatten(result.current);
    const carIdxs = all.map((d) => d.carIdx);
    expect(new Set(carIdxs).size).toBe(carIdxs.length);
    expect(all.length).toBeGreaterThan(50);
  });

  it('uses live class positions when a caller asks for them', () => {
    // Broadcast asks for live positions whatever the Standings widget is set
    // to, so mid-lap overtakes show at once.
    const { result } = renderHook(
      () => ({
        standings: useDriverStandings(config({ useLivePosition: false }), {
          showAll: true,
          livePositions: true,
        }),
        live: useDriverLivePositions({ enabled: true }),
      }),
      { wrapper: harness.wrapper }
    );

    const drivers = flatten(result.current.standings).filter(
      (d) => result.current.live[d.carIdx] > 0
    );
    expect(drivers.length).toBeGreaterThan(0);
    for (const d of drivers) {
      expect(d.classPosition).toBe(result.current.live[d.carIdx]);
    }
  });

  it('orders each class by class position', () => {
    const { result } = renderHook(
      () => useDriverStandings(config(), { showAll: true }),
      { wrapper: harness.wrapper }
    );

    for (const [, drivers] of result.current) {
      const positions = drivers
        .map((d) => d.classPosition)
        .filter((p): p is number => typeof p === 'number' && p > 0);
      const sorted = [...positions].sort((a, b) => a - b);
      expect(positions).toEqual(sorted);
    }
  });

  it('gives the class leader no gap and everyone behind a growing one', () => {
    const { result } = renderHook(
      () =>
        useDriverStandings(config({ gap: { enabled: true } }), {
          showAll: true,
        }),
      { wrapper: harness.wrapper }
    );

    let sawAGap = false;
    for (const [, drivers] of result.current) {
      if (drivers.length < 2) continue;
      // The class leader shows a dash rather than zero.
      expect(drivers[0].gap?.value).toBeUndefined();

      // Only cars on the lead lap can be compared this way. Once a car is laps
      // down its gap is dominated by the laps it has lost, and retirements sit
      // in the order on their last known position rather than a time.
      const leadLapGaps = drivers
        .slice(1)
        .filter((d) => (d.gap?.laps ?? 0) === 0)
        .map((d) => d.gap?.value)
        .filter((g): g is number => typeof g === 'number');
      if (leadLapGaps.length > 1) {
        sawAGap = true;
        // Gap is to the class leader, so it grows down the running order.
        const sorted = [...leadLapGaps].sort((a, b) => a - b);
        expect(leadLapGaps).toEqual(sorted);
      }
    }
    // Guards against the whole assertion passing because nothing computed.
    expect(sawAGap).toBe(true);
  });

  it('adds the live intervals up into each gap, with P2 showing the same in both', () => {
    const { result } = renderHook(
      () =>
        useDriverStandings(
          config({
            gap: { enabled: true },
            interval: { enabled: true, displayMode: 'time' },
          }),
          { showAll: true, livePositions: true }
        ),
      { wrapper: harness.wrapper }
    );

    let p2Checked = 0;
    let othersChecked = 0;
    for (const [, drivers] of result.current) {
      drivers.forEach((driver, index) => {
        if (index === 0) return;
        if (index === 1) {
          expect(driver.gap?.value).toBe(driver.interval);
          if (driver.interval !== undefined) p2Checked++;
          return;
        }
        const previousGap = drivers[index - 1].gap?.value;
        if (typeof driver.interval !== 'number' || previousGap === undefined)
          return;
        expect(driver.gap?.value).toBeCloseTo(previousGap + driver.interval, 6);
        othersChecked++;
      });
    }
    expect(p2Checked).toBeGreaterThan(0);
    expect(othersChecked).toBeGreaterThan(5);
  });

  it('reports interval as the gap to the car ahead', () => {
    const { result } = renderHook(
      () =>
        useDriverStandings(
          config({
            gap: { enabled: false },
            interval: { enabled: true, displayMode: 'laps' },
          }),
          { showAll: true }
        ),
      { wrapper: harness.wrapper }
    );

    const intervals = flatten(result.current)
      .map((d) => d.interval)
      .filter((i): i is number => typeof i === 'number');

    expect(intervals.length).toBeGreaterThan(10);
    const lapIntervals = flatten(result.current)
      .map((d) => d.interval)
      .filter((i) => typeof i === 'object');
    expect(lapIntervals.length).toBeGreaterThan(0);
    for (const interval of lapIntervals) {
      expect(interval?.laps).toBeLessThanOrEqual(-1);
      expect(Number.isInteger(interval?.laps)).toBe(true);
    }
    // An interval is a gap between neighbours, so it is never larger than the
    // gap to the class leader for the same car.
    for (const [, drivers] of result.current) {
      for (const driver of drivers.slice(1)) {
        if (
          typeof driver.interval !== 'number' ||
          driver.gap?.value === undefined
        ) {
          continue;
        }
        expect(driver.interval).toBeLessThanOrEqual(driver.gap.value + 0.001);
      }
    }
  });

  it('switches interval display modes without changing the gap', () => {
    const initialProps: { displayMode?: 'time' | 'laps' } = {};
    const { result, rerender } = renderHook(
      ({ displayMode }: { displayMode?: 'time' | 'laps' }) =>
        useDriverStandings(
          config({
            gap: { enabled: true },
            interval: { enabled: true, displayMode },
          }),
          { showAll: true }
        ),
      { wrapper: harness.wrapper, initialProps }
    );
    const legacy = flatten(result.current);
    expect(legacy.every((driver) => typeof driver.interval !== 'object')).toBe(
      true
    );

    rerender({ displayMode: 'laps' });
    const lapped = flatten(result.current);
    expect(lapped.some((driver) => typeof driver.interval === 'object')).toBe(
      true
    );
    expect(lapped.map((driver) => driver.gap)).toEqual(
      legacy.map((driver) => driver.gap)
    );

    rerender({ displayMode: 'time' });
    expect(flatten(result.current).map((driver) => driver.interval)).toEqual(
      legacy.map((driver) => driver.interval)
    );
  });

  it('changes only displayed gaps when switching to player reference', () => {
    const { result } = renderHook(
      () => ({
        leader: useDriverStandings(
          config({ gap: { enabled: true }, interval: { enabled: true } }),
          { showAll: true }
        ),
        player: useDriverStandings(
          config({
            gap: { enabled: true, reference: 'player' },
            interval: { enabled: true },
          }),
          { showAll: true }
        ),
      }),
      { wrapper: harness.wrapper }
    );
    const leader = flatten(result.current.leader);
    const player = flatten(result.current.player);
    expect(player.map((driver) => ({ ...driver, gap: undefined }))).toEqual(
      leader.map((driver) => ({ ...driver, gap: undefined }))
    );
    expect(player.find((d) => d.isPlayer)?.gap).toEqual({ value: 0, laps: 0 });
    expect(player.some((d) => (d.gap?.value ?? 0) < 0)).toBe(true);
    expect(player.some((d) => (d.gap?.value ?? 0) > 0)).toBe(true);
  });

  it('records player gaps and intervals through the performance bridge', () => {
    const previous = window.rendererPerfBridge;
    const recordMeasure = vi.fn();
    window.rendererPerfBridge = { recordMeasure };
    try {
      renderHook(
        () =>
          useDriverStandings(
            config({
              gap: { enabled: true, reference: 'player' },
              interval: { enabled: true },
            }),
            { showAll: true, livePositions: true }
          ),
        { wrapper: harness.wrapper }
      );
      expect(recordMeasure).toHaveBeenCalledWith(
        'standingsPlayerGaps',
        expect.any(Number)
      );
      expect(recordMeasure).toHaveBeenCalledWith(
        'standingsIntervals',
        expect.any(Number)
      );
    } finally {
      window.rendererPerfBridge = previous;
    }
  });

  it('uses the spectator camera car as the zero reference', () => {
    const cameraCarIdx = 5;
    const spectating = mountFixture({
      ...fixture,
      frames: fixture.frames.map((frame) => ({
        ...frame,
        CamCarIdx: cameraCarIdx,
      })),
    });
    expect(cameraCarIdx).not.toBe(harness.focusCarIdx);
    const { result } = renderHook(
      () =>
        useDriverStandings(
          config({ gap: { enabled: true, reference: 'player' } }),
          { showAll: true }
        ),
      { wrapper: spectating.wrapper }
    );
    const focused = flatten(result.current).find((driver) => driver.isPlayer);
    expect(focused?.carIdx).toBe(cameraCarIdx);
    expect(focused?.gap).toEqual({ value: 0, laps: 0 });
  });

  it('works out position change against the qualifying grid', () => {
    const { result } = renderHook(
      () =>
        useDriverStandings(config({ positionChange: { enabled: true } }), {
          showAll: true,
        }),
      { wrapper: harness.wrapper }
    );

    const changes = flatten(result.current)
      .map((d) => d.positionChange)
      .filter((c): c is number => typeof c === 'number');

    expect(changes.length).toBeGreaterThan(10);
    // Somebody gained and somebody lost; an all-zero column would mean the
    // qualifying results never reached the calculation.
    expect(changes.some((c) => c > 0)).toBe(true);
    expect(changes.some((c) => c < 0)).toBe(true);
  });

  it('slices the field down when showAll is off', () => {
    const { result: all } = renderHook(
      () => useDriverStandings(config(), { showAll: true }),
      { wrapper: harness.wrapper }
    );
    const { result: sliced } = renderHook(
      () => useDriverStandings(config(), { showAll: false }),
      { wrapper: harness.wrapper }
    );

    expect(flatten(sliced.current).length).toBeLessThan(
      flatten(all.current).length
    );
  });

  it('keeps the player in the sliced view', () => {
    const { result } = renderHook(
      () => useDriverStandings(config(), { showAll: false }),
      { wrapper: harness.wrapper }
    );

    const player = flatten(result.current).find((d) => d.isPlayer);
    expect(player).toBeTruthy();
    expect(player?.carIdx).toBe(harness.focusCarIdx);
  });

  it('leaves the pace car out of the standings', () => {
    const paceCarIdx = Number(
      fixture.drivers.find((d) => Number(d.CarIsPaceCar) === 1)?.CarIdx ?? -1
    );
    expect(paceCarIdx).toBeGreaterThanOrEqual(0);

    const { result } = renderHook(
      () => useDriverStandings(config(), { showAll: true }),
      { wrapper: harness.wrapper }
    );

    const carIdxs = flatten(result.current).map((d) => d.carIdx);
    expect(carIdxs).not.toContain(paceCarIdx);
  });
});

describe('excluded cars over a real multiclass field', () => {
  let harness: ReturnType<typeof mountFixture>;
  const gapConfig = () =>
    config({ gap: { enabled: true }, interval: { enabled: true } });

  beforeEach(() => {
    harness = mountFixture(fixture);
  });

  const leaders = () => {
    const { result } = renderHook(
      () => useDriverStandings(gapConfig(), { showAll: true }),
      { wrapper: harness.wrapper }
    );
    return result.current;
  };

  it('gives identical output with no set or an empty one', () => {
    const { result } = renderHook(
      () => ({
        none: useDriverStandings(gapConfig(), { showAll: true }),
        empty: useDriverStandings(gapConfig(), {
          showAll: true,
          excludedCarIdxs: new Set<number>(),
        }),
      }),
      { wrapper: harness.wrapper }
    );
    expect(result.current.empty).toEqual(result.current.none);
  });

  it('drops the excluded car and renumbers the field behind it', () => {
    const before = flatten(leaders());
    const overallLeader = before.find((d) => d.position === 1);
    expect(overallLeader).toBeTruthy();
    const excluded = new Set([overallLeader?.carIdx ?? -1]);

    const { result } = renderHook(
      () =>
        useDriverStandingsWithExcluded(gapConfig(), {
          showAll: true,
          excludedCarIdxs: excluded,
        }),
      { wrapper: harness.wrapper }
    );

    const after = flatten(result.current.groups);
    expect(after.map((d) => d.carIdx)).not.toContain(overallLeader?.carIdx);
    expect(after.length).toBe(before.length - 1);

    const ranked = after
      .map((d) => d.position)
      .filter((p): p is number => typeof p === 'number')
      .sort((a, b) => a - b);
    expect(ranked).toEqual(ranked.map((_, i) => i + 1));

    const leaderClass = result.current.groups.find(([classId]) =>
      before.some(
        (d) =>
          d.carIdx === overallLeader?.carIdx &&
          String(d.carClass.id) === classId
      )
    );
    const classPositions = (leaderClass?.[1] ?? [])
      .map((d) => d.classPosition)
      .filter((p): p is number => typeof p === 'number');
    expect(classPositions).toEqual(classPositions.map((_, i) => i + 1));

    expect(result.current.excluded.map((d) => d.carIdx)).toEqual([
      overallLeader?.carIdx,
    ]);
    const [safetyCar] = result.current.excluded;
    expect(safetyCar.position).toBeUndefined();
    expect(safetyCar.classPosition).toBeUndefined();
    expect(safetyCar.gap).toBeUndefined();
    expect(safetyCar.interval).toBeUndefined();
  });

  it('measures gaps to the first real competitor', () => {
    const before = leaders();
    const [classId, classRows] =
      before.find(([, rows]) => rows.length > 2) ?? before[0];
    const classLeader = classRows[0];
    const excluded = new Set([classLeader.carIdx]);

    const { result } = renderHook(
      () =>
        useDriverStandings(gapConfig(), {
          showAll: true,
          excludedCarIdxs: excluded,
        }),
      { wrapper: harness.wrapper }
    );

    const rows = result.current.find(([id]) => id === classId)?.[1] ?? [];
    expect(rows[0].carIdx).toBe(classRows[1].carIdx);
    expect(rows[0].classPosition).toBe(1);
    expect(rows[0].gap?.value).toBeUndefined();
    expect(classRows[1].gap?.value).toBeDefined();
  });

  it('works out places gained against a renumbered grid', () => {
    const before = leaders();
    const { result: withChange } = renderHook(
      () =>
        useDriverStandings(config({ positionChange: { enabled: true } }), {
          showAll: true,
        }),
      { wrapper: harness.wrapper }
    );
    const changed = flatten(withChange.current);
    const [classId, classRows] =
      before.find(([, rows]) => rows.length > 2) ?? before[0];
    const excluded = new Set([classRows[0].carIdx]);

    const { result } = renderHook(
      () =>
        useDriverStandings(config({ positionChange: { enabled: true } }), {
          showAll: true,
          excludedCarIdxs: excluded,
        }),
      { wrapper: harness.wrapper }
    );

    const rows = result.current.find(([id]) => id === classId)?.[1] ?? [];
    for (const row of rows) {
      const original = changed.find((d) => d.carIdx === row.carIdx);
      if (
        row.positionChange === undefined ||
        original?.positionChange === undefined ||
        original.classPosition === undefined ||
        row.classPosition === undefined
      )
        continue;
      const gridBefore = original.classPosition + original.positionChange;
      const gridAfter = row.classPosition + row.positionChange;
      expect(gridBefore - gridAfter).toBeGreaterThanOrEqual(0);
      expect(gridBefore - gridAfter).toBeLessThanOrEqual(1);
    }
  });

  it('marks no row as focus when the focus car is excluded', () => {
    const { result } = renderHook(
      () =>
        useDriverStandingsWithExcluded(gapConfig(), {
          showAll: true,
          excludedCarIdxs: new Set([harness.focusCarIdx]),
        }),
      { wrapper: harness.wrapper }
    );
    expect(flatten(result.current.groups).some((d) => d.isPlayer)).toBe(false);
    expect(result.current.excluded[0]?.carIdx).toBe(harness.focusCarIdx);
  });

  it('re-ranks live class positions around the excluded car', () => {
    const { result: live } = renderHook(
      () =>
        useDriverStandings(gapConfig(), { showAll: true, livePositions: true }),
      { wrapper: harness.wrapper }
    );
    const [classId, classRows] =
      live.current.find(([, rows]) => rows.length > 2) ?? live.current[0];
    const excluded = new Set([classRows[1].carIdx]);

    const { result } = renderHook(
      () =>
        useDriverStandings(gapConfig(), {
          showAll: true,
          livePositions: true,
          excludedCarIdxs: excluded,
        }),
      { wrapper: harness.wrapper }
    );
    const rows = result.current.find(([id]) => id === classId)?.[1] ?? [];
    expect(rows.map((d) => d.classPosition)).toEqual(rows.map((_, i) => i + 1));
    expect(rows.map((d) => d.carIdx)).toEqual(
      classRows.filter((d) => !excluded.has(d.carIdx)).map((d) => d.carIdx)
    );
  });
});
