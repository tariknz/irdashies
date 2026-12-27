import { beforeEach, describe, expect, it } from 'vitest';
import type { Session, Telemetry } from '@irdashies/types';
import { PitLaneProcessor } from './PitLaneProcessor';

const session = (track = 47) =>
  ({
    WeekendInfo: { TrackID: track, TrackLength: '4 km', SubSessionID: 42 },
    DriverInfo: {
      Drivers: [
        { CarIdx: 0 },
        { CarIdx: 1 },
        { CarIdx: 2 },
        { CarIdx: 3, CarIsPaceCar: 1 },
        { CarIdx: 4, IsSpectator: 1 },
        { CarIdx: 65 },
      ],
    },
  }) as unknown as Session;

let detector: PitLaneProcessor;
let time: number;
let sessionNum: number;
const positions: number[] = [];
const flags: boolean[] = [];
const surfaces: number[] = [];

// Mutate the same arrays between calls as the SDK does.
function sample(car: number, pct: number, pit: boolean, surface = 2) {
  positions[car] = pct;
  flags[car] = pit;
  surfaces[car] = surface;
  time += 0.02;
  return detector.onFrame({
    SessionTime: { value: [time] },
    SessionNum: { value: [sessionNum] },
    CarIdxLapDistPct: { value: positions },
    CarIdxOnPitRoad: { value: flags },
    CarIdxTrackSurface: { value: surfaces },
  } as unknown as Telemetry);
}

function cross(car: number, pct: number, entry = true) {
  sample(car, pct, !entry);
  return sample(car, pct + 0.0002, entry);
}

beforeEach(() => {
  time = 1;
  sessionNum = 0;
  positions.length = flags.length = surfaces.length = 0;
  detector = new PitLaneProcessor();
  detector.init(session());
});

describe('pit marker confirmation', () => {
  it('waits for two agreeing visits, ignores outliers and only publishes once per marker', () => {
    expect(cross(0, 0.38)).toBeUndefined();
    expect(cross(1, 0.957)).toBeUndefined();
    detector.init(session());
    expect(cross(65, 0.958)?.pitEntryPct).toBeCloseTo(0.9576, 8);
    expect(cross(2, 0.957)).toBeUndefined();
    expect(cross(1, 0.088, false)).toBeUndefined();
    expect(cross(2, 0.088, false)).toEqual({
      pitExitPct: expect.closeTo(0.0881, 8),
    });
  });

  it('confirms the separate road edges only on visits through the cones', () => {
    for (const i of [0, 1]) {
      sample(i, 0.97, false, 3);
      sample(i, 0.9702, false, 2);
      sample(i, 0.9704, false, 3); // apron only
      sample(i, 0.98, false, 3);
      sample(i, 0.9802, false, 2);
      sample(i, 0.9804, false, 2);
      const entry = sample(i, 0.9806, true, 2);
      if (!i) expect(entry).toBeUndefined();
      else
        expect(entry).toEqual({
          pitRoadEntryPct: expect.closeTo(0.9801, 7),
          pitEntryPct: expect.closeTo(0.9805, 7),
        });
      sample(i, 0.02, true, 2);
      sample(i, 0.0202, false, 2);
      const exit = sample(i, 0.0204, false, 3);
      if (!i) expect(exit).toBeUndefined();
      else expect(exit).toEqual({ pitRoadExitPct: expect.closeTo(0.0203, 7) });
    }
  });

  it('does not carry a road approach through a seek or a reverse', () => {
    for (const i of [0, 1]) {
      sample(i, 0.98, false, 3);
      sample(i, 0.9802, false, 2);
      sample(i, 0.9801, false, 2);
      sample(i, 0.9804, false, 2);
      expect(sample(i, 0.9806, true, 2)?.pitRoadEntryPct).toBeUndefined();
    }
    detector.reset();
    for (const i of [0, 1]) {
      sample(i, 0.98, false, 3);
      sample(i, 0.9802, false, 2);
      time -= 0.1;
      sample(i, 0.9804, false, 2);
      expect(sample(i, 0.9806, true, 2)?.pitRoadEntryPct).toBeUndefined();
    }
  });

  it('allows independent visits by a solo driver but rejects repeated flag chatter', () => {
    expect(cross(0, 0.9)).toBeUndefined();
    expect(cross(0, 0.9)).toBeUndefined();
    for (let i = 0; i < 1600; i++) sample(0, 0.8, false, 3);
    expect(cross(0, 0.9)?.pitEntryPct).toBeCloseTo(0.9001);
  });

  it('averages across start/finish and accepts a simultaneous surface change', () => {
    sample(0, 0.9999, false, 3);
    sample(0, 0.0001, true);
    sample(1, 0.0001, false, 3);
    expect(sample(1, 0.0003, true)?.pitEntryPct).toBeCloseTo(0.0001, 8);
  });

  it.each([
    ['spawn', -1, 2],
    ['stall', 1, 2],
    ['tow', 3, 1],
    ['off-track', 0, 2],
  ])('rejects a %s', (_, from, to) => {
    sample(0, 0.9, false, Number(from));
    sample(0, 0.9002, true, Number(to));
    expect(cross(1, 0.9)).toBeUndefined();
  });

  it.each([
    [-1, 0.9],
    [0.3, 0.9],
    [0.9, 0.8999],
    [0.9, 0.9],
    [0.9, NaN],
    [0.9, 1.2],
  ])('rejects invalid motion %s to %s', (from, to) => {
    for (const car of [0, 1]) {
      sample(car, from, false);
      expect(sample(car, to, true)).toBeUndefined();
    }
  });

  it('excludes pace cars, spectators and unoccupied slots', () => {
    for (const car of [3, 4, 5, 1]) expect(cross(car, 0.9)).toBeUndefined();
  });

  it.each(['reset', 'track', 'session', 'rewind', 'forward seek'])(
    'clears partial evidence on %s',
    (reason) => {
      cross(0, 0.9);
      if (reason === 'reset') detector.reset();
      if (reason === 'track') detector.init(session(18));
      if (reason === 'session') sessionNum++;
      if (reason === 'rewind') time = 0;
      if (reason === 'forward seek') time += 20;
      expect(cross(1, 0.9)).toBeUndefined();
      expect(cross(2, 0.9)?.pitEntryPct).toBeCloseTo(0.9001);
    }
  );
});
