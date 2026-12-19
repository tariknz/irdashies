import { afterEach, describe, expect, it } from 'vitest';
import type {
  Driver,
  Incident,
  LapHistorySnapshot,
  PitStopRecord,
  PitStopsSnapshot,
  Session,
} from '@irdashies/types';
import {
  findSessionDriver,
  leagueDriverName,
  leagueIncidents,
  leagueLapHistory,
  leaguePitStops,
  leagueViewOf,
  resetLeagueView,
  useLeagueViewStore,
} from './leagueView';
import { useSessionStore } from './SessionStore';

const driver = (patch: Partial<Driver>): Driver =>
  ({ CarIsPaceCar: 0, IsSpectator: 0, ...patch }) as Driver;

const drivers = [
  driver({
    CarIdx: 0,
    CarClassID: 900000,
    SimCarClassID: 1,
    UserName: 'Ace',
    SimUserName: 'Anna',
    LeagueClassKey: 'cup/pro',
  }),
  driver({
    CarIdx: 1,
    CarClassID: 900000,
    SimCarClassID: 2,
    UserName: 'Ben',
    LeagueClassKey: 'cup/pro',
  }),
  driver({
    CarIdx: 2,
    CarClassID: 900001,
    SimCarClassID: 1,
    UserName: 'Cid',
    LeagueClassKey: 'cup/am',
  }),
];
const hidden = [driver({ CarIdx: 3, CarClassID: 1, UserName: 'Dan' })];
const view = leagueViewOf(drivers, hidden);

const history = (
  crossings: {
    car: number;
    lap: number;
    classPosition: number;
    position: number;
  }[],
  withPositions = true
): LapHistorySnapshot => {
  const capacity = 4;
  const carCount = 4;
  const count = new Array<number>(carCount).fill(0);
  const lap = new Array<number>(carCount * capacity).fill(0);
  const classPosition = lap.slice();
  const position = lap.slice();
  for (const crossing of crossings) {
    const slot = crossing.car * capacity + count[crossing.car];
    count[crossing.car] += 1;
    lap[slot] = crossing.lap;
    classPosition[slot] = crossing.classPosition;
    position[slot] = crossing.position;
  }
  return {
    carCount,
    capacity,
    count,
    start: new Array<number>(carCount).fill(0),
    lap,
    sessionTime: lap.slice(),
    classPosition,
    ...(withPositions ? { position } : {}),
    flags: lap.slice(),
    sessionNum: 0,
    version: 1,
  };
};

describe('leagueViewOf', () => {
  it('is undefined while league mode changes nothing', () => {
    expect(
      leagueViewOf([driver({ CarIdx: 0, UserName: 'A' })], [])
    ).toBeUndefined();
    expect(view?.classOf.get(1)).toBe(900000);
    expect(view?.hidden.has(3)).toBe(true);
    expect(view?.nicknames.get('Anna')).toBe('Ace');
  });
});

