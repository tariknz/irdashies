import { describe, expect, it } from 'vitest';
import type { PitStopRecord, Session, Telemetry } from '@irdashies/types';
import { PIT_STOP_CAPACITY, TrackLocation } from '@irdashies/types';
import { DRIVER_SETTLE_SECONDS, PitStopProcessor } from './PitStopProcessor';
import { rememberSimSession } from '../league/simSession';

const { OnTrack, InPitStall, ApproachingPits, NotInWorld } = TrackLocation;

interface CarState {
  surface: number;
  onPit?: boolean;
  lap?: number;
  position?: number;
  compound?: number;
  repairs?: number;
}

const frame = (
  sessionTime: number,
  cars: CarState[],
  sessionNum = 0
): Telemetry =>
  ({
    SessionTime: { value: [sessionTime] },
    SessionNum: { value: [sessionNum] },
    CarIdxTrackSurface: { value: cars.map((car) => car.surface) },
    CarIdxOnPitRoad: { value: cars.map((car) => car.onPit ?? false) },
    CarIdxLap: { value: cars.map((car) => car.lap ?? 0) },
    CarIdxClassPosition: { value: cars.map((car) => car.position ?? 1) },
    CarIdxTireCompound: { value: cars.map((car) => car.compound ?? 0) },
    CarIdxFastRepairsUsed: { value: cars.map((car) => car.repairs ?? 0) },
  }) as unknown as Telemetry;

const session = (
  drivers: { carIdx: number; userId: number; name: string; pace?: boolean }[],
  subSessionId = 1001
): Session =>
  ({
    WeekendInfo: { SubSessionID: subSessionId },
    DriverInfo: {
      Drivers: drivers.map((driver) => ({
        CarIdx: driver.carIdx,
        UserID: driver.userId,
        UserName: driver.name,
        CarIsPaceCar: driver.pace ? 1 : 0,
        IsSpectator: 0,
      })),
    },
  }) as unknown as Session;

const ROSTER = [
  { carIdx: 0, userId: 11, name: 'Driver A' },
  { carIdx: 1, userId: 21, name: 'Driver B' },
];

const onTrack = (lap = 5): CarState => ({ surface: OnTrack, lap });
const onPitRoad = (lap = 5): CarState => ({
  surface: ApproachingPits,
  onPit: true,
  lap,
});
const inStall = (lap = 5): CarState => ({
  surface: InPitStall,
  onPit: true,
  lap,
});

const stopsOf = (processor: PitStopProcessor): PitStopRecord[] =>
  processor.snapshot().stops;

