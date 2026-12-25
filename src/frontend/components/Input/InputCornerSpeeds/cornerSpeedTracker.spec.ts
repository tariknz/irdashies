import { describe, expect, it } from 'vitest';
import {
  CornerSpeedTracker,
  NO_CORNER_SPEEDS,
  type CornerSpeedSample,
} from './cornerSpeedTracker';

const LENGTH_M = 4000;

/** Speed in m/s at points around the lap, joined by straight lines. */
type Lap = [distanceM: number, speed: number][];

const speedAt = (lap: Lap, distanceM: number) => {
  const next = lap.findIndex(([d]) => d >= distanceM);
  if (next <= 0) return lap[Math.max(next, 0)][1];
  const [d0, v0] = lap[next - 1];
  const [d1, v1] = lap[next];
  return v0 + ((v1 - v0) * (distanceM - d0)) / (d1 - d0);
};

/** Two corners: 70 -> 30 m/s near 1000 m and 60 -> 40 m/s near 3000 m. */
const lap = (change: Partial<Record<'top' | 'apex', number>> = {}): Lap => [
  [0, 50],
  [900, change.top ?? 70],
  [1000, change.apex ?? 30],
  [2800, 60],
  [3000, 40],
  [4000, 50],
];

const setup = () => {
  const tracker = new CornerSpeedTracker(LENGTH_M);
  let time = 0;
  const push = (changes: Partial<CornerSpeedSample>) =>
    tracker.push({
      sessionTime: (time += 1 / 60),
      lapDistPct: 0,
      speed: 50,
      onPitRoad: false,
      isOnTrack: true,
      sessionNum: 0,
      ...changes,
    });
  const drive = (shape: Lap, fromM = 0, toM = LENGTH_M) => {
    for (let d = fromM; d < toM; d += 2)
      push({ lapDistPct: d / LENGTH_M, speed: speedAt(shape, d) });
    return tracker.speeds;
  };
  return { tracker, push, drive };
};

describe('CornerSpeedTracker', () => {
  it('reports the top speed once braking, and the lowest once accelerating', () => {
    const { drive } = setup();
    expect(drive(lap(), 0, 900)).toBe(NO_CORNER_SPEEDS);
    const braking = drive(lap(), 900, 960);
    expect(braking.max.current).toBeCloseTo(70);
    expect(braking.min.current).toBeNull();
    expect(drive(lap(), 960, 1200).min.current).toBeCloseTo(30);
  });

  it('compares with the same corner on the previous lap', () => {
    const { drive } = setup();
    drive(lap());
    const speeds = drive(lap({ top: 72, apex: 28 }), 0, 1500);
    expect(speeds.max.current).toBeCloseTo(72);
    expect(speeds.max.previous).toBeCloseTo(70);
    expect(speeds.min.current).toBeCloseTo(28);
    expect(speeds.min.previous).toBeCloseTo(30);
  });

  it('compares with the last lap, not an older one', () => {
    const { drive } = setup();
    drive(lap());
    drive(lap({ apex: 33 }));
    expect(drive(lap(), 0, 1500).min.previous).toBeCloseTo(33);
  });

  it('keeps corners paired after an extra lift, which has no match', () => {
    const { drive } = setup();
    drive(lap());
    const lifted: Lap = [
      ...lap().slice(0, 3),
      [1900, 45],
      [1950, 41],
      [2800, 60],
      [3000, 40],
      [4000, 50],
    ];
    expect(drive(lifted, 0, 2200).min).toEqual({
      current: expect.closeTo(41),
      previous: null,
    });
    const after = drive(lifted, 2200, 3500);
    expect(after.max.previous).toBeCloseTo(60);
    expect(after.min.previous).toBeCloseTo(40);
  });

  it('matches a long flat-out straight wherever the peak falls on it', () => {
    const { drive } = setup();
    const flatOut = (peakM: number): Lap => [
      [0, 80],
      [peakM, 80.2],
      [2000, 80],
      [2200, 40],
      [4000, 80],
    ];
    // Opens on a rise so the first peak is a real one.
    drive([[0, 60], ...flatOut(400).slice(1)]);
    expect(drive(flatOut(1800), 0, 2300).max.previous).toBeCloseTo(80.2);
  });

  it('pairs a corner that moves across the start line between laps', () => {
    const { drive } = setup();
    const endsLap: Lap = [
      [0, 60],
      [1500, 70],
      [2000, 40],
      [3900, 70],
      [3990, 60],
      [4000, 59],
    ];
    drive(endsLap);
    const startsLap: Lap = [
      [0, 59],
      [100, 45],
      [2000, 75],
      [2100, 40],
      [3980, 71],
      [4000, 70.5],
    ];
    drive(startsLap);
    expect(drive(startsLap, 0, 60).max.previous).toBeCloseTo(70);
  });

  it('ignores speed changes under 5 km/h', () => {
    const { drive } = setup();
    const wobble: Lap = [
      [0, 50],
      [1000, 60],
      [1100, 59],
      [2000, 70],
      [4000, 70],
    ];
    expect(drive(wobble)).toBe(NO_CORNER_SPEEDS);
  });

  it('keeps the same object between changes', () => {
    const { drive } = setup();
    const before = drive(lap(), 0, 1200);
    expect(drive(lap(), 1200, 2700)).toBe(before);
  });

  it.each<[string, Partial<CornerSpeedSample>]>([
    ['pit road', { onPitRoad: true }],
    ['leaving the car', { isOnTrack: false }],
    ['a new session', { sessionNum: 1, lapDistPct: 0.3 }],
    ['the clock going back', { sessionTime: 0, lapDistPct: 0.3 }],
    ['a tow', { lapDistPct: 0.6 }],
    ['unknown position', { lapDistPct: -1 }],
  ])('clears on %s', (_name, change) => {
    const { drive, push } = setup();
    drive(lap());
    drive(lap(), 0, 1200);
    expect(push(change)).toBe(NO_CORNER_SPEEDS);
  });

  it('keeps going when the session number is briefly unknown', () => {
    const { drive, push } = setup();
    const before = drive(lap(), 0, 1200);
    expect(push({ sessionNum: null, lapDistPct: 0.3 })).toBe(before);
  });

  it('shows nothing without a track length', () => {
    const tracker = new CornerSpeedTracker(Number.NaN);
    for (const speed of [50, 70, 30, 60])
      tracker.push({
        sessionTime: 1,
        lapDistPct: 0.5,
        speed,
        onPitRoad: false,
        isOnTrack: true,
        sessionNum: 0,
      });
    expect(tracker.speeds).toBe(NO_CORNER_SPEEDS);
  });
});
