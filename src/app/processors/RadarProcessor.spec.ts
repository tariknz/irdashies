import { describe, expect, it, vi } from 'vitest';
import type { Session, Telemetry } from '@irdashies/types';
import { CarLeftRight, GlobalFlags, TrackLocation } from '@irdashies/types';
import { DEFAULT_RADAR_TUNING } from '../../types/widgetConfigs';
import radarManifest from '../../types/widgets/radar';
import rollingTelemetry from '../../../test-data/1752616787255/telemetry.json';
import rollingSession from '../../../test-data/1752616787255/session.json';
import standingTelemetry from '../../../test-data/1731663749009/telemetry.json';
import standingSession from '../../../test-data/1731663749009/session.json';
import {
  parseTrackLength,
  RADAR_MAX_RANGE_M,
  RadarProcessor,
} from './RadarProcessor';

const TRACK_LENGTH = 4000;

const session = (
  drivers: {
    CarIdx: number;
    CarIsPaceCar?: number;
    IsSpectator?: number;
  }[] = []
) =>
  ({
    WeekendInfo: { TrackLength: '4.00 km' },
    DriverInfo: { Drivers: drivers },
  }) as unknown as Session;

interface FrameOptions {
  time: number;
  pcts: number[];
  camCarIdx?: number;
  playerCarIdx?: number;
  onPitRoad?: boolean[];
  surfaces?: number[];
  isOnTrack?: boolean;
  carLeftRight?: number;
  brake?: number;
  sessionFlags?: number;
}

const frame = ({
  time,
  pcts,
  camCarIdx = 0,
  playerCarIdx = 0,
  onPitRoad = pcts.map(() => false),
  surfaces = pcts.map(() => TrackLocation.OnTrack),
  isOnTrack = true,
  carLeftRight = CarLeftRight.Clear,
  brake = 0,
  sessionFlags = 0,
}: FrameOptions) =>
  ({
    SessionTime: { value: [time] },
    CarIdxLapDistPct: { value: pcts },
    CamCarIdx: { value: [camCarIdx] },
    PlayerCarIdx: { value: [playerCarIdx] },
    CarIdxOnPitRoad: { value: onPitRoad },
    CarIdxTrackSurface: { value: surfaces },
    IsOnTrack: { value: [isOnTrack] },
    CarLeftRight: { value: [carLeftRight] },
    Brake: { value: [brake] },
    SessionFlags: { value: [sessionFlags] },
  }) as unknown as Telemetry;

/** Lap fraction for a distance in metres on the test track. */
const m = (metres: number) => metres / TRACK_LENGTH;

const createProcessor = (drivers?: Parameters<typeof session>[0]) => {
  const processor = new RadarProcessor();
  processor.init(session(drivers));
  return processor;
};

describe('parseTrackLength', () => {
  it('reads kilometres, miles and bare metres', () => {
    expect(parseTrackLength('5.51 km')).toBeCloseTo(5510);
    expect(parseTrackLength('2.50 mi')).toBeCloseTo(4023.36);
    expect(parseTrackLength('800')).toBe(800);
  });

  it('returns 0 for missing or malformed input', () => {
    expect(parseTrackLength(undefined)).toBe(0);
    expect(parseTrackLength('fast km')).toBe(0);
  });
});

