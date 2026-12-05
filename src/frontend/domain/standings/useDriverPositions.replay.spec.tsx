import { describe, it, expect, beforeEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useSessionStore } from '@irdashies/context';
import {
  defaultDashboard,
  getWidgetDefaultConfig,
  type SessionQualifyPosition,
  type StandingsWidgetSettings,
} from '@irdashies/types';
import { mountFixture } from '../../../testing/renderWithFixture';
import type { ReplayFixture } from '../../../testing/replayFixture';
import roadAmerica from '../../../../test-data/fixtures/multiclass-road-america.json';
import { useDriverStandings, useCarState } from './useDriverPositions';
import { useDriverRelatives } from './useDriverRelatives';
import { useDriverStandings as useClassStandings } from './useDriverStandings';
import type { Standings } from './createStandings';

const fixture = roadAmerica as unknown as ReplayFixture;

it.each([
  { sessionType: 'Practice', timedDrivers: 0, expectedClassPosition: 30 },
  { sessionType: 'Practice', timedDrivers: 28, expectedClassPosition: 30 },
  { sessionType: 'Practice', timedDrivers: 30, expectedClassPosition: 30 },
  { sessionType: 'Lone Qualify', timedDrivers: 0, expectedClassPosition: 1 },
  { sessionType: 'Open Qualify', timedDrivers: 0, expectedClassPosition: 1 },
])(
  'shows the spectated car at class P$expectedClassPosition in $sessionType with $timedDrivers drivers in the class results',
  ({ sessionType, timedDrivers, expectedClassPosition }) => {
    const drivers = fixture.drivers.slice(0, 31).map((driver, index) => ({
      ...driver,
      CarIdx: index,
      CarNumber: String(index + 1),
      CarClassID: index === 0 ? 2 : 1,
    }));
    const harness = mountFixture(
      {
        ...fixture,
        driverInfo: { DriverCarIdx: '0', PaceCarIdx: '-1' },
        drivers: [...drivers].reverse(),
        qualifying: [
          { CarIdx: 30, Position: 1, ClassPosition: 0, FastestTime: 99 },
        ],
        sessions: [
          {
            SessionNum: 0,
            SessionType: sessionType,
            ResultsPositions: drivers
              .slice(0, timedDrivers === 0 ? 0 : timedDrivers + 1)
              .map((driver, index) => ({
                CarIdx: driver.CarIdx,
                Position: index + 1,
                ClassPosition: Math.max(0, index - 1),
                FastestTime: 100 + index,
              })),
          },
        ],
        frames: [
          {
            ...fixture.frames[0],
            SessionNum: 0,
            CamCarIdx: 30,
            CarIdxBestLapTime: drivers.map(() => -1),
            CarIdxPosition: drivers.map((_, i) => i + 1),
            CarIdxClassPosition: drivers.map((_, i) =>
              i === 30 ? 1 : Math.max(1, i)
            ),
            CarIdxLapDistPct: drivers.map((_, i) => i / 31),
            CarIdxTrackSurface: drivers.map(() => 3),
          },
        ],
      },
      {
        dashboard: {
          ...defaultDashboard,
          widgets: defaultDashboard.widgets.map((widget) =>
            widget.id === 'relative' || widget.id === 'standings'
              ? {
                  ...widget,
                  config: { ...widget.config, useLivePosition: true },
                }
              : widget
          ),
        },
      }
    );

    const { result } = renderHook(
      () => ({
        relative: useDriverRelatives({ buffer: 3 }),
        standings: useClassStandings(standingsConfig, { showAll: true }),
      }),
      { wrapper: harness.wrapper }
    );
    const expected = {
      carIdx: 30,
      classPosition: expectedClassPosition,
      isPlayer: true,
    };
    expect(
      result.current.standings
        .flatMap(([, rows]) => rows)
        .find((row) => row.isPlayer)
    ).toMatchObject({
      ...expected,
      ...(sessionType === 'Practice'
        ? { position: 31 }
        : { position: 1, fastestTime: 99 }),
    });
    expect(result.current.relative.find((row) => row.isPlayer)).toMatchObject(
      expected
    );
  }
);

