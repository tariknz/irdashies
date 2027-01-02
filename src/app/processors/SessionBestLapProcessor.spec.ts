import { describe, expect, it } from 'vitest';
import {
  LMU_CAR_INPUTS_STRIDE,
  type Driver,
  type Session,
  type Telemetry,
} from '@irdashies/types';
import { SessionBestLapHolder } from '../services/sessionBestLapHolder';
import { SessionBestLapProcessor } from './SessionBestLapProcessor';

const TRACK_M = 1000;
const DT = 0.02;
const PLAYER = 0;
const CARS = 6;

const driver = (carIdx: number, model: string, name = `Driver ${carIdx}`) =>
  ({
    CarIdx: carIdx,
    UserName: name,
    CarModel: model,
    CarPath: `${model.toLowerCase().replace(/ /g, '_')}_${carIdx}`,
    CarScreenName: `${model} #${carIdx}`,
    CarIsPaceCar: 0,
    IsSpectator: 0,
  }) as unknown as Driver;

const session = (drivers: Driver[], subSessionId = 7): Session =>
  ({
    WeekendInfo: {
      TrackID: 42,
      TrackConfigName: 'Full',
      TrackLength: '1.00 km',
      SubSessionID: subSessionId,
    },
    DriverInfo: { DriverCarIdx: PLAYER, Drivers: drivers },
  }) as unknown as Session;

const GTE = 'Ferrari 488 GTE EVO';
const LMP2 = 'Oreca 07';

interface SimCar {
  carIdx: number;
  lapTimes: number[];
  invalidLaps?: number[];
  pitLaps?: number[];
  throttleCeiling?: number;
  stoppedUntil?: number;
  silent?: boolean;
  distanceM: number;
  lap: number;
  lastLapTime: number;
  bestLapTime: number;
  publishAt: number;
  publishValue: number;
}

const simCar = (
  carIdx: number,
  lapTimes: number[],
  extra: Partial<SimCar> = {}
): SimCar => ({
  carIdx,
  lapTimes,
  distanceM: TRACK_M / 2,
  lap: 0,
  lastLapTime: -1,
  bestLapTime: -1,
  publishAt: -1,
  publishValue: -1,
  ...extra,
});

const lapTimeOf = (car: SimCar, lap: number) =>
  car.lapTimes[Math.min(lap, car.lapTimes.length) - 1];

class Sim {
  time = 100;
  sessionNum = 1;

  constructor(
    private readonly processor: SessionBestLapProcessor,
    readonly cars: SimCar[]
  ) {}

  frame(): Telemetry {
    const n = CARS;
    const inputs = new Array<number>(n * LMU_CAR_INPUTS_STRIDE).fill(-1);
    const pct = new Array<number>(n).fill(-1);
    const speed = new Array<number>(n).fill(-1);
    const onPit = new Array<boolean>(n).fill(false);
    const surface = new Array<number>(n).fill(-1);
    const last = new Array<number>(n).fill(-1);
    const best = new Array<number>(n).fill(-1);
    const completed = new Array<number>(n).fill(-1);
    for (const car of this.cars) {
      const i = car.carIdx;
      const lapTime = lapTimeOf(car, Math.max(1, car.lap));
      inputs[i * LMU_CAR_INPUTS_STRIDE] = car.silent ? -1 : this.time;
      const stopped = this.time < (car.stoppedUntil ?? -1);
      inputs[i * LMU_CAR_INPUTS_STRIDE + 1] = stopped
        ? 1
        : (car.throttleCeiling ?? 1) * (car.distanceM < TRACK_M / 2 ? 1 : 0.5);
      inputs[i * LMU_CAR_INPUTS_STRIDE + 2] = 0;
      inputs[i * LMU_CAR_INPUTS_STRIDE + 3] = 0;
      pct[i] = car.distanceM / TRACK_M;
      speed[i] = stopped ? 0.5 : TRACK_M / lapTime;
      onPit[i] = car.pitLaps?.includes(car.lap) ?? false;
      surface[i] = onPit[i] ? 2 : 3;
      last[i] = car.lastLapTime;
      best[i] = car.bestLapTime;
      completed[i] = Math.max(0, car.lap - 1);
    }
    const values: Record<string, unknown[]> = {
      SessionTime: [this.time],
      SessionNum: [this.sessionNum],
      LmuCarIdxInputs: inputs,
      CarIdxLapDistPct: pct,
      LmuCarIdxSpeed: speed,
      CarIdxGear: new Array<number>(n).fill(4),
      CarIdxOnPitRoad: onPit,
      CarIdxTrackSurface: surface,
      CarIdxLastLapTime: last,
      CarIdxBestLapTime: best,
      CarIdxLapCompleted: completed,
      CarIdxPosition: this.cars.map((_, index) => index + 1),
      LmuCarIdxLapInvalidated: new Array<number>(n).fill(0),
      LmuCarIdxCountLapFlag: new Array<number>(n).fill(2),
    };
    return Object.fromEntries(
      Object.entries(values).map(([key, value]) => [key, { value }])
    ) as unknown as Telemetry;
  }