describe('RadarProcessor', () => {
  it('measures rivals in metres along the track, nearest first', () => {
    const processor = createProcessor();
    processor.onFrame(frame({ time: 1, pcts: [0.5, 0.5 + m(30), 0.5 - m(8)] }));

    const { cars, focusCarIdx, trackLength } = processor.snapshot();
    expect(focusCarIdx).toBe(0);
    expect(trackLength).toBe(TRACK_LENGTH);
    expect(cars.map((car) => car.carIdx)).toEqual([2, 1]);
    expect(cars[0].dist).toBeCloseTo(-8);
    expect(cars[1].dist).toBeCloseTo(30);
    expect(cars.every((car) => car.lane === 0)).toBe(true);
  });

  it('does not mutate a published snapshot when the next frame arrives', () => {
    const processor = createProcessor();
    processor.onFrame(frame({ time: 1, pcts: [0.5, 0.5 + m(30)] }));
    const published = processor.snapshot();

    processor.onFrame(frame({ time: 2, pcts: [0.5, 0.5 + m(5)] }));

    expect(processor.snapshot().cars[0].dist).toBeCloseTo(5);
    expect(published.cars[0].dist).toBeCloseTo(30);
  });

  it('measures across the start/finish line by the short way', () => {
    const processor = createProcessor();
    processor.onFrame(frame({ time: 1, pcts: [0.999, m(6), 1 - m(10)] }));

    const dists = processor.snapshot().cars.map((car) => car.dist);
    expect(dists[0]).toBeCloseTo(-10 + 0.001 * TRACK_LENGTH);
    expect(dists[1]).toBeCloseTo(6 + 0.001 * TRACK_LENGTH);
  });

  it('drops cars beyond range, out of the world, and the pace car', () => {
    const processor = createProcessor([{ CarIdx: 3, CarIsPaceCar: 1 }]);
    processor.onFrame(
      frame({
        time: 1,
        pcts: [0.5, 0.5 + m(RADAR_MAX_RANGE_M + 1), 0.5 + m(5), 0.5 + m(2)],
        surfaces: [
          TrackLocation.OnTrack,
          TrackLocation.OnTrack,
          TrackLocation.NotInWorld,
          TrackLocation.OnTrack,
        ],
      })
    );

    expect(processor.snapshot().cars).toEqual([]);
  });

  it('centres on the camera car when spectating', () => {
    const processor = createProcessor();
    processor.onFrame(
      frame({ time: 1, pcts: [0.1, 0.5, 0.5 + m(4)], camCarIdx: 1 })
    );

    const snapshot = processor.snapshot();
    expect(snapshot.focusCarIdx).toBe(1);
    expect(snapshot.cars.map((car) => car.carIdx)).toEqual([2]);
  });

  it('derives speeds from progress so the renderer can extrapolate', () => {
    const processor = createProcessor();
    // Focus at 50 m/s, rival 10 m behind at 55 m/s, 60 frames a second.
    for (let tick = 0; tick <= 60; tick += 1) {
      const time = tick / 60;
      processor.onFrame(
        frame({
          time,
          pcts: [0.5 + m(50 * time), 0.5 + m(-10 + 55 * time)],
        })
      );
    }

    const snapshot = processor.snapshot();
    expect(snapshot.playerSpeed).toBeCloseTo(50, 1);
    expect(snapshot.cars[0].relativeSpeed).toBeCloseTo(5, 1);
  });

  it('smooths speeds the same at any call rate', () => {
    // A rival jumps from 50 to 60 m/s; read how far the average has moved
    // 0.2 s later when called at 25 and at 60 frames a second.
    const closingAfterStep = (hz: number) => {
      const processor = createProcessor();
      let rival = 0.5 - m(20);
      for (let tick = 0; tick <= hz * 1.2; tick += 1) {
        const time = tick / hz;
        rival += m((time <= 1 ? 50 : 60) / hz);
        processor.onFrame(frame({ time, pcts: [0.5 + m(50 * time), rival] }));
      }
      return processor.snapshot().cars[0].relativeSpeed;
    };

    expect(closingAfterStep(25)).toBeCloseTo(closingAfterStep(60), 2);
  });

  it('weights the newest speed sample by speedSmoothing at 25 Hz', () => {
    const processor = createProcessor();
    // Rival at 10 m/s, focus parked: the first frame only seeds positions.
    for (let tick = 0; tick <= 1; tick += 1) {
      const time = tick / 25;
      processor.onFrame(
        frame({ time, pcts: [0.5, 0.5 - m(20) + m(10 * time)] })
      );
    }

    const { speedSmoothing } = DEFAULT_RADAR_TUNING;
    expect(Math.abs(processor.snapshot().cars[0].relativeSpeed)).toBeCloseTo(
      10 * speedSmoothing,
      1
    );
  });

  it('ignores a teleport instead of reporting a huge speed', () => {
    const processor = createProcessor();
    processor.onFrame(frame({ time: 0, pcts: [0.5, 0.5 - m(5)] }));
    processor.onFrame(frame({ time: 1 / 60, pcts: [0.5, 0.5 + m(5)] }));

    expect(processor.snapshot().cars[0].relativeSpeed).toBe(0);
  });

  it('reports pit road and off-track state per car', () => {
    const processor = createProcessor();
    processor.onFrame(
      frame({
        time: 1,
        pcts: [0.5, 0.5 + m(3), 0.5 + m(6)],
        onPitRoad: [true, true, false],
        surfaces: [
          TrackLocation.ApproachingPits,
          TrackLocation.InPitStall,
          TrackLocation.OffTrack,
        ],
      })
    );

    const { cars, focusOnPitRoad, focusInPitBox } = processor.snapshot();
    expect(focusOnPitRoad).toBe(true);
    expect(focusInPitBox).toBe(false);
    expect(cars).toMatchObject([
      { carIdx: 1, onPitRoad: true, offTrack: false },
      { carIdx: 2, onPitRoad: false, offTrack: true },
    ]);
  });

  it('leaves a pit road car alongside, but spaces a track car out', () => {
    const processor = createProcessor();
    processor.onFrame(
      frame({
        time: 1,
        pcts: [0.5, 0.5 + m(2), 0.5 - m(2)],
        onPitRoad: [false, true, false],
        carLeftRight: CarLeftRight.Clear,
      })
    );

    const byIdx = new Map(
      processor.snapshot().cars.map((car) => [car.carIdx, car.dist])
    );
    expect(byIdx.get(1)).toBeCloseTo(2);
    expect(byIdx.get(2)).toBeCloseTo(-5);
  });

  it('spaces out pit road cars, not track cars, for a focus car in the pits', () => {
    const processor = createProcessor();
    processor.onFrame(
      frame({
        time: 1,
        pcts: [0.5, 0.5 + m(2), 0.5 - m(2)],
        onPitRoad: [true, true, false],
        carLeftRight: CarLeftRight.Clear,
      })
    );

    const byIdx = new Map(
      processor.snapshot().cars.map((car) => [car.carIdx, car.dist])
    );
    expect(byIdx.get(1)).toBeCloseTo(5);
    expect(byIdx.get(2)).toBeCloseTo(-2);
  });

  it('reports the focus car parked in its pit box', () => {
    const processor = createProcessor();
    processor.onFrame(
      frame({
        time: 1,
        pcts: [0.5, 0.5 + m(8)],
        onPitRoad: [true, true],
        surfaces: [TrackLocation.InPitStall, TrackLocation.OnTrack],
      })
    );

    expect(processor.snapshot().focusInPitBox).toBe(true);
  });

  it('reports our brake pedal only while we drive the focus car', () => {
    const processor = createProcessor();
    processor.onFrame(frame({ time: 1, pcts: [0.5, 0.5 + m(8)], brake: 0.7 }));
    expect(processor.snapshot().focusBrake).toBe(0.7);

    processor.onFrame(
      frame({ time: 1.04, pcts: [0.5, 0.5 + m(8)], brake: 0.7, camCarIdx: 1 })
    );
    expect(processor.snapshot().focusBrake).toBeNull();
  });

  it('reports a yellow or caution as out', () => {
    const processor = createProcessor();
    processor.onFrame(frame({ time: 1, pcts: [0.5, 0.5 + m(8)] }));
    expect(processor.snapshot().caution).toBe(false);

    processor.onFrame(
      frame({
        time: 1.04,
        pcts: [0.5, 0.5 + m(8)],
        sessionFlags: GlobalFlags.CautionWaving,
      })
    );
    expect(processor.snapshot().caution).toBe(true);
  });

  it('does not republish an unchanged empty radar', () => {
    const processor = createProcessor();
    processor.onFrame(frame({ time: 1, pcts: [0.5, 0.9] }));
    const version = processor.snapshot().version;

    processor.onFrame(frame({ time: 1, pcts: [0.5, 0.9] }));
    expect(processor.snapshot().version).toBe(version);

    processor.onFrame(frame({ time: 1.1, pcts: [0.51, 0.9] }));
    expect(processor.snapshot().version).toBe(version + 1);
  });

  it('publishes nothing before a session gives the track length', () => {
    const processor = new RadarProcessor();
    processor.onFrame(frame({ time: 1, pcts: [0.5, 0.5 + m(5)] }));

    expect(processor.snapshot().cars).toEqual([]);
  });

  it('puts a car the spotter calls alongside in its lane', () => {
    const processor = createProcessor();
    for (let tick = 0; tick <= 60; tick += 1) {
      processor.onFrame(
        frame({
          time: tick / 60,
          pcts: [0.5, 0.5 - m(1), 0.5 + m(40)],
          carLeftRight: CarLeftRight.CarLeft,
        })
      );
    }

    expect(processor.snapshot().cars).toMatchObject([
      { carIdx: 1, lane: -1, laneSource: 'spotter' },
      { carIdx: 2, lane: 0, laneSource: 'none' },
    ]);
  });

  it('does not apply the spotter while watching another car', () => {
    const processor = createProcessor();
    for (let tick = 0; tick <= 60; tick += 1) {
      processor.onFrame(
        frame({
          time: tick / 60,
          pcts: [0.1, 0.5, 0.5 - m(1)],
          camCarIdx: 1,
          carLeftRight: CarLeftRight.CarLeft,
        })
      );
    }

    expect(processor.snapshot().cars).toMatchObject([
      { carIdx: 2, lane: 0, laneSource: 'none' },
    ]);
  });

  it('does not space cars out while watching another car', () => {
    const processor = createProcessor();
    processor.onFrame(
      frame({
        time: 1,
        pcts: [0.1, 0.5, 0.5 + m(2)],
        camCarIdx: 1,
        carLeftRight: CarLeftRight.Clear,
      })
    );

    // No spotter for a camera car: side by side stays side by side.
    expect(processor.snapshot().cars[0].dist).toBeCloseTo(2);
  });

  it('reads the pace formation from a recorded rolling start', () => {
    const processor = new RadarProcessor();
    processor.init(rollingSession as unknown as Session);
    processor.onFrame(rollingTelemetry as unknown as Telemetry);

    const { formation, follow, cars } = processor.snapshot();
    expect(formation).toBe('pace');
    expect(follow).toMatchObject({ isPaceCar: false });
    expect(follow?.dist).toBeGreaterThan(0);
    expect(cars.every((car) => car.laneSource === 'pace')).toBe(true);

    // This is Interlagos, where the pole line is on the left: cars in it sit
    // left of us.
    const base = rollingTelemetry as unknown as Record<
      string,
      { value: unknown[] }
    >;
    const lines = base.CarIdxPaceLine.value as number[];
    const mine = lines[base.PlayerCarIdx.value[0] as number];
    const towardsPole = cars.filter((car) => lines[car.carIdx] < mine);
    expect(towardsPole.length).toBeGreaterThan(0);
    expect(towardsPole.every((car) => car.lane < 0)).toBe(true);
  });

  it('puts the pole line on the right where the track says so', () => {
    // The same recording on Lime Rock, whose pole line is on the right.
    const session = structuredClone(rollingSession) as unknown as Session;
    session.WeekendInfo.TrackID = 353;
    session.WeekendInfo.TrackName = 'limerock 2019 gp';
    const processor = new RadarProcessor();
    processor.init(session);
    processor.onFrame(rollingTelemetry as unknown as Telemetry);

    const base = rollingTelemetry as unknown as Record<
      string,
      { value: unknown[] }
    >;
    const lines = base.CarIdxPaceLine.value as number[];
    const mine = lines[base.PlayerCarIdx.value[0] as number];
    const towardsPole = processor
      .snapshot()
      .cars.filter((car) => lines[car.carIdx] < mine);
    expect(towardsPole.length).toBeGreaterThan(0);
    expect(towardsPole.every((car) => car.lane > 0)).toBe(true);
  });

  it('follows the pole side the player set, and says so for a moment', () => {
    const player: { poleLeft?: boolean } = {};
    const poleSides = {
      override: (_trackId: number | undefined, situation: string) =>
        situation === 'start' ? player.poleLeft : undefined,
      setTrack: vi.fn(),
    };
    const session = structuredClone(rollingSession) as unknown as Session;
    session.WeekendInfo.TrackID = 353;
    session.WeekendInfo.TrackName = 'limerock 2019 gp';
    const processor = new RadarProcessor(undefined, poleSides);
    processor.init(session);
    expect(poleSides.setTrack).toHaveBeenCalledWith(353, false, 'start');

    const base = rollingTelemetry as unknown as Record<
      string,
      { value: unknown[] }
    >;
    const lines = base.CarIdxPaceLine.value as number[];
    const mine = lines[base.PlayerCarIdx.value[0] as number];
    const sideOfPole = () => {
      const towards = processor
        .snapshot()
        .cars.filter((car) => lines[car.carIdx] < mine);
      return towards.every((car) => car.lane < 0) ? 'left' : 'right';
    };
    const at = (time: number) =>
      ({
        ...rollingTelemetry,
        SessionTime: { value: [time] },
      }) as unknown as Telemetry;

    processor.onFrame(at(100));
    expect(sideOfPole()).toBe('right');
    expect(processor.snapshot().poleSideNotice).toBeNull();

    player.poleLeft = true;
    processor.onFrame(at(101));
    expect(sideOfPole()).toBe('left');
    expect(processor.snapshot().poleSideNotice).toBe('left');

    processor.onFrame(at(105));
    expect(processor.snapshot().poleSideNotice).toBeNull();

    // Scrubbing back to the flip must not bring the old notice back.
    processor.onFrame(at(99));
    processor.onFrame(at(101));
    expect(processor.snapshot().poleSideNotice).toBeNull();
  });

  it('keeps the start and the restart apart, saying nothing when only the situation changes', () => {
    const player: { restartLeft?: boolean } = { restartLeft: true };
    const poleSides = {
      override: (_trackId: number | undefined, situation: string) =>
        situation === 'restart' ? player.restartLeft : undefined,
      setTrack: vi.fn(),
    };
    const session = structuredClone(rollingSession) as unknown as Session;
    session.WeekendInfo.TrackID = 353;
    session.WeekendInfo.TrackName = 'limerock 2019 gp';
    const processor = new RadarProcessor(undefined, poleSides);
    processor.init(session);

    const frame = (time: number, paceMode: number) =>
      ({
        ...rollingTelemetry,
        SessionTime: { value: [time] },
        PaceMode: { value: [paceMode] },
      }) as unknown as Telemetry;

    // A rolling start: no correction, the table's right-hand pole.
    processor.onFrame(frame(100, 1));
    expect(poleSides.setTrack).toHaveBeenLastCalledWith(353, false, 'start');

    // The restart has its own correction; nobody pressed anything.
    processor.onFrame(frame(101, 3));
    expect(poleSides.setTrack).toHaveBeenLastCalledWith(353, false, 'restart');
    expect(processor.snapshot().poleSideNotice).toBeNull();
    expect(
      processor.snapshot().cars.some((car) => car.laneSource === 'pace')
    ).toBe(true);
  });

  it('puts the middle of the road half a lane over, on the other side after a flip', () => {
    const player: { poleLeft?: boolean } = {};
    const poleSides = {
      override: () => player.poleLeft,
      setTrack: vi.fn(),
    };
    const session = structuredClone(rollingSession) as unknown as Session;
    session.WeekendInfo.TrackID = 353;
    session.WeekendInfo.TrackName = 'limerock 2019 gp';
    const processor = new RadarProcessor(undefined, poleSides);
    processor.init(session);
    const base = rollingTelemetry as unknown as Record<
      string,
      { value: unknown[] }
    >;
    const lines = base.CarIdxPaceLine.value as number[];
    const myLine = lines[base.PlayerCarIdx.value[0] as number];
    const at = (time: number) =>
      ({
        ...rollingTelemetry,
        SessionTime: { value: [time] },
      }) as unknown as Telemetry;

    // Pole line on the right (the table's side here): in the pole line we sit
    // right of the middle, so the road lies to our left; in the other, right.
    processor.onFrame(at(100));
    const before = processor.snapshot().roadLane;
    expect(before).toBe(myLine === 0 ? -0.5 : 0.5);

    player.poleLeft = true;
    processor.onFrame(at(101));
    expect(processor.snapshot().roadLane).toBe(-before);
  });

  it('stops aiming the flip key at its track once the host drops it', () => {
    const poleSides = { override: () => undefined, setTrack: vi.fn() };
    const session = structuredClone(rollingSession) as unknown as Session;
    session.WeekendInfo.TrackID = 353;
    const processor = new RadarProcessor(undefined, poleSides);
    processor.init(session);

    processor.dispose();

    expect(poleSides.setTrack).toHaveBeenLastCalledWith(
      undefined,
      false,
      'start'
    );
  });

  it('has no road offset outside a formation', () => {
    const processor = new RadarProcessor();
    processor.init(rollingSession as unknown as Session);
    expect(processor.snapshot().roadLane).toBe(0);
  });

  it('puts the pole column of a standing grid on the left, and a flip moves it', () => {
    const player: { poleLeft?: boolean } = {};
    const poleSides = {
      override: (_trackId: number | undefined, situation: string) =>
        situation === 'grid' ? player.poleLeft : undefined,
      setTrack: vi.fn(),
    };
    const processor = new RadarProcessor(undefined, poleSides);
    processor.init(standingSession as unknown as Session);
    const at = (time: number) =>
      ({
        ...standingTelemetry,
        SessionTime: { value: [time] },
      }) as unknown as Telemetry;

    processor.onFrame(at(100));
    expect(processor.snapshot().formation).toBe('grid');
    expect(poleSides.setTrack).toHaveBeenLastCalledWith(
      expect.anything(),
      true,
      'grid'
    );
    const lanes = () =>
      processor
        .snapshot()
        .cars.filter((car) => car.laneSource === 'grid')
        .map((car) => car.lane);
    const before = lanes();
    expect(before.length).toBeGreaterThan(0);
    const roadBefore = processor.snapshot().roadLane;

    player.poleLeft = false;
    processor.onFrame(at(101));
    // Everything mirrors: the cars beside us, and the road under the grid.
    expect(lanes()).toEqual(before.map((lane) => (lane === 0 ? 0 : -lane)));
    expect(processor.snapshot().roadLane).toBe(-roadBefore);
    expect(processor.snapshot().poleSideNotice).toBe('right');
  });

  const limeRock = () => {
    const session = structuredClone(rollingSession) as unknown as Session;
    session.WeekendInfo.TrackID = 353;
    session.WeekendInfo.TrackName = 'limerock 2019 gp';
    return session;
  };

  it('does not space cars apart when the spotter says nothing at all', () => {
    const processor = createProcessor();
    processor.onFrame(
      frame({
        time: 1,
        pcts: [0.5, 0.5 + m(2)],
        onPitRoad: [false, false],
        carLeftRight: CarLeftRight.Off,
      })
    );
    expect(processor.snapshot().cars[0].dist).toBeCloseTo(2);
  });

  it('keeps a flip and its message when session info arrives again', () => {
    const player: { poleLeft?: boolean } = {};
    const poleSides = {
      override: () => player.poleLeft,
      setTrack: vi.fn(),
    };
    const session = limeRock();
    const processor = new RadarProcessor(undefined, poleSides);
    processor.init(session);
    const at = (time: number) =>
      ({
        ...rollingTelemetry,
        SessionTime: { value: [time] },
      }) as unknown as Telemetry;
    processor.onFrame(at(100));

    player.poleLeft = true;
    processor.onFrame(at(101));
    expect(processor.snapshot().poleSideNotice).toBe('left');

    // The sim sends the session again, as it does all the time in a race.
    processor.init(session);
    poleSides.setTrack.mockClear();
    processor.onFrame(at(101.04));
    expect(processor.snapshot().poleSideNotice).toBe('left');
    expect(poleSides.setTrack).not.toHaveBeenCalled();
  });

  it('forgets the track when the session ends, so the key has nothing to flip', () => {
    const poleSides = { override: () => undefined, setTrack: vi.fn() };
    const processor = new RadarProcessor(undefined, poleSides);
    processor.init(rollingSession as unknown as Session);
    processor.onLifecycle({ type: 'disconnect' });
    expect(poleSides.setTrack).toHaveBeenLastCalledWith(
      undefined,
      false,
      'start'
    );
  });

  it('shows the message only shortly after the flip, even in a rewound replay', () => {
    const player: { poleLeft?: boolean } = {};
    const poleSides = {
      override: () => player.poleLeft,
      setTrack: vi.fn(),
    };
    const processor = new RadarProcessor(undefined, poleSides);
    processor.init(limeRock());
    const at = (time: number) =>
      ({
        ...rollingTelemetry,
        SessionTime: { value: [time] },
      }) as unknown as Telemetry;
    processor.onFrame(at(100));
    player.poleLeft = true;
    processor.onFrame(at(101));
    expect(processor.snapshot().poleSideNotice).toBe('left');

    // Scrubbed back a minute: the message belongs to the future.
    processor.onFrame(at(40));
    expect(processor.snapshot().poleSideNotice).toBeNull();
  });

  it('puts the pole line on the left on a super speedway', () => {
    const processor = new RadarProcessor();
    const session = rollingSession as unknown as Session;
    processor.init({
      ...session,
      WeekendInfo: { ...session.WeekendInfo, TrackType: 'super speedway' },
    });
    processor.onFrame(rollingTelemetry as unknown as Telemetry);

    const { cars } = processor.snapshot();
    const base = rollingTelemetry as unknown as Record<
      string,
      { value: unknown[] }
    >;
    const lines = base.CarIdxPaceLine.value as number[];
    const mine = lines[base.PlayerCarIdx.value[0] as number];
    const towardsPole = cars.filter((car) => lines[car.carIdx] < mine);
    expect(towardsPole.length).toBeGreaterThan(0);
    expect(towardsPole.every((car) => car.lane < 0)).toBe(true);
  });

  it('puts the pole line on the left on Long Beach', () => {
    const processor = new RadarProcessor();
    const session = rollingSession as unknown as Session;
    processor.init({
      ...session,
      WeekendInfo: {
        ...session.WeekendInfo,
        TrackName: 'longbeach',
        TrackType: 'road course',
      },
    });
    processor.onFrame(rollingTelemetry as unknown as Telemetry);

    const { cars } = processor.snapshot();
    const base = rollingTelemetry as unknown as Record<
      string,
      { value: unknown[] }
    >;
    const lines = base.CarIdxPaceLine.value as number[];
    const mine = lines[base.PlayerCarIdx.value[0] as number];
    const towardsPole = cars.filter((car) => lines[car.carIdx] < mine);
    expect(towardsPole.length).toBeGreaterThan(0);
    expect(towardsPole.every((car) => car.lane < 0)).toBe(true);
  });

  it('clears everything on disconnect and session change', () => {
    const processor = createProcessor();
    processor.onFrame(frame({ time: 1, pcts: [0.5, 0.5 + m(5)] }));
    const version = processor.snapshot().version;

    processor.onLifecycle({ type: 'sessionNumChange' });

    expect(processor.snapshot()).toMatchObject({
      focusCarIdx: null,
      cars: [],
      version: version + 1,
    });
  });
});