const standingsConfig: StandingsWidgetSettings['config'] = {
  ...(getWidgetDefaultConfig('standings') as StandingsWidgetSettings['config']),
  positionChange: { enabled: true },
};

const byCarIdx = (
  standings: Standings[],
  value: (s: Standings) => number | undefined
) =>
  new Map<number, number>(
    standings.flatMap((s) => {
      const v = value(s);
      return v === undefined ? [] : [[s.carIdx, v] as const];
    })
  );

const positionChange = (s: Standings) => s.positionChange;

// Position change plus current class position gives back the qualifying slot.
const impliedGridSlot = (s: Standings) =>
  s.positionChange === undefined || s.classPosition === undefined
    ? undefined
    : s.positionChange + s.classPosition;

const paceCarIdx = (f: ReplayFixture) =>
  Number(f.drivers.find((d) => Number(d.CarIsPaceCar) === 1)?.CarIdx ?? -1);

/**
 * The Relative widget's data assembly was the least covered code in the app
 * despite being what every relative overlay renders. These exercise it against
 * a real three-class field rather than hand-built arrays.
 */
describe('relative standings over a real multiclass field', () => {
  let harness: ReturnType<typeof mountFixture>;

  beforeEach(() => {
    harness = mountFixture(fixture);
  });

  it('builds a standing for every driver on the roster', () => {
    const { result } = renderHook(() => useDriverStandings(), {
      wrapper: harness.wrapper,
    });

    expect(result.current.length).toBeGreaterThan(50);
    // The roster carries the pace car, which has no class and is filtered out
    // of the widgets rather than named.
    const racers = result.current.filter(
      (s) => s.carIdx !== paceCarIdx(fixture)
    );
    for (const standing of racers) {
      expect(standing.carIdx).toBeGreaterThanOrEqual(0);
      expect(standing.driver.name).toBeTruthy();
      expect(standing.carClass.name).toBeTruthy();
    }
  });

  it('carries all three classes through with their own identity', () => {
    const { result } = renderHook(() => useDriverStandings(), {
      wrapper: harness.wrapper,
    });

    const classes = new Map(
      result.current
        .filter((s) => s.carIdx !== paceCarIdx(fixture))
        .map((s) => [s.carClass.name, s.carClass])
    );
    expect([...classes.keys()].sort()).toEqual([
      'Dallara P217',
      'GTP',
      'IMSA23',
    ]);
    // Distinct ids and colours, which is what the widgets group and tint by.
    const ids = new Set([...classes.values()].map((c) => c.id));
    const colors = new Set([...classes.values()].map((c) => c.color));
    expect(ids.size).toBe(3);
    expect(colors.size).toBe(3);
  });

  it('marks exactly one driver as the player', () => {
    const { result } = renderHook(() => useDriverStandings(), {
      wrapper: harness.wrapper,
    });

    const players = result.current.filter((s) => s.isPlayer);
    expect(players).toHaveLength(1);
    expect(players[0].carIdx).toBe(harness.focusCarIdx);
  });

  it('reports pit road and track state per car', () => {
    const { result } = renderHook(() => useCarState(), {
      wrapper: harness.wrapper,
    });

    const onTrack = result.current.filter((c) => c.onTrack);
    expect(onTrack.length).toBeGreaterThan(40);
    // The window was chosen with cars in the pits, so this is not vacuous.
    expect(result.current.some((c) => c.onPitRoad)).toBe(true);
  });

  it('centres the relative window on the player', () => {
    const { result } = renderHook(() => useDriverRelatives({ buffer: 3 }), {
      wrapper: harness.wrapper,
    });

    expect(result.current.length).toBeGreaterThan(0);
    const playerIndex = result.current.findIndex((r) => r.isPlayer);
    expect(playerIndex).toBeGreaterThanOrEqual(0);
    expect(result.current[playerIndex].carIdx).toBe(harness.focusCarIdx);
  });

  it('orders the relative window by track position, closest ahead first', () => {
    const { result } = renderHook(() => useDriverRelatives({ buffer: 3 }), {
      wrapper: harness.wrapper,
    });

    const pcts = result.current.map((r) => r.relativePct);
    // An empty window is trivially ordered, so assert there is one first.
    expect(pcts.length).toBeGreaterThan(1);
    for (let i = 1; i < pcts.length; i++) {
      expect(pcts[i]).toBeLessThanOrEqual(pcts[i - 1]);
    }
  });

  it('never returns more than the window size', () => {
    const buffer = 3;
    const { result } = renderHook(() => useDriverRelatives({ buffer }), {
      wrapper: harness.wrapper,
    });

    // Both bounds: an empty window would satisfy the upper one on its own.
    expect(result.current.length).toBeGreaterThan(1);
    expect(result.current.length).toBeLessThanOrEqual(buffer * 2 + 1);
  });

  it('reads the same qualifying grid as the Standings widget', () => {
    const { result: relative } = renderHook(() => useDriverStandings(), {
      wrapper: harness.wrapper,
    });
    const { result: standings } = renderHook(
      () => useClassStandings(standingsConfig, { showAll: true }),
      { wrapper: harness.wrapper }
    );

    const changes = [...byCarIdx(relative.current, positionChange).values()];
    // Two empty maps would compare equal, so require real gains and losses.
    expect(changes.some((c) => c > 0)).toBe(true);
    expect(changes.some((c) => c < 0)).toBe(true);
    // The widgets can disagree on a car's current class position, so compare
    // the grid slot each one implies rather than the change itself.
    expect(byCarIdx(relative.current, impliedGridSlot)).toEqual(
      byCarIdx(
        standings.current.flatMap(([, drivers]) => drivers),
        impliedGridSlot
      )
    );
  });

  it('uses the race grid when qualifying results are missing', () => {
    const { result: fromResults, unmount } = renderHook(
      () => useDriverStandings(),
      { wrapper: harness.wrapper }
    );
    const expected = byCarIdx(fromResults.current, positionChange);
    unmount();

    // Heat race formats leave QualifyResultsInfo.Results null and carry the
    // starting grid on the race session's QualifyPositions instead.
    const { session } = useSessionStore.getState();
    if (!session) throw new Error('fixture mounted no session');
    useSessionStore.setState({
      session: {
        ...session,
        QualifyResultsInfo: { ...session.QualifyResultsInfo, Results: null },
        SessionInfo: {
          ...session.SessionInfo,
          Sessions: session.SessionInfo?.Sessions?.map((s) =>
            s.SessionType === 'Race'
              ? {
                  ...s,
                  QualifyPositions: fixture.qualifying as
                    SessionQualifyPosition[] | undefined,
                }
              : s
          ),
        },
      },
    });

    const { result: fromGrid } = renderHook(() => useDriverStandings(), {
      wrapper: harness.wrapper,
    });

    expect(expected.size).toBeGreaterThan(0);
    expect(byCarIdx(fromGrid.current, positionChange)).toEqual(expected);
  });

  it('carries position change into the relative window', () => {
    const { result: field } = renderHook(() => useDriverStandings(), {
      wrapper: harness.wrapper,
    });
    const { result: relativeWindow } = renderHook(
      () => useDriverRelatives({ buffer: 3 }),
      { wrapper: harness.wrapper }
    );

    const expected = byCarIdx(field.current, positionChange);
    const graded = relativeWindow.current.filter((r) => expected.has(r.carIdx));
    // A window with no graded cars would pass the loop below trivially.
    expect(graded.length).toBeGreaterThan(0);
    for (const row of graded) {
      expect(row.positionChange).toBe(expected.get(row.carIdx));
    }
  });

  it('mixes classes in the relative window, as a real multiclass field does', () => {
    const { result } = renderHook(() => useDriverRelatives({ buffer: 5 }), {
      wrapper: harness.wrapper,
    });

    // Relative is proximity on track, not class, so a three class field should
    // put more than one class around the player.
    const classes = new Set(result.current.map((r) => r.carClass.name));
    expect(classes.size).toBeGreaterThan(1);
  });
});