  run(seconds: number): void {
    const steps = Math.round(seconds / DT);
    for (let step = 0; step < steps; step += 1) {
      this.time += DT;
      for (const car of this.cars) this.advance(car);
      this.processor.onFrame(this.frame());
    }
  }

  private advance(car: SimCar): void {
    const lapTime = lapTimeOf(car, Math.max(1, car.lap));
    car.distanceM += (TRACK_M / lapTime) * DT;
    if (car.distanceM >= TRACK_M) {
      car.distanceM -= TRACK_M;
      if (car.lap >= 1) {
        const invalid = car.invalidLaps?.includes(car.lap) ?? false;
        car.publishAt = this.time + 0.2;
        car.publishValue = invalid ? -1 : lapTime;
      }
      car.lap += 1;
    }
    if (car.publishAt >= 0 && this.time >= car.publishAt) {
      car.lastLapTime = car.publishValue;
      if (
        car.publishValue > 0 &&
        (car.bestLapTime < 0 || car.publishValue < car.bestLapTime)
      ) {
        car.bestLapTime = car.publishValue;
      }
      car.publishAt = -1;
    }
  }
}

const setup = (
  cars: SimCar[],
  drivers: Driver[],
  maxDrivers = 5,
  holder = new SessionBestLapHolder()
) => {
  const processor = new SessionBestLapProcessor({
    store: holder,
    maxDrivers: () => maxDrivers,
    now: () => 1234,
  });
  processor.init(session(drivers));
  return { processor, holder, sim: new Sim(processor, cars) };
};

const gteGrid = () => [
  driver(0, GTE, 'Player'),
  driver(1, GTE, 'Alice'),
  driver(2, GTE, 'Bruno'),
  driver(3, LMP2, 'Chen'),
  driver(4, GTE, 'Dana'),
  driver(5, GTE, 'Eli'),
];