describe('RADAR_MAX_RANGE_M', () => {
  it('covers the largest range the settings allow', () => {
    const range = radarManifest.properties?.range;
    expect(range && 'max' in range ? range.max : NaN).toBeLessThanOrEqual(
      RADAR_MAX_RANGE_M
    );
  });
});

describe('RadarProcessor with LMU world positions', () => {
  interface WorldCar {
    lateral: number;
    longitudinal: number;
    heading?: number;
  }

  const worldFrame = (
    options: FrameOptions,
    world: Record<number, WorldCar>
  ) => {
    const size = options.pcts.length;
    const at = (index: number) => world[index];
    return {
      ...frame(options),
      LmuCarIdxRelativeAvailable: {
        value: Array.from({ length: size }, (_, i) => at(i) !== undefined),
      },
      LmuCarIdxRelativeLateral: {
        value: Array.from({ length: size }, (_, i) => at(i)?.lateral ?? 0),
      },
      LmuCarIdxRelativeLongitudinal: {
        value: Array.from({ length: size }, (_, i) => at(i)?.longitudinal ?? 0),
      },
      LmuCarIdxRelativeHeading: {
        value: Array.from({ length: size }, (_, i) => at(i)?.heading ?? 0),
      },
    } as unknown as Telemetry;
  };

  it('puts a car alongside at its measured side when lap distance says level', () => {
    const processor = createProcessor();
    processor.onFrame(
      worldFrame(
        { time: 1, pcts: [0.5, 0.5], carLeftRight: CarLeftRight.Clear },
        { 1: { lateral: -3, longitudinal: 1.5, heading: 0.1 } }
      )
    );

    const [car] = processor.snapshot().cars;
    expect(car.laneSource).toBe('world');
    expect(car.lateralM).toBeCloseTo(-3);
    expect(car.dist).toBeCloseTo(1.5);
    expect(car.headingRad).toBeCloseTo(0.1);
    expect(car.lane).toBeLessThan(-1);
  });

  it('shows no car, hazard or formation in a private qualifying', () => {
    const run = (alone: boolean) => {
      const processor = createProcessor();
      for (let step = 0; step <= 80; step += 1) {
        const time = 1 + step * 0.1;
        processor.onFrame({
          ...worldFrame(
            { time, pcts: [0.2 + m(step * 5), 0.2, 0.2 + m(600)] },
            { 1: { lateral: -3, longitudinal: 1.5 } }
          ),
          LmuPrivateQualifying: { value: [alone] },
        });
      }
      return processor.snapshot();
    };

    const open = run(false);
    expect(open.cars.map((car) => car.carIdx)).toContain(1);
    expect(open.hazards.map((hazard) => hazard.carIdx)).toContain(2);

    const alone = run(true);
    expect(alone.cars).toEqual([]);
    expect(alone.hazards).toEqual([]);
    expect(alone.formation).toBeNull();
    expect(alone.focusCarIdx).toBe(0);
    expect(alone.playerSpeed).toBeGreaterThan(0);
  });

  it('keeps a passing car in its own lane instead of pushing it in line', () => {
    const processor = createProcessor();
    processor.onFrame(
      worldFrame(
        { time: 1, pcts: [0.5, 0.5 - m(3)] },
        { 1: { lateral: 3, longitudinal: -3 } }
      )
    );

    const [car] = processor.snapshot().cars;
    expect(car.dist).toBeCloseTo(-3);
    expect(car.lateralM).toBeCloseTo(3);
    expect(car.laneSource).toBe('world');
  });

  it('trusts the measured side over the spotter synthesised from it', () => {
    const processor = createProcessor();
    processor.onFrame(
      worldFrame(
        { time: 1, pcts: [0.5, 0.5], carLeftRight: CarLeftRight.CarLeft },
        { 1: { lateral: 3, longitudinal: 0 } }
      )
    );

    expect(processor.snapshot().cars[0].lateralM).toBeCloseTo(3);
  });

  it('assigns no guessed side to a car with no measured position', () => {
    const processor = createProcessor();
    processor.onFrame(
      worldFrame(
        {
          time: 1,
          pcts: [0.5, 0.5 + m(2), 0.5 + m(60)],
          carLeftRight: CarLeftRight.CarLeft,
        },
        { 1: { lateral: 3, longitudinal: 2 } }
      )
    );

    const far = processor.snapshot().cars.find((car) => car.carIdx === 2);
    expect(far?.laneSource).toBe('none');
    expect(far?.lane).toBe(0);
  });

  it('falls back to lap distance for a car the sim sent no position for', () => {
    const processor = createProcessor();
    processor.onFrame(
      worldFrame(
        { time: 1, pcts: [0.5, 0.5 + m(30), 0.5 + m(20)] },
        { 2: { lateral: 0, longitudinal: 20 } }
      )
    );

    const car = processor.snapshot().cars.find((c) => c.carIdx === 1);
    expect(car?.laneSource).toBe('none');
    expect(car?.dist).toBeCloseTo(30);
    expect(car?.lateralM).toBeUndefined();
  });

  it('places a car across a hairpin where it physically is', () => {
    const processor = createProcessor();
    processor.onFrame(
      worldFrame(
        { time: 1, pcts: [0.5, 0.5 + m(80)] },
        { 1: { lateral: 4, longitudinal: 19 } }
      )
    );

    const [car] = processor.snapshot().cars;
    expect(car.laneSource).toBe('world');
    expect(car.dist).toBeCloseTo(19);
    expect(car.lateralM).toBeCloseTo(4);
  });

  it('leaves a car without a measured position where its lap puts it, as no spotter says it is apart', () => {
    const processor = createProcessor();
    processor.onFrame(
      worldFrame(
        { time: 1, pcts: [0.5, 0.5 + m(2), 0.5 + m(60)] },
        { 2: { lateral: 0, longitudinal: 60 } }
      )
    );

    const car = processor.snapshot().cars.find((c) => c.carIdx === 1);
    expect(car?.laneSource).toBe('none');
    expect(car?.dist).toBeCloseTo(2);
  });

  const driveWorld = (
    processor: RadarProcessor,
    rivalSpeed: number,
    rival: WorldCar
  ) => {
    for (let tick = 0; tick <= 60; tick += 1) {
      const time = tick / 60;
      processor.onFrame(
        worldFrame(
          {
            time,
            pcts: [0.5 + m(40 * time), 0.5 - m(90) + m(rivalSpeed * time)],
          },
          { 1: rival }
        )
      );
    }
    return processor.snapshot().cars[0];
  };

  it('keeps a car on the other leg of a hairpin but has it move away from us', () => {
    const car = driveWorld(createProcessor(), 50, {
      lateral: 15,
      longitudinal: -5,
      heading: Math.PI,
    });

    expect(car.dist).toBeCloseTo(-5);
    expect(car.lateralM).toBeCloseTo(15);
    expect(car.relativeSpeed).toBeCloseTo(-90, 0);
  });

  it('closes a world-placed car behind us at the speed it gains', () => {
    const car = driveWorld(createProcessor(), 50, {
      lateral: 0.5,
      longitudinal: -12,
      heading: 0,
    });

    expect(car.relativeSpeed).toBeCloseTo(10, 0);
  });

  it('has a car driving the wrong way towards us move away when it faces away', () => {
    const car = driveWorld(createProcessor(), -50, {
      lateral: 3,
      longitudinal: -20,
      heading: Math.PI,
    });

    expect(car.relativeSpeed).toBeCloseTo(-90, 0);
  });

  it('drops a car the world offset puts beyond the radar range', () => {
    const processor = createProcessor();
    processor.onFrame(
      worldFrame(
        { time: 1, pcts: [0.5, 0.5 + m(95), 0.5 + m(60)] },
        {
          1: { lateral: 0, longitudinal: RADAR_MAX_RANGE_M + 5 },
          2: { lateral: 0, longitudinal: 60 },
        }
      )
    );

    const carIdxs = processor.snapshot().cars.map((c) => c.carIdx);
    expect(carIdxs).toEqual([2]);
  });

  it('drops a car the world puts far to the side, even level with us', () => {
    const processor = createProcessor();
    processor.onFrame(
      worldFrame(
        { time: 1, pcts: [0.5, 0.5 + m(2), 0.5 + m(30)] },
        {
          1: { lateral: 200, longitudinal: 0 },
          2: { lateral: -12, longitudinal: 19 },
        }
      )
    );

    expect(processor.snapshot().cars.map((c) => c.carIdx)).toEqual([2]);
  });

  it('keeps a car the lap puts far away when the world puts it close', () => {
    const processor = createProcessor();
    processor.onFrame(
      worldFrame(
        { time: 1, pcts: [0.5, 0.5 + m(RADAR_MAX_RANGE_M + 40), 0.5 + m(200)] },
        { 1: { lateral: -12, longitudinal: 19 } }
      )
    );

    const cars = processor.snapshot().cars;
    expect(cars.map((c) => c.carIdx)).toEqual([1]);
    expect(cars[0].dist).toBeCloseTo(19);
  });

  it('keeps the same map frame and road edges while they do not change', () => {
    const processor = createProcessor();
    const mapFrame = [1, 2, 0, 1, 1, 0];
    const withMap = (time: number, longitudinal: number) =>
      ({
        ...worldFrame(
          { time, pcts: [0.5, 0.5 + m(longitudinal)] },
          { 1: { lateral: 0, longitudinal } }
        ),
        LmuRadarMapFrame: { value: mapFrame },
        LmuRadarRoadEdges: { value: [0, 2, 2, -5, 5, -5, 5] },
      }) as unknown as Telemetry;
    processor.onFrame(withMap(1, 60));
    const first = processor.snapshot();
    processor.onFrame(withMap(1.04, 59));
    const second = processor.snapshot();

    expect(second.version).toBeGreaterThan(first.version);
    expect(second.mapFrame).toEqual(mapFrame);
    expect(second.mapFrame).toBe(first.mapFrame);
    expect(second.roadEdges).toBe(first.roadEdges);
    expect(second.mapFrame).not.toBe(mapFrame);
  });

  it('passes the fitted map frame through while placing cars by world position', () => {
    const processor = createProcessor();
    processor.onFrame({
      ...worldFrame(
        { time: 1, pcts: [0.5, 0.5 + m(10)] },
        { 1: { lateral: 0, longitudinal: 10 } }
      ),
      LmuRadarMapFrame: { value: [10, 20, 1, 0, 0, -1] },
    } as unknown as Telemetry);

    expect(processor.snapshot().mapFrame).toEqual([10, 20, 1, 0, 0, -1]);
  });

  it('passes no map frame when it is malformed or not ours', () => {
    const malformed = createProcessor();
    malformed.onFrame({
      ...worldFrame(
        { time: 1, pcts: [0.5, 0.5 + m(10)] },
        { 1: { lateral: 0, longitudinal: 10 } }
      ),
      LmuRadarMapFrame: { value: [10, 20, Number.NaN, 0, 0, -1] },
    } as unknown as Telemetry);
    expect(malformed.snapshot().mapFrame).toBeNull();

    const spectating = createProcessor();
    spectating.onFrame({
      ...worldFrame(
        { time: 1, pcts: [0.5, 0.5 + m(10)], camCarIdx: 1 },
        { 1: { lateral: 0, longitudinal: 10 } }
      ),
      LmuRadarMapFrame: { value: [10, 20, 1, 0, 0, -1] },
    } as unknown as Telemetry);
    expect(spectating.snapshot().mapFrame).toBeNull();
  });

  const EDGES = [0.49, 0.001, 3, 4, Number.NaN, 4.2, -5, Number.NaN, -5.1];

  it('passes the road edges through with the map frame', () => {
    const processor = createProcessor();
    processor.onFrame({
      ...worldFrame(
        { time: 1, pcts: [0.5, 0.5 + m(10)] },
        { 1: { lateral: 0, longitudinal: 10 } }
      ),
      LmuRadarMapFrame: { value: [10, 20, 1, 0, 0, -1] },
      LmuRadarRoadEdges: { value: EDGES },
    } as unknown as Telemetry);

    expect(processor.snapshot().roadEdges).toEqual(EDGES);
  });

  it('passes no road edges without a map frame, when malformed or not ours', () => {
    const withoutFrame = createProcessor();
    withoutFrame.onFrame({
      ...worldFrame(
        { time: 1, pcts: [0.5, 0.5 + m(10)] },
        { 1: { lateral: 0, longitudinal: 10 } }
      ),
      LmuRadarRoadEdges: { value: EDGES },
    } as unknown as Telemetry);
    expect(withoutFrame.snapshot().roadEdges).toBeNull();

    const malformed = createProcessor();
    malformed.onFrame({
      ...worldFrame(
        { time: 1, pcts: [0.5, 0.5 + m(10)] },
        { 1: { lateral: 0, longitudinal: 10 } }
      ),
      LmuRadarMapFrame: { value: [10, 20, 1, 0, 0, -1] },
      LmuRadarRoadEdges: { value: EDGES.slice(0, 7) },
    } as unknown as Telemetry);
    expect(malformed.snapshot().roadEdges).toBeNull();

    const spectating = createProcessor();
    spectating.onFrame({
      ...worldFrame(
        { time: 1, pcts: [0.5, 0.5 + m(10)], camCarIdx: 1 },
        { 1: { lateral: 0, longitudinal: 10 } }
      ),
      LmuRadarMapFrame: { value: [10, 20, 1, 0, 0, -1] },
      LmuRadarRoadEdges: { value: EDGES },
    } as unknown as Telemetry);
    expect(spectating.snapshot().roadEdges).toBeNull();
  });

  it('marks an LMU car off track when the sim puts it past the edge', () => {
    const processor = createProcessor();
    processor.onFrame({
      ...frame({ time: 1, pcts: [0.5, 0.5 + m(10), 0.5 - m(10)] }),
      LmuCarIdxOffTrack: { value: [0, 1, 0] },
    } as unknown as Telemetry);

    const byIdx = (carIdx: number) =>
      processor.snapshot().cars.find((car) => car.carIdx === carIdx);
    expect(byIdx(1)?.offTrack).toBe(true);
    expect(byIdx(2)?.offTrack).toBe(false);
  });

  it('keeps the off-track state from the track surface without the LMU flag', () => {
    const processor = createProcessor();
    processor.onFrame(
      frame({
        time: 1,
        pcts: [0.5, 0.5 + m(10), 0.5 - m(10)],
        surfaces: [
          TrackLocation.OnTrack,
          TrackLocation.OffTrack,
          TrackLocation.OnTrack,
        ],
      })
    );

    const byIdx = (carIdx: number) =>
      processor.snapshot().cars.find((car) => car.carIdx === carIdx);
    expect(byIdx(1)?.offTrack).toBe(true);
    expect(byIdx(2)?.offTrack).toBe(false);
    expect(processor.snapshot().roadEdges).toBeNull();
  });

  it('uses the world only for the car the world is measured from', () => {
    const processor = createProcessor();
    processor.onFrame(
      worldFrame(
        { time: 1, pcts: [0.5, 0.5 + m(10), 0.5], camCarIdx: 1 },
        { 2: { lateral: -3, longitudinal: 0 } }
      )
    );

    expect(
      processor.snapshot().cars.some((car) => car.laneSource === 'world')
    ).toBe(false);
  });

  it('keeps the side of a car for a moment after its position stops arriving', () => {
    const processor = createProcessor();
    processor.onFrame(
      worldFrame(
        { time: 1, pcts: [0.5, 0.5 + m(2)] },
        { 1: { lateral: 3, longitudinal: 2 } }
      )
    );
    processor.onFrame(frame({ time: 1.04, pcts: [0.5, 0.5 + m(2)] }));

    const [car] = processor.snapshot().cars;
    expect(car.laneSource).toBe('memory');
    expect(car.lane).toBeGreaterThan(0);
  });

  it('leaves frames without world channels exactly as before', () => {
    const processor = createProcessor();
    processor.onFrame(
      frame({
        time: 1,
        pcts: [0.5, 0.5 + m(2)],
        carLeftRight: CarLeftRight.CarRight,
      })
    );

    const [car] = processor.snapshot().cars;
    expect(car.laneSource).toBe('spotter');
    expect(car.lateralM).toBeUndefined();
  });
});