describe('leagueLapHistory', () => {
  it('ranks each lap by race order inside the league classes', () => {
    if (!view) throw new Error('no view');
    const snapshot = history([
      { car: 0, lap: 1, classPosition: 2, position: 3 },
      { car: 1, lap: 1, classPosition: 1, position: 1 },
      { car: 2, lap: 1, classPosition: 1, position: 2 },
      { car: 3, lap: 1, classPosition: 1, position: 4 },
      { car: 0, lap: 2, classPosition: 1, position: 1 },
      { car: 1, lap: 2, classPosition: 1, position: 2 },
    ]);
    const rebuilt = leagueLapHistory(snapshot, view);
    const at = (car: number, index: number) =>
      rebuilt.classPosition[car * snapshot.capacity + index];
    expect([at(0, 0), at(1, 0), at(2, 0), at(3, 0)]).toEqual([2, 1, 1, 0]);
    expect([at(0, 1), at(1, 1)]).toEqual([1, 2]);
    expect(snapshot.classPosition[0]).toBe(2);
    expect(rebuilt.lap).toBe(snapshot.lap);
  });

  it('ranks a crossing against the whole class, not only same-lap crossings', () => {
    if (!view) throw new Error('no view');
    const snapshot = history([
      { car: 0, lap: 4, classPosition: 1, position: 1 },
      { car: 1, lap: 1, classPosition: 1, position: 2 },
    ]);
    const timed = {
      ...snapshot,
      sessionTime: snapshot.sessionTime.map((_, slot) =>
        slot === 0 ? 100 : slot === snapshot.capacity ? 110 : 0
      ),
    };
    const rebuilt = leagueLapHistory(timed, view);
    expect([
      rebuilt.classPosition[0],
      rebuilt.classPosition[snapshot.capacity],
    ]).toEqual([1, 2]);
  });

  it('ranks by who crossed first when overall positions have moved since', () => {
    if (!view) throw new Error('no view');
    const snapshot = history([
      { car: 0, lap: 1, classPosition: 1, position: 5 },
      { car: 1, lap: 1, classPosition: 1, position: 5 },
    ]);
    const timed = {
      ...snapshot,
      sessionTime: snapshot.sessionTime.map((_, slot) =>
        slot === 0 ? 100 : slot === snapshot.capacity ? 101 : 0
      ),
    };
    const rebuilt = leagueLapHistory(timed, view);
    expect([
      rebuilt.classPosition[0],
      rebuilt.classPosition[snapshot.capacity],
    ]).toEqual([1, 2]);
  });

  it('leaves a rank unknown before the ring of a car that dropped laps begins', () => {
    if (!view) throw new Error('no view');
    // Car 1 has done laps 1 to 5; its ring of 4 dropped lap 1 and starts at
    // slot 1. Car 0 did lap 1 before car 1's oldest retained crossing.
    const filled = history([
      { car: 0, lap: 1, classPosition: 1, position: 1 },
      { car: 1, lap: 5, classPosition: 1, position: 2 },
      { car: 1, lap: 2, classPosition: 1, position: 2 },
      { car: 1, lap: 3, classPosition: 1, position: 2 },
      { car: 1, lap: 4, classPosition: 1, position: 2 },
    ]);
    const start = filled.start.slice();
    start[1] = 1;
    const snapshot = { ...filled, start };
    const rebuilt = leagueLapHistory(snapshot, view);
    expect(rebuilt.classPosition[0]).toBe(0);
    expect(
      rebuilt.classPosition.slice(snapshot.capacity, snapshot.capacity * 2)
    ).toEqual([1, 1, 1, 1]);

    // The recorded flag decides, even for a ring that has come round to 0.
    const wrappedToZero = {
      ...filled,
      dropped: [0, 1, 0, 0],
    };
    expect(leagueLapHistory(wrappedToZero, view).classPosition[0]).toBe(0);

    // A ring that is only full has dropped nothing: car 1 finished lap 1
    // before its oldest crossing, so before car 0 did.
    const full = history([
      { car: 0, lap: 1, classPosition: 1, position: 1 },
      { car: 1, lap: 2, classPosition: 1, position: 2 },
      { car: 1, lap: 3, classPosition: 1, position: 2 },
      { car: 1, lap: 4, classPosition: 1, position: 2 },
      { car: 1, lap: 5, classPosition: 1, position: 2 },
    ]);
    expect(leagueLapHistory(full, view).classPosition[0]).toBe(2);
  });

  it('keeps the recorded class position where no overall position was kept', () => {
    if (!view) throw new Error('no view');
    const snapshot = history(
      [{ car: 0, lap: 1, classPosition: 5, position: 3 }],
      false
    );
    expect(leagueLapHistory(snapshot, view)).toBe(snapshot);
  });
});