describe('SessionBestLapProcessor', () => {
  it("keeps another driver's clean lap, with their inputs, as the session best", () => {
    const { processor, holder, sim } = setup(
      [simCar(0, [84.0, 84.1]), simCar(1, [82.0, 81.5])],
      gteGrid()
    );

    sim.run(84 * 3);

    expect(processor.snapshot().best).toEqual({
      carIdx: 1,
      driverName: 'Alice',
      lapTimeSec: 81.5,
      restored: false,
    });
    const lap = holder.current();
    expect(lap?.carName).toBe(GTE);
    expect(lap?.trackLengthM).toBe(TRACK_M);
    expect(lap?.recordedAt).toBe(1234);
    expect(lap?.samples.length).toBeGreaterThan(3000);
    expect(lap?.samples.throttle[100]).toBeCloseTo(1);
    expect(lap?.samples.throttle[lap.samples.length - 100]).toBeCloseTo(0.5);
    expect(lap?.samples.distanceM[0]).toBeLessThan(5);
  });

  it("scales a car's throttle to the ceiling it is held under", () => {
    const { holder, sim } = setup(
      [
        simCar(0, [84.0, 84.1]),
        simCar(1, [82.0, 81.5], { throttleCeiling: 0.881 }),
      ],
      gteGrid()
    );

    sim.run(84 * 3);

    const lap = holder.current();
    expect(lap?.carIdx).toBe(1);
    const throttle = Array.from(lap?.samples.throttle ?? []);
    expect(Math.max(...throttle)).toBeCloseTo(1);
    expect(Math.min(...throttle)).toBeCloseTo(0.5);
  });

  it('ignores a full-throttle blip while the car is stopped', () => {
    const { holder, sim } = setup(
      [
        simCar(0, [84.0, 84.1]),
        simCar(1, [82.0, 81.5], { throttleCeiling: 0.926, stoppedUntil: 102 }),
      ],
      gteGrid()
    );

    sim.run(84 * 3);

    const throttle = Array.from(holder.current()?.samples.throttle ?? []);
    expect(Math.max(...throttle)).toBeCloseTo(1);
    expect(Math.min(...throttle)).toBeCloseTo(0.5);
  });

  it('leaves a throttle trace alone when the car never gets near full', () => {
    const { holder, sim } = setup(
      [
        simCar(0, [84.0, 84.1]),
        simCar(1, [82.0, 81.5], { throttleCeiling: 0.4 }),
      ],
      gteGrid()
    );

    sim.run(84 * 3);

    const throttle = Array.from(holder.current()?.samples.throttle ?? []);
    expect(Math.max(...throttle)).toBeCloseTo(0.4);
  });

  it('replaces the best only with a faster lap', () => {
    const { processor, sim } = setup(
      [simCar(0, [80.0, 80.4, 79.0]), simCar(1, [80.2, 79.5, 85.0])],
      gteGrid()
    );

    sim.run(80 * 2.4);
    expect(processor.snapshot().best?.lapTimeSec).toBe(80.0);

    sim.run(80);
    expect(processor.snapshot().best).toMatchObject({
      carIdx: 1,
      lapTimeSec: 79.5,
    });

    sim.run(85);
    expect(processor.snapshot().best).toMatchObject({
      carIdx: 0,
      lapTimeSec: 79.0,
    });
  });

  it('ignores cars of another model however fast they are', () => {
    const { processor, sim } = setup(
      [simCar(0, [84.0, 84.1]), simCar(3, [70.0, 70.1])],
      gteGrid()
    );

    sim.run(84 * 3);

    expect(processor.snapshot().best).toMatchObject({ carIdx: 0 });
    expect(processor.snapshot().watchedCarIdxs).not.toContain(3);
  });

  it('never keeps a lap the sim did not time, or one driven through the pits', () => {
    const { processor, sim } = setup(
      [
        simCar(0, [95.0, 95.1]),
        simCar(1, [80.0], { invalidLaps: [1] }),
        simCar(2, [81.0], { pitLaps: [1] }),
      ],
      gteGrid()
    );

    sim.run(80 * 1.7);

    expect(processor.snapshot().best).toBeNull();
  });

  it('records the player and only the quickest N others of the model', () => {
    const { processor, sim } = setup(
      [
        simCar(0, [90]),
        simCar(1, [88]),
        simCar(2, [84]),
        simCar(4, [86]),
        simCar(5, [82]),
      ],
      gteGrid(),
      2
    );

    const watched = () => [...processor.snapshot().watchedCarIdxs].sort();
    sim.run(1);
    expect(watched()).toEqual([0, 1, 2]);

    sim.run(90 * 3.5);
    expect(watched()).toEqual([0, 2, 5]);
  });

  it('lets go of watched cars whose telemetry stopped so faster ones can enter', () => {
    const { processor, sim } = setup(
      [simCar(0, [500]), simCar(1, [500]), simCar(2, [500]), simCar(4, [500])],
      gteGrid(),
      1
    );
    const watched = () => [...processor.snapshot().watchedCarIdxs].sort();
    sim.run(1);
    expect(watched()).toEqual([0, 1]);

    sim.cars[1].silent = true;
    sim.cars[2].bestLapTime = 80;
    sim.run(1.5);
    expect(watched()).toEqual([0, 1, 2]);

    sim.cars[2].silent = true;
    sim.cars[3].bestLapTime = 79;
    sim.run(1.5);
    expect(watched()).not.toContain(4);

    sim.run(12);
    expect(watched()).toContain(4);
  });

  it('keeps a slower car that still sends telemetry until its lap ends', () => {
    const { processor, sim } = setup(
      [
        simCar(0, [500]),
        simCar(1, [500], { distanceM: 995 }),
        simCar(2, [500]),
      ],
      gteGrid(),
      1
    );
    sim.run(4);
    sim.cars[2].bestLapTime = 80;
    sim.run(15);

    expect([...processor.snapshot().watchedCarIdxs].sort()).toEqual([0, 1, 2]);
  });

  it('does not keep a lap that was already under way when watching began', () => {
    const { processor, sim } = setup(
      [
        simCar(0, [90, 90, 90]),
        simCar(1, [82, 81.5, 81.5], { distanceM: 20, lap: 1 }),
      ],
      gteGrid()
    );

    sim.run(82);
    expect(processor.snapshot().best).toBeNull();

    sim.run(83);
    expect(processor.snapshot().best).toMatchObject({
      carIdx: 1,
      lapTimeSec: 81.5,
    });
  });

  it('lets go of a car that has left the session', () => {
    const player = driver(0, GTE, 'Player');
    const { processor, sim } = setup(
      [simCar(0, [90]), simCar(1, [88])],
      [player, driver(1, GTE, 'Alice')]
    );
    sim.run(1);
    expect([...processor.snapshot().watchedCarIdxs].sort()).toEqual([0, 1]);

    sim.cars.splice(1, 1);
    processor.init(session([player]));
    sim.run(1);

    expect(processor.snapshot().watchedCarIdxs).toEqual([0]);
  });

  it('keeps re-ranking after the session clock goes back', () => {
    const { processor, sim } = setup(
      [simCar(0, [90]), simCar(1, [88]), simCar(2, [84])],
      gteGrid(),
      1
    );
    sim.run(1);
    expect(processor.snapshot().watchedCarIdxs).not.toContain(2);

    sim.time = 10;
    sim.cars[2].bestLapTime = 80;
    sim.run(1.5);

    expect(processor.snapshot().watchedCarIdxs).toContain(2);
  });

  it('keeps the best into the next session on the same track and car', () => {
    const { processor, sim } = setup([simCar(0, [84.0, 84.1])], gteGrid());
    sim.run(84 * 2.6);
    expect(processor.snapshot().best).not.toBeNull();

    sim.sessionNum = 2;
    processor.init(session(gteGrid(), 8));
    sim.run(1);

    expect(processor.snapshot().best?.lapTimeSec).toBe(84.0);
  });

  it('drops the best for another car or track config', () => {
    const { processor, holder, sim } = setup(
      [simCar(0, [84.0, 84.1])],
      gteGrid()
    );
    sim.run(84 * 2.6);
    expect(processor.snapshot().best).not.toBeNull();

    processor.init(session([driver(0, LMP2, 'Player')]));
    sim.run(1);
    expect(processor.snapshot().best).toBeNull();
    expect(holder.current()).toBeNull();

    processor.init({
      ...session(gteGrid()),
      WeekendInfo: {
        ...session(gteGrid()).WeekendInfo,
        TrackConfigName: 'Short',
      },
    } as Session);
    sim.run(1);
    expect(processor.snapshot().best).toBeNull();
  });

  it('keeps the best across a new processor for the same session', () => {
    const holder = new SessionBestLapHolder();
    const first = setup([simCar(0, [84.0, 84.1])], gteGrid(), 5, holder);
    first.sim.run(84 * 2.6);
    first.processor.dispose();

    const second = setup([simCar(0, [84.0])], gteGrid(), 5, holder);
    second.sim.run(1);

    expect(second.processor.snapshot().best?.lapTimeSec).toBe(84.0);
  });

  it('does nothing without per-car inputs, as under iRacing', () => {
    const processor = new SessionBestLapProcessor({
      store: new SessionBestLapHolder(),
    });
    processor.init(session(gteGrid()));
    processor.onFrame({
      SessionTime: { value: [1] },
      CarIdxLapDistPct: { value: [0.5, 0.5] },
    } as unknown as Telemetry);

    expect(processor.snapshot()).toEqual({
      version: 0,
      best: null,
      watchedCarIdxs: [],
    });
  });

  it('stops recording in a replay', () => {
    const { processor, sim } = setup([simCar(0, [84.0, 84.1])], gteGrid());
    processor.onLifecycle({ type: 'enter', replay: true });

    sim.run(84 * 2.6);

    expect(processor.snapshot().best).toBeNull();
    expect(processor.snapshot().watchedCarIdxs).toEqual([]);
  });
});
