import { describe, expect, it } from 'vitest';
import type {
  Driver,
  Incident,
  LapHistorySnapshot,
  PitStopRecord,
  PitStopsSnapshot,
} from '@irdashies/types';
import {
  leagueDriverName,
  leagueIncidents,
  leagueLapHistory,
  leaguePitStops,
  leagueViewOf,
} from './leagueView';

const driver = (patch: Partial<Driver>): Driver =>
  ({ CarIsPaceCar: 0, IsSpectator: 0, ...patch }) as Driver;

const drivers = [
  driver({
    CarIdx: 0,
    CarClassID: 900000,
    SimCarClassID: 1,
    UserName: 'Ace',
    SimUserName: 'Anna',
  }),
  driver({ CarIdx: 1, CarClassID: 900000, SimCarClassID: 2, UserName: 'Ben' }),
  driver({ CarIdx: 2, CarClassID: 900001, SimCarClassID: 1, UserName: 'Cid' }),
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
  it('ranks each lap by overall position inside the league classes', () => {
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
    expect(leagueDriverName(drivers, 'Anna')).toBe('Ace');
    expect(leagueDriverName(drivers, 'Zoe')).toBe('Zoe');
  });
});