describe('leaguePitStops and leagueIncidents', () => {
  it('shows nicknames and league class positions, and drops hidden cars', () => {
    if (!view) throw new Error('no view');
    const stop = (patch: Partial<PitStopRecord>) =>
      ({
        driverNameIn: 'Anna',
        driverNameOut: 'Zoe',
        classPositionIn: 4,
        classPositionOut: 5,
        ...patch,
      }) as PitStopRecord;
    const snapshot = {
      stops: [
        stop({
          carIdx: 0,
          leagueClass: 'cup/pro',
          leagueClassPositionIn: 1,
          leagueClassPositionOut: 2,
        }),
        stop({ carIdx: 1 }),
        stop({ carIdx: 3 }),
      ],
    } as PitStopsSnapshot;

    const { stops } = leaguePitStops(snapshot, view);
    expect(stops.map((s) => s.carIdx)).toEqual([0, 1]);
    expect(stops[0]).toMatchObject({
      driverNameIn: 'Ace',
      driverNameOut: 'Zoe',
      classPositionIn: 1,
      classPositionOut: 2,
    });
    expect(stops[1]).toMatchObject({ classPositionIn: 4, classPositionOut: 5 });

    const incidents = [
      { id: 'a', carIdx: 0, driverName: 'Anna' },
      { id: 'b', carIdx: 2, driverName: 'Cid' },
      { id: 'c', carIdx: 3, driverName: 'Dan' },
    ] as Incident[];
    const shown = leagueIncidents(incidents, view);
    expect(shown.map((i) => i.driverName)).toEqual(['Ace', 'Cid']);
    expect(shown[1]).toBe(incidents[1]);
  });

  it('uses league positions only as a pair recorded for the current league class', () => {
    if (!view) throw new Error('no view');
    const stop = (patch: Partial<PitStopRecord>) =>
      ({
        carIdx: 0,
        driverNameIn: 'Anna',
        driverNameOut: 'Anna',
        classPositionIn: 5,
        classPositionOut: 5,
        exitTime: 100,
        ...patch,
      }) as PitStopRecord;
    const positions = (record: PitStopRecord) => {
      const [shown] = leaguePitStops(
        { stops: [record] } as PitStopsSnapshot,
        view
      ).stops;
      return [shown.classPositionIn, shown.classPositionOut];
    };

    expect(
      positions(stop({ leagueClass: 'cup/pro', leagueClassPositionOut: 1 }))
    ).toEqual([5, 5]);
    expect(
      positions(
        stop({
          leagueClass: 'cup/am',
          leagueClassPositionIn: 1,
          leagueClassPositionOut: 1,
        })
      )
    ).toEqual([5, 5]);
    expect(
      positions(
        stop({
          leagueClass: 'cup/pro',
          leagueClassPositionIn: 2,
          exitTime: null,
          classPositionOut: 0,
        })
      )
    ).toEqual([2, 0]);
    expect(
      positions(stop({ leagueClass: 'cup/pro', leagueClassPositionIn: 2 }))
    ).toEqual([5, 5]);
    // Another league numbers its first class the same, but is not this one.
    expect(
      positions(
        stop({
          leagueClass: 'club/pro',
          leagueClassPositionIn: 1,
          leagueClassPositionOut: 1,
        })
      )
    ).toEqual([5, 5]);
  });
});

describe('the league view store', () => {
  afterEach(() => {
    useSessionStore.getState().resetSession();
    resetLeagueView();
  });

  const session = (
    roster: Driver[],
    hiddenRoster: Driver[] = [],
    subSessionId = 1
  ) =>
    ({
      WeekendInfo: { SubSessionID: subSessionId, SessionID: 1 },
      DriverInfo: { Drivers: roster, LeagueHiddenDrivers: hiddenRoster },
    }) as unknown as Session;

  it('keeps the same view for a roster refresh that changes nothing', () => {
    useSessionStore.getState().setSession(session(drivers, hidden));
    const first = useLeagueViewStore.getState().view;
    useSessionStore.getState().setSession(
      session(
        drivers.map((d) => ({ ...d })),
        hidden
      )
    );
    expect(useLeagueViewStore.getState().view).toBe(first);
  });

  it('keeps the view after a disconnect until another event or league mode off', () => {
    useSessionStore.getState().setSession(session(drivers, hidden));
    const view = useLeagueViewStore.getState().view;
    useSessionStore.getState().resetSession();
    expect(useLeagueViewStore.getState().view).toBe(view);
    expect(leagueDriverName('Anna')).toBe('Ace');

    useSessionStore
      .getState()
      .setSession(session([driver({ CarIdx: 0, UserName: 'X' })], [], 2));
    expect(useLeagueViewStore.getState().view).toBeUndefined();
  });

  it('remembers nicknames of drivers who left during the event', () => {
    useSessionStore.getState().setSession(session(drivers, hidden));
    useSessionStore.getState().setSession(
      session(
        [
          driver({
            CarIdx: 0,
            CarClassID: 900000,
            SimCarClassID: 1,
            UserName: 'Rex',
            SimUserName: 'Rob',
          }),
        ],
        hidden
      )
    );
    expect(leagueDriverName('Anna')).toBe('Ace');
    expect(leagueDriverName('Rob')).toBe('Rex');
    expect(leagueDriverName('Zoe')).toBe('Zoe');
  });

  it('drops a nickname that a listed driver no longer has', () => {
    useSessionStore.getState().setSession(session(drivers, hidden));
    expect(leagueDriverName('Anna')).toBe('Ace');
    useSessionStore.getState().setSession(
      session(
        [
          driver({
            CarIdx: 0,
            CarClassID: 900000,
            SimCarClassID: 1,
            UserName: 'Anna',
            SimUserName: 'Anna',
          }),
          ...drivers.slice(1),
        ],
        hidden
      )
    );
    expect(leagueDriverName('Anna')).toBe('Anna');
  });

  it('finds a driver in the shown or the hidden list', () => {
    const info = session(drivers, hidden).DriverInfo;
    expect(findSessionDriver(info, 3)?.UserName).toBe('Dan');
    expect(findSessionDriver(info, 1)?.UserName).toBe('Ben');
    expect(findSessionDriver(info, 9)).toBeUndefined();
  });
});