describe('PitStopProcessor', () => {
  it('publishes on the pit-stops channel as events', () => {
    const processor = new PitStopProcessor();
    expect(processor.channel).toBe('pit-stops.snapshot');
    expect(processor.tickRateHz).toBe('event');
  });

  it('times pit road and the stall for a normal stop', () => {
    const processor = new PitStopProcessor();
    processor.init(session(ROSTER));
    processor.onFrame(frame(100, [onTrack(), onTrack()]));
    processor.onFrame(frame(101, [{ ...onPitRoad(), position: 3 }, onTrack()]));
    processor.onFrame(frame(110, [inStall(), onTrack()]));
    processor.onFrame(frame(148, [onPitRoad(), onTrack()]));
    processor.onFrame(
      frame(160, [{ surface: OnTrack, lap: 6, position: 5 }, onTrack()])
    );

    expect(stopsOf(processor)).toEqual([
      expect.objectContaining({
        id: 1,
        carIdx: 0,
        kind: 'pit',
        lap: 5,
        entryTime: 101,
        exitTime: 160,
        stallTime: 110,
        stallSeconds: 38,
        stallEnteredAt: null,
        classPositionIn: 3,
        classPositionOut: 5,
        driverNameIn: 'Driver A',
        driverNameOut: 'Driver A',
      }),
    ]);
  });

  it('preserves open stops while growing and records stops above index 63', () => {
    const processor = new PitStopProcessor();
    const cars = Array.from({ length: 64 }, () => onTrack());
    processor.init(session([{ carIdx: 71, userId: 31, name: 'Driver C' }]));
    processor.onFrame(frame(100, cars));
    cars[0] = onPitRoad();
    processor.onFrame(frame(101, cars));

    cars.push(...Array.from({ length: 8 }, () => onTrack()));
    cars[0] = inStall();
    cars[64] = inStall();
    processor.onFrame(frame(110, cars));
    expect(stopsOf(processor)).toHaveLength(1);

    cars[71] = { ...onPitRoad(), repairs: 1 };
    processor.onFrame(frame(120, cars));
    cars[71] = inStall();
    processor.onFrame(frame(128, cars));
    cars[0] = onTrack(6);
    cars[71] = { ...onTrack(6), repairs: 2, compound: 1 };
    processor.onFrame(frame(140, cars));

    expect(processor.tyreHistory()[71]).toEqual({
      count: 1,
      all: [0],
      changes: [0],
    });
    expect(stopsOf(processor)).toEqual([
      expect.objectContaining({ carIdx: 0, entryTime: 101, stallSeconds: 30 }),
      expect.objectContaining({
        carIdx: 71,
        entryTime: 120,
        exitTime: 140,
        stallSeconds: 12,
        driverNameIn: 'Driver C',
        fastRepairs: 1,
      }),
    ]);
  });

  it('records the sim roster and class, and the league class at the time', () => {
    const sim = session([
      { carIdx: 0, userId: 11, name: 'Driver A' },
      { carIdx: 1, userId: 21, name: 'Driver B' },
    ]);
    const leagueSession = {
      ...sim,
      DriverInfo: {
        Drivers: [
          { CarIdx: 0, UserID: 11, UserName: 'Ace', CarClassID: 1 },
          {
            CarIdx: 1,
            UserID: 21,
            UserName: 'Driver B',
            CarClassID: 900000,
            LeagueClassKey: 'cup/pro',
          },
        ],
      },
    } as unknown as Session;
    rememberSimSession(leagueSession, sim);
    const league = (time: number, cars: CarState[]) =>
      ({
        ...frame(time, cars),
        CarIdxClassPosition: { value: cars.map(() => 1) },
        CarIdxClass: { value: cars.map(() => 900000) },
        LeagueSimCarIdxClassPosition: {
          value: cars.map((car) => car.position ?? 1),
        },
      }) as unknown as Telemetry;

    const processor = new PitStopProcessor();
    processor.init(leagueSession);
    processor.onFrame(league(100, [onTrack(), onTrack()]));
    processor.onFrame(
      league(101, [onTrack(), { ...onPitRoad(), position: 4 }])
    );
    processor.onFrame(league(110, [onTrack(), inStall()]));
    processor.onFrame(
      league(160, [onTrack(), { surface: OnTrack, lap: 6, position: 6 }])
    );

    expect(stopsOf(processor)).toEqual([
      expect.objectContaining({
        carIdx: 1,
        driverNameIn: 'Driver B',
        classPositionIn: 4,
        classPositionOut: 6,
        leagueClassPositionIn: 1,
        leagueClassPositionOut: 1,
        leagueClass: 'cup/pro',
      }),
    ]);
  });

  it('drops the league positions of a car that changed class during the stop', () => {
    const sim = session([{ carIdx: 0, userId: 11, name: 'Driver A' }]);
    const leagueSession = (key: string) => {
      const value = {
        ...sim,
        DriverInfo: {
          Drivers: [
            {
              CarIdx: 0,
              UserID: 11,
              UserName: 'Driver A',
              CarClassID: 900000,
              LeagueClassKey: key,
            },
          ],
        },
      } as unknown as Session;
      rememberSimSession(value, sim);
      return value;
    };
    const league = (time: number, cars: CarState[]) =>
      ({
        ...frame(time, cars),
        LeagueSimCarIdxClassPosition: { value: cars.map(() => 4) },
      }) as unknown as Telemetry;

    const processor = new PitStopProcessor();
    processor.init(leagueSession('cup/pro'));
    processor.onFrame(league(100, [onTrack()]));
    processor.onFrame(league(101, [onPitRoad()]));
    processor.onFrame(league(110, [inStall()]));
    processor.init(leagueSession('cup/am'));
    processor.onFrame(league(160, [{ surface: OnTrack, lap: 6 }]));

    const [stop] = stopsOf(processor);
    expect(stop.classPositionIn).toBe(4);
    expect(stop.leagueClass).toBeUndefined();
    expect(stop.leagueClassPositionIn).toBeUndefined();
    expect(stop.leagueClassPositionOut).toBeUndefined();
  });

  it('shows a stop in progress, including the current stall visit', () => {
    const processor = new PitStopProcessor();
    processor.init(session(ROSTER));
    processor.onFrame(frame(100, [onTrack(), onTrack()]));
    processor.onFrame(frame(101, [onPitRoad(), onTrack()]));
    processor.onFrame(frame(110, [inStall(), onTrack()]));
    processor.onFrame(frame(120, [inStall(), onTrack()]));

    const snapshot = processor.snapshot();
    expect(snapshot.sessionTime).toBe(120);
    expect(snapshot.stops[0]).toMatchObject({
      exitTime: null,
      stallEnteredAt: 110,
      stallSeconds: 0,
    });
  });

  it('records a drive-through with no stall time', () => {
    const processor = new PitStopProcessor();
    processor.init(session(ROSTER));
    processor.onFrame(frame(100, [onTrack(), onTrack()]));
    processor.onFrame(frame(101, [onPitRoad(), onTrack()]));
    processor.onFrame(frame(130, [onTrack(6), onTrack()]));

    expect(stopsOf(processor)[0]).toMatchObject({
      stallTime: null,
      stallSeconds: 0,
      exitTime: 130,
    });
  });

  it('ignores a brush with the pit lane line', () => {
    const processor = new PitStopProcessor();
    processor.init(session(ROSTER));
    processor.onFrame(frame(100, [onTrack(), onTrack()]));
    processor.onFrame(frame(101, [onPitRoad(), onTrack()]));
    processor.onFrame(frame(102, [onTrack(), onTrack()]));

    expect(stopsOf(processor)).toEqual([]);
  });

  it('follows a driver swap the roster reports after the car leaves', () => {
    const processor = new PitStopProcessor();
    processor.init(session(ROSTER));
    processor.onFrame(frame(100, [onTrack(), onTrack()]));
    processor.onFrame(frame(101, [onPitRoad(), onTrack()]));
    processor.onFrame(frame(110, [inStall(), onTrack()]));
    processor.onFrame(frame(150, [onTrack(6), onTrack()]));
    processor.init(
      session([{ carIdx: 0, userId: 12, name: 'Driver C' }, ROSTER[1]])
    );

    expect(stopsOf(processor)[0]).toMatchObject({
      driverIdIn: 11,
      driverNameIn: 'Driver A',
      driverIdOut: 12,
      driverNameOut: 'Driver C',
    });
  });

  it('stops following the roster once the stop has settled', () => {
    const processor = new PitStopProcessor();
    processor.init(session(ROSTER));
    processor.onFrame(frame(100, [onTrack(), onTrack()]));
    processor.onFrame(frame(101, [onPitRoad(), onTrack()]));
    processor.onFrame(frame(150, [onTrack(6), onTrack()]));
    processor.onFrame(
      frame(150 + DRIVER_SETTLE_SECONDS + 1, [onTrack(9), onTrack()])
    );
    processor.init(
      session([{ carIdx: 0, userId: 12, name: 'Driver C' }, ROSTER[1]])
    );

    expect(stopsOf(processor)[0].driverIdOut).toBe(11);
  });

  it('records a tow to the stall as a stop', () => {
    const processor = new PitStopProcessor();
    processor.init(session(ROSTER));
    processor.onFrame(frame(100, [onTrack(), onTrack()]));
    processor.onFrame(frame(101, [{ surface: NotInWorld }, onTrack()]));
    processor.onFrame(frame(105, [inStall(), onTrack()]));
    processor.onFrame(frame(200, [onTrack(6), onTrack()]));

    expect(stopsOf(processor)[0]).toMatchObject({
      kind: 'tow',
      entryTime: 105,
      stallSeconds: 95,
    });
  });

  it('does not count a car first appearing in its stall', () => {
    const processor = new PitStopProcessor();
    processor.init(session(ROSTER));
    processor.onFrame(frame(100, [{ surface: NotInWorld }, onTrack()]));
    processor.onFrame(frame(105, [inStall(0), onTrack()]));
    processor.onFrame(frame(200, [onTrack(1), onTrack()]));

    expect(stopsOf(processor)).toEqual([]);
  });

  it('does not time a stop already under way when recording starts', () => {
    const processor = new PitStopProcessor();
    processor.init(session(ROSTER));
    processor.onFrame(frame(100, [inStall(), onTrack()]));
    processor.onFrame(frame(140, [onTrack(6), onTrack()]));

    expect(stopsOf(processor)).toEqual([]);
  });

  it('counts fast repairs and tyre compound changes', () => {
    const processor = new PitStopProcessor();
    processor.init(session(ROSTER));
    processor.onFrame(frame(100, [{ ...onTrack(), repairs: 1 }, onTrack()]));
    processor.onFrame(frame(101, [{ ...onPitRoad(), repairs: 1 }, onTrack()]));
    processor.onFrame(
      frame(110, [{ ...inStall(), repairs: 2, compound: 1 }, onTrack()])
    );
    processor.onFrame(
      frame(150, [{ ...onTrack(6), repairs: 2, compound: 1 }, onTrack()])
    );

    expect(stopsOf(processor)[0]).toMatchObject({
      fastRepairs: 1,
      compoundIn: 0,
      compoundOut: 1,
    });
  });

  it('records only completed stall visits and keeps separate bounded compound histories', () => {
    const processor = new PitStopProcessor();
    processor.init(session(ROSTER));
    processor.onFrame(frame(0, [onTrack(), onTrack()]));
    processor.onFrame(frame(1, [onPitRoad(), onTrack()]));
    processor.onFrame(frame(13, [onTrack(), onTrack()]));
    expect(processor.tyreHistory()).toEqual({});
    const pit = (time: number, before: number, after: number) => {
      const previous = processor.tyreHistory();
      processor.onFrame(
        frame(time, [{ ...onPitRoad(), compound: before }, onTrack()])
      );
      processor.onFrame(frame(time + 5, [inStall(), onTrack()]));
      expect(processor.tyreHistory()).toBe(previous);
      processor.onFrame(
        frame(time + 20, [{ ...onTrack(), compound: after }, onTrack()])
      );
    };
    pit(20, 0, 1);
    pit(50, 1, 1);
    const first = processor.tyreHistory();
    expect(first).toEqual({ 0: { count: 2, all: [0, 1], changes: [0] } });
    pit(80, -1, 2); // Missing entry, previous exit was compound 1.
    pit(110, 2, 2);
    pit(140, 2, 1);
    expect(processor.tyreHistory()[0]).toEqual({
      count: 5,
      all: [1, 1, 2, 2],
      changes: [0, 1, 2],
    });
    expect(first[0].count).toBe(2);
    const restored = new PitStopProcessor();
    restored.restore(stopsOf(processor));
    expect(restored.tyreHistory()).toEqual(processor.tyreHistory());
    processor.onFrame(frame(1, [onTrack()], 1));
    expect(processor.tyreHistory()).toEqual({});
  });

  it('counts a completed stop with a missing exit sample without inventing a tyre change', () => {
    const processor = new PitStopProcessor();
    processor.onFrame(frame(0, [onTrack()]));
    processor.onFrame({
      ...frame(10, [onPitRoad()]),
      LmuCarIdxWheelCompounds: { value: [0, 0, 1, 1] },
    } as Telemetry);
    processor.onFrame(frame(15, [inStall()]));
    processor.onFrame(frame(30, [{ ...onTrack(), compound: -1 }]));
    expect(stopsOf(processor)[0].compoundOut).toBe(-1);
    expect(processor.tyreHistory()[0]).toEqual({
      count: 1,
      all: [[0, 0, 1, 1]],
      changes: [],
    });
    const restored = new PitStopProcessor();
    restored.restore(stopsOf(processor), processor.tyreArchive());
    expect(restored.tyreHistory()).toEqual(processor.tyreHistory());
  });

  it('restores histories and last exits after their stops age out of the log', () => {
    const processor = new PitStopProcessor();
    processor.onFrame(frame(0, [onTrack(), onTrack()]));
    processor.onFrame(frame(1, [onPitRoad(), onTrack()]));
    processor.onFrame(frame(2, [inStall(), onTrack()]));
    processor.onFrame(frame(3, [{ ...onTrack(), compound: 1 }, onTrack()]));
    for (let i = 1; i <= PIT_STOP_CAPACITY + 1; i++) {
      const time = 3 * i + 1;
      processor.onFrame(frame(time, [onTrack(), onPitRoad()]));
      processor.onFrame(frame(time + 1, [onTrack(), inStall()]));
      processor.onFrame(frame(time + 2, [onTrack(), onTrack()]));
    }
    const retained = stopsOf(processor);
    expect(retained).toHaveLength(PIT_STOP_CAPACITY);
    expect(retained.every(({ carIdx }) => carIdx === 1)).toBe(true);
    expect(processor.tyreHistory()[1].count).toBe(PIT_STOP_CAPACITY + 1);

    const restored = new PitStopProcessor();
    const restartTime = (PIT_STOP_CAPACITY + 2) * 3 + 1;
    restored.onFrame(frame(restartTime, [onTrack(), onTrack()]));
    restored.restore(retained, processor.tyreArchive());
    expect(restored.tyreHistory()).toEqual(processor.tyreHistory());
    restored.onFrame(
      frame(restartTime + 1, [{ ...onPitRoad(), compound: -1 }, onTrack()])
    );
    restored.onFrame(frame(restartTime + 2, [inStall(), onTrack()]));
    restored.onFrame(
      frame(restartTime + 3, [{ ...onTrack(), compound: 3 }, onTrack()])
    );
    expect(restored.tyreHistory()[0]).toEqual({
      count: 2,
      all: [0, 1],
      changes: [0, 1],
    });
    expect(stopsOf(restored)).toHaveLength(PIT_STOP_CAPACITY);
  });

  it('clears the old history when a different offline event starts with the same session number', () => {
    const processor = new PitStopProcessor();
    const offline = session(ROSTER, 0);
    processor.init(offline);
    processor.onFrame(frame(0, [onTrack()]));
    processor.onFrame(frame(1, [onPitRoad()]));
    processor.onFrame(frame(2, [inStall()]));
    processor.onFrame(frame(3, [onTrack()]));
    processor.init(offline);
    expect(processor.tyreHistory()[0].count).toBe(1);
    processor.onLifecycle({ type: 'disconnect' });
    expect(processor.tyreHistory()[0].count).toBe(1);
    processor.init(offline);
    processor.onFrame(frame(0, [onTrack()]));
    expect(processor.tyreHistory()).toEqual({});
    expect(stopsOf(processor)).toEqual([]);
  });

  it('copies split wheel readings when only the rear axle changes', () => {
    const processor = new PitStopProcessor();
    const wheels = [0, 0, 1, 1];
    const withWheels = (time: number, car: CarState) =>
      ({
        ...frame(time, [car]),
        LmuCarIdxWheelCompounds: { value: wheels },
      }) as Telemetry;
    processor.onFrame(withWheels(0, onTrack()));
    processor.onFrame(withWheels(10, onPitRoad()));
    processor.onFrame(withWheels(15, inStall()));
    wheels.fill(0);
    processor.onFrame(withWheels(30, onTrack()));
    expect(processor.tyreHistory()[0].changes).toEqual([[0, 0, 1, 1]]);
  });

  it('skips the pace car', () => {
    const processor = new PitStopProcessor();
    processor.init(
      session([...ROSTER, { carIdx: 2, userId: -1, name: 'Pace', pace: true }])
    );
    processor.onFrame(frame(100, [onTrack(), onTrack(), onTrack()]));
    processor.onFrame(frame(101, [onTrack(), onTrack(), onPitRoad()]));
    processor.onFrame(frame(140, [onTrack(), onTrack(), onTrack()]));

    expect(stopsOf(processor)).toEqual([]);
  });

  it('starts again for a new session', () => {
    const processor = new PitStopProcessor();
    processor.init(session(ROSTER));
    processor.onFrame(frame(100, [onTrack(), onTrack()]));
    processor.onFrame(frame(101, [onPitRoad(), onTrack()]));
    processor.onFrame(frame(140, [onTrack(), onTrack()]));
    processor.onFrame(frame(10, [onTrack(), onTrack()], 1));

    const snapshot = processor.snapshot();
    expect(snapshot.sessionNum).toBe(1);
    expect(snapshot.stops).toEqual([]);
  });

  it('starts again for a new event with the same session number', () => {
    const processor = new PitStopProcessor();
    processor.init(session(ROSTER));
    processor.onFrame(frame(100, [onTrack(), onTrack()]));
    processor.onFrame(frame(101, [onPitRoad(), onTrack()]));
    processor.onFrame(frame(140, [onTrack(), onTrack()]));
    expect(stopsOf(processor)).toHaveLength(1);

    processor.init(session(ROSTER, 2002));
    expect(processor.snapshot()).toMatchObject({
      subSessionId: 2002,
      sessionNum: null,
      stops: [],
    });
    processor.onFrame(frame(10, [onTrack(), onTrack()]));
    expect(processor.snapshot()).toMatchObject({ sessionNum: 0, stops: [] });
  });

  it('keeps stops through a roster update in the same event', () => {
    const processor = new PitStopProcessor();
    processor.init(session(ROSTER));
    processor.onFrame(frame(100, [onTrack(), onTrack()]));
    processor.onFrame(frame(101, [onPitRoad(), onTrack()]));
    processor.onFrame(frame(140, [onTrack(), onTrack()]));
    processor.init(session(ROSTER));
    expect(stopsOf(processor)).toHaveLength(1);
  });

  it('keeps recorded stops after a disconnect', () => {
    const processor = new PitStopProcessor();
    processor.init(session(ROSTER));
    const cars = Array.from({ length: 65 }, () => onTrack());
    processor.onFrame(frame(100, cars));
    cars[64] = onPitRoad();
    processor.onFrame(frame(101, cars));
    cars[64] = inStall();
    processor.onFrame(frame(110, cars));
    processor.onLifecycle({ type: 'disconnect' });
    expect(processor.tyreHistory()).toEqual({});
    const restored = new PitStopProcessor();
    restored.restore(stopsOf(processor));
    expect(restored.tyreHistory()).toEqual({});

    expect(stopsOf(processor)[0]).toMatchObject({
      carIdx: 64,
      exitTime: 110,
      stallEnteredAt: null,
    });
    processor.onFrame(frame(150, cars));
    cars[64] = onTrack();
    processor.onFrame(frame(155, cars));
    expect(stopsOf(processor)).toHaveLength(1);
    expect(stopsOf(processor)[0].exitTime).toBe(110);
  });

  it('restores saved stops ahead of ones recorded since a restart', () => {
    const processor = new PitStopProcessor();
    processor.init(session(ROSTER));
    processor.onFrame(frame(500, [onTrack(), onTrack()]));
    processor.onFrame(frame(501, [onTrack(), onPitRoad()]));

    const saved: PitStopRecord = {
      ...stopsOf(processor)[0],
      id: 7,
      carIdx: 0,
      entryTime: 100,
      exitTime: 150,
    };
    expect(processor.restore([saved])).toBe(true);

    const stops = stopsOf(processor);
    expect(stops.map((stop) => [stop.id, stop.carIdx])).toEqual([
      [7, 0],
      [8, 1],
    ]);
    processor.onFrame(frame(540, [onTrack(), onTrack(6)]));
    expect(stopsOf(processor)[1].exitTime).toBe(540);
  });

  describe('at the end of an LMU session', () => {
    const lmuFrame = (
      sessionTime: number,
      cars: (CarState & { finish?: number })[],
      { over = false, clockStopped = false } = {}
    ): Telemetry =>
      ({
        ...frame(sessionTime, cars),
        LmuSessionOver: { value: [over] },
        LmuClockStopped: { value: [clockStopped] },
        LmuCarIdxFinishStatus: { value: cars.map((car) => car.finish ?? 0) },
      }) as unknown as Telemetry;

    const start = () => {
      const processor = new PitStopProcessor();
      processor.init(session(ROSTER));
      processor.onFrame(lmuFrame(100, [onTrack(), onTrack()]));
      return processor;
    };

    it('closes the stops in progress and starts no new ones', () => {
      const processor = start();
      processor.onFrame(lmuFrame(110, [inStall(), onTrack()]));
      processor.onFrame(lmuFrame(150, [inStall(), onTrack()], { over: true }));
      processor.onFrame(lmuFrame(170, [inStall(), inStall()], { over: true }));

      expect(stopsOf(processor)).toEqual([
        expect.objectContaining({
          carIdx: 0,
          exitTime: 150,
          stallSeconds: 40,
          stallEnteredAt: null,
          interrupted: true,
          endedWithSession: true,
        }),
      ]);
      expect(processor.tyreHistory()).toEqual({});
    });

    it('keeps a stop the end cuts short before the stall', () => {
      const processor = start();
      processor.onFrame(lmuFrame(110, [onPitRoad(), onTrack()]));
      processor.onFrame(
        lmuFrame(112, [onPitRoad(), onTrack()], { over: true })
      );
      expect(stopsOf(processor)).toEqual([
        expect.objectContaining({
          carIdx: 0,
          entryTime: 110,
          exitTime: 112,
          endedWithSession: true,
        }),
      ]);
    });

    it('does not carry a stopped clock into the next session', () => {
      const processor = start();
      processor.onFrame(
        lmuFrame(110, [onTrack(), onTrack()], { clockStopped: true })
      );
      expect(processor.snapshot().clockStopped).toBe(true);
      processor.init(session(ROSTER, 1002));
      expect(processor.snapshot().clockStopped).toBe(false);
    });

    it('leaves the cars still racing alone when others have finished', () => {
      const processor = start();
      processor.onFrame(lmuFrame(110, [inStall(), onTrack()]));
      const finished = { finish: 1 };
      processor.onFrame(
        lmuFrame(120, [inStall(), { ...onTrack(), ...finished }])
      );
      processor.onFrame(
        lmuFrame(130, [inStall(), { ...onPitRoad(), ...finished }])
      );
      expect(stopsOf(processor)).toHaveLength(1);
      expect(stopsOf(processor)[0].exitTime).toBeNull();

      processor.onFrame(
        lmuFrame(140, [onTrack(6), { ...inStall(), ...finished }])
      );
      expect(stopsOf(processor)).toHaveLength(1);
      expect(stopsOf(processor)[0]).toMatchObject({ exitTime: 140 });
      expect(stopsOf(processor)[0].interrupted).toBeUndefined();
    });

    it('closes the stop of a car that retires in the pits', () => {
      const processor = start();
      processor.onFrame(lmuFrame(110, [inStall(), onTrack()]));
      processor.onFrame(
        lmuFrame(125, [{ ...inStall(), finish: 2 }, onTrack()])
      );
      expect(stopsOf(processor)[0]).toMatchObject({
        exitTime: 125,
        interrupted: true,
      });
    });

    it('records again after leaving the session and rejoining it', () => {
      const processor = start();
      processor.onFrame(lmuFrame(110, [onTrack(), onTrack()], { over: true }));
      // Pitted while nobody watched, so the entry was never seen.
      processor.onFrame(lmuFrame(300, [inStall(), onTrack()]));
      processor.onFrame(lmuFrame(310, [onTrack(9), onTrack()]));
      expect(stopsOf(processor)).toEqual([]);
      processor.onFrame(lmuFrame(320, [onTrack(9), onPitRoad()]));
      expect(stopsOf(processor)).toHaveLength(1);
    });

    it('says when the clock stops, so timers can stop with it', () => {
      const processor = start();
      expect(processor.snapshot().clockStopped).toBeUndefined();
      processor.onFrame(lmuFrame(110, [inStall(), onTrack()]));
      const { version } = processor.snapshot();
      const still = { clockStopped: true };
      processor.onFrame(lmuFrame(112, [inStall(), onTrack()], still));
      expect(processor.snapshot()).toMatchObject({
        clockStopped: true,
        sessionTime: 112,
        version: version + 1,
      });
      // One change, one publication.
      processor.onFrame(lmuFrame(112, [inStall(), onTrack()], still));
      expect(processor.snapshot().version).toBe(version + 1);
      processor.onFrame(lmuFrame(112.2, [inStall(), onTrack()]));
      expect(processor.snapshot().clockStopped).toBe(false);
      expect(stopsOf(processor)[0].exitTime).toBeNull();
    });
  });

  it('keeps an iRacing stop in progress after the checkered flag', () => {
    const processor = new PitStopProcessor();
    processor.init(session(ROSTER));
    const coolDown = (at: number, cars: CarState[]) =>
      ({ ...frame(at, cars), SessionState: { value: [6] } }) as Telemetry;
    processor.onFrame(coolDown(100, [onTrack(), onTrack()]));
    processor.onFrame(coolDown(110, [inStall(), onTrack()]));
    processor.onFrame(coolDown(150, [inStall(), inStall()]));
    expect(stopsOf(processor).map((stop) => stop.exitTime)).toEqual([
      null,
      null,
    ]);
    expect('clockStopped' in processor.snapshot()).toBe(false);
  });
});
