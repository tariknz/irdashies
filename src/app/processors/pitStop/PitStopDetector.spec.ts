import { describe, expect, it } from 'vitest';
import { TrackLocation } from '@irdashies/types';
import { PitStopDetector, type DetectorFrame } from './PitStopDetector';

/**
 * A car on a 100 s lap that starts at 0.5, enters the lane at 0.9, stops at
 * 0.95 for `stall` seconds and leaves the lane at 0.05, at half track speed
 * in the lane. Over the window 0.88 to 0.07 it loses 15 s plus the stop.
 */
const TRACK_SPEED = 0.01;
const LANE_SPEED = 0.005;

interface CarState {
  pct: number;
  onPitRoad: boolean;
  surface: number;
}

const pittingCar = (t: number, stall: number): CarState => {
  const entry = 40;
  const stopAt = entry + 10;
  const leave = stopAt + stall;
  const exit = leave + 20;
  if (t < entry)
    return {
      pct: 0.5 + t * TRACK_SPEED,
      onPitRoad: false,
      surface: TrackLocation.OnTrack,
    };
  if (t < stopAt)
    return {
      pct: 0.9 + (t - entry) * LANE_SPEED,
      onPitRoad: true,
      surface: TrackLocation.ApproachingPits,
    };
  if (t < leave)
    return { pct: 0.95, onPitRoad: true, surface: TrackLocation.InPitStall };
  if (t < exit)
    return {
      pct: (0.95 + (t - leave) * LANE_SPEED) % 1,
      onPitRoad: true,
      surface: TrackLocation.ApproachingPits,
    };
  return {
    pct: (0.05 + (t - exit) * TRACK_SPEED) % 1,
    onPitRoad: false,
    surface: TrackLocation.OnTrack,
  };
};

const fuelAt = (t: number) => (t < 52 ? 10 : t < 68 ? 10 + 2 * (t - 52) : 42);

const run = (options: {
  stall?: number;
  savedRoad?: boolean;
  skipAt?: number;
  cautionAt?: number;
  cautionUntil?: number;
  towedAt?: number;
  reversedAt?: number;
  reversedFor?: number;
  fuel?: (t: number) => number;
  until?: number;
  car?: (t: number) => CarState;
  /** Called after each frame, for looking at a stop in progress. */
  onFrame?: (t: number, detector: PitStopDetector) => void;
}) => {
  const stall = options.stall ?? 20;
  const car = options.car ?? ((t: number) => pittingCar(t, stall));
  const detector = new PitStopDetector(2);
  const completed = [];
  let entered = false;
  const frames = Math.round((options.until ?? 110) * 10);
  for (let i = 0; i <= frames; i++) {
    const t = i / 10;
    if (
      options.skipAt !== undefined &&
      t >= options.skipAt &&
      t < options.skipAt + 0.4
    )
      continue;
    const state = car(t);
    const frame: DetectorFrame = {
      time: t,
      pct: [state.pct, -1],
      onPitRoad: [state.onPitRoad, false],
      surface: [state.surface, TrackLocation.NotInWorld],
      caution:
        options.cautionAt !== undefined &&
        t >= options.cautionAt &&
        (options.cautionUntil === undefined || t < options.cautionUntil),
      playerCarIdx: 0,
      pitstopActive: state.surface === TrackLocation.InPitStall,
      fuelLevel: (options.fuel ?? fuelAt)(t),
      pitSvFlags: 0b1111 | 0x10,
      repairLeft: 0,
      playerTowing:
        options.towedAt !== undefined &&
        t >= options.towedAt &&
        t < options.towedAt + 1,
      playerReversing:
        options.reversedAt !== undefined &&
        t >= options.reversedAt &&
        t < options.reversedAt + (options.reversedFor ?? 1),
      roadEntryPct: options.savedRoad ? 0.89 : undefined,
      roadExitPct: options.savedRoad ? 0.06 : undefined,
      trackLengthMetres: 5000,
      beforePct: 0.02,
      afterPct: 0.02,
    };
    const events = detector.update(frame);
    completed.push(...events.completed.map((stop) => ({ ...stop })));
    entered ||= events.playerEntered;
    options.onFrame?.(t, detector);
  }
  return { completed, entered };
};

describe('PitStopDetector', () => {
  it('times the outer transitions separately from the speed-limited section', () => {
    const { completed } = run({
      car: (t) => {
        const state = pittingCar(t, 20);
        if ((t >= 39 && t < 40) || (t >= 90 && t < 91))
          state.surface = TrackLocation.ApproachingPits;
        return state;
      },
    });
    expect(completed[0].approach).toEqual({
      roadPct: expect.closeTo(0.8895, 6),
      elapsed: expect.closeTo(0.95, 6),
    });
    expect(completed[0].merge).toEqual({
      roadPct: expect.closeTo(0.0595, 6),
      elapsed: expect.closeTo(0.95, 6),
    });
    const direct = run({}).completed[0];
    expect(direct.approach).toBeUndefined();
    expect(direct.merge).toBeUndefined();
  });

  it('uses saved road edges when surface changes are missing, but never bridges a sampling gap', () => {
    const complete = run({ savedRoad: true }).completed[0];
    expect(complete.approach?.elapsed).toBeCloseTo(0.9, 5);
    expect(complete.merge?.elapsed).toBeCloseTo(1, 5);
    const gap = run({ savedRoad: true, skipAt: 89.7 }).completed[0];
    expect(gap.approach).toBeUndefined();
    expect(gap.merge).toBeUndefined();
    expect(gap.exitWindow).toBeUndefined();
  });

  it('keeps only a complete green player lap and clears it on reset', () => {
    run({
      until: 251,
      car: (t) => ({
        pct: (0.5 + t / 100) % 1,
        onPitRoad: false,
        surface: TrackLocation.OnTrack,
      }),
      cautionAt: 160,
      cautionUntil: 161,
      onFrame(t, detector) {
        if (t === 149) expect(detector.playerReference(0)).toBeNull();
        if (t !== 251) return;
        expect(detector.playerReference(0)?.finishTime).toBeCloseTo(100);
        expect(detector.playerReference(0)?.times[200]).toBeCloseTo(50);
        expect(detector.playerReference(1)).toBeNull();
        expect(detector.greenLapSeconds(0)).toBeNull();
        detector.reset();
        expect(detector.playerReference(0)).toBeNull();
      },
    });
  });

  it.each([
    { cautionAt: 80, cautionUntil: 81 },
    { towedAt: 80 },
    { reversedAt: 80 },
  ])('rejects an interrupted first lap %o', (interruption) => {
    run({
      ...interruption,
      until: 151,
      car: (t) => ({
        pct: (0.5 + t / 100) % 1,
        onPitRoad: false,
        surface: TrackLocation.OnTrack,
      }),
      onFrame(t, detector) {
        if (t === 151) expect(detector.playerReference(0)).toBeNull();
      },
    });
  });

  it('only times uninterrupted green running for the traffic pace estimate', () => {
    run({
      cautionAt: 10,
      cautionUntil: 11,
      onFrame(t, detector) {
        if (t === 30) {
          expect(detector.greenSecondsSince(0, 0.55)).toBeNull();
          expect(detector.greenSecondsSince(0, 0.65)).toBeCloseTo(15);
        }
        if (t === 100) {
          expect(detector.greenSecondsSince(0, 0.95)).toBeNull();
          expect(detector.greenSecondsSince(0, 0.1)).toBeCloseTo(5);
          expect(detector.greenSecondsSince(1, 0.1)).toBeNull();
        }
      },
    });
  });

  it('measures the window, stall time and lane positions of a stop', () => {
    const { completed, entered } = run({});
    expect(entered).toBe(true);
    expect(completed).toHaveLength(1);
    const stop = completed[0];
    expect(stop.tainted).toBe(false);
    expect(stop.taintReasons).toEqual([]);
    expect(stop.firstTaintSeconds).toBeNull();
    expect(stop.entryPct).toBeCloseTo(0.9, 2);
    expect(stop.exitPct).toBeCloseTo(0.05, 2);
    expect(stop.windowStartPct).toBeCloseTo(0.88, 2);
    expect(stop.windowEndPct).toBeCloseTo(0.07, 2);
    // 2 s to entry + 10 + 20 stall + 20 + 2 s to the window end.
    expect(stop.windowSeconds).toBeCloseTo(54, 0);
    expect(stop.stationarySeconds).toBeCloseTo(20, 0);
  });

  it('records the player service: time, fuel rate and tyres', () => {
    const service = run({}).completed[0].service;
    expect(service).not.toBeNull();
    expect(service?.serviceSeconds).toBeCloseTo(20, 0);
    expect(service?.fuelAddedLitres).toBeCloseTo(32, 0);
    expect(service?.fuelSeconds).toBeCloseTo(16, 0);
    expect(service?.tyresChanged).toBe(0b1111);
    expect(service?.fastRepair).toBe(false);
  });

  it('measures a drive-through with no stall time', () => {
    const stop = run({ stall: 0 }).completed[0];
    expect(stop.stationarySeconds).toBe(0);
    expect(stop.windowSeconds).toBeCloseTo(34, 0);
  });

  it('taints a stop made under caution, and says when', () => {
    const stop = run({ cautionAt: 60 }).completed[0];
    expect(stop.tainted).toBe(true);
    expect(stop.taintReasons).toEqual(['caution']);
    expect(stop.firstTaintSeconds).toBeCloseTo(20, 1);
  });

  it('taints a very long stop', () => {
    const stop = run({ stall: 700, until: 800 }).completed[0];
    expect(stop.tainted).toBe(true);
    expect(stop.taintReasons).toEqual(['longStop']);
  });

  it('taints a stop while the player is towed', () => {
    const stop = run({ towedAt: 55 }).completed[0];
    expect(stop.taintReasons).toEqual(['towed']);
    expect(stop.firstTaintSeconds).toBeCloseTo(15, 1);
  });

  it('taints a stop where the player reverses in the pit lane', () => {
    const stop = run({ reversedAt: 49 }).completed[0];
    expect(stop.tainted).toBe(true);
    expect(stop.taintReasons).toEqual(['reversed']);
    expect(stop.firstTaintSeconds).toBeCloseTo(9, 1);
  });

  it('taints a stop that saw a caution on the approach, even if it ended before entry', () => {
    const stop = run({ cautionAt: 38.5, cautionUntil: 39.5 }).completed[0];
    expect(stop.caution).toBe(true);
    expect(stop.taintReasons).toEqual(['caution']);
  });

  it('does not count a caution that ended before the measuring window', () => {
    const stop = run({ cautionAt: 10, cautionUntil: 20 }).completed[0];
    expect(stop.taintReasons).toEqual([]);
  });

  it('applies the player taints on the pit entry frame itself', () => {
    const stop = run({ reversedAt: 40, reversedFor: 0.05 }).completed[0];
    expect(stop.taintReasons).toEqual(['reversed']);
  });

  it('taints a stop when the car jumps along the lap', () => {
    const jumping = (t: number): CarState =>
      t >= 60 && t < 60.2
        ? { pct: 0.6, onPitRoad: true, surface: TrackLocation.InPitStall }
        : pittingCar(t, 20);
    expect(run({ car: jumping }).completed[0].taintReasons).toEqual(['jumped']);
  });

  it('ignores a small backward wobble in the stall', () => {
    const wobbling = (t: number): CarState =>
      t >= 60 && t < 60.2
        ? { pct: 0.949, onPitRoad: true, surface: TrackLocation.InPitStall }
        : pittingCar(t, 20);
    expect(run({ car: wobbling }).completed[0].taintReasons).toEqual([]);
  });

  it('gives up on an exit that never reports a position again', () => {
    let stillTracked = true;
    const vanishing = (t: number): CarState =>
      t >= 91
        ? { pct: -1, onPitRoad: false, surface: TrackLocation.NotInWorld }
        : pittingCar(t, 20);
    run({
      car: vanishing,
      until: 200,
      onFrame: (t, detector) => {
        if (t === 190) stillTracked = detector.playerStop(0) !== null;
      },
    });
    expect(stillTracked).toBe(false);
  });

  it('counts fuel added on the frame service ends', () => {
    const service = run({
      fuel: (t) => (t < 52 ? 10 : 10 + 2 * (Math.min(t, 70) - 52)),
    }).completed[0].service;
    expect(service?.fuelSeconds).toBeCloseTo(18, 5);
  });

  it('does not invent a fuel rate from fuel that appears only as service ends', () => {
    const service = run({ fuel: (t) => (t < 70 ? 10 : 42) }).completed[0]
      .service;
    expect(service?.fuelAddedLitres).toBeCloseTo(32, 0);
    expect(service?.fuelSeconds).toBeNull();
  });

  it('ignores reversing before the player reaches the pit lane', () => {
    const stop = run({ reversedAt: 10 }).completed[0];
    expect(stop.taintReasons).toEqual([]);
  });

  it('names a lost position in the stall, once per reason', () => {
    const blinks = (t: number): CarState =>
      t >= 60 && t < 61
        ? { pct: -1, onPitRoad: true, surface: TrackLocation.NotInWorld }
        : pittingCar(t, 20);
    const stop = run({ car: blinks }).completed[0];
    expect(stop.taintReasons).toEqual(['noPosition', 'notInWorld']);
    expect(stop.firstTaintSeconds).toBeCloseTo(20, 1);
  });

  it('names an approach it never saw', () => {
    // Joins just before the window start, so the start was never passed.
    const late = (t: number): CarState =>
      t < 1
        ? { pct: -1, onPitRoad: false, surface: TrackLocation.NotInWorld }
        : pittingCar(t + 38.5, 20);
    const stop = run({ car: late }).completed[0];
    expect(stop.taintReasons).toEqual(['approachNotSeen']);
    expect(stop.firstTaintSeconds).toBe(0);
  });

  it('forgets the approach it saw before the car jumped along the lap', () => {
    const jumpsBeforeEntry = (t: number): CarState => {
      if (t < 160)
        return {
          pct: (t * TRACK_SPEED) % 1,
          onPitRoad: false,
          surface: TrackLocation.OnTrack,
        };
      if (t < 161)
        return {
          pct: 0.89 + (t - 160) * TRACK_SPEED,
          onPitRoad: false,
          surface: TrackLocation.OnTrack,
        };
      return pittingCar(t - 121, 20);
    };
    const stop = run({ car: jumpsBeforeEntry, until: 240 }).completed[0];
    expect(stop.tainted).toBe(true);
    expect(stop.taintReasons).toEqual(['approachNotSeen']);
  });

  it('does not fill in an approach across a gap with no position', () => {
    const vanishesBeforeEntry = (t: number): CarState => {
      if (t < 35) return pittingCar(t, 20);
      if (t < 55)
        return { pct: -1, onPitRoad: false, surface: TrackLocation.NotInWorld };
      return pittingCar(t - 16, 20);
    };
    const stop = run({ car: vanishesBeforeEntry, until: 130 }).completed[0];
    expect(stop.taintReasons).toEqual(['approachNotSeen']);
  });

  it('gives up on an exit that reaches the window end after the deadline', () => {
    const crawlsOut =
      (secondsToWindowEnd: number) =>
      (t: number): CarState =>
        t < 90
          ? pittingCar(t, 20)
          : {
              pct: 0.05 + ((t - 90) * 0.02) / secondsToWindowEnd,
              onPitRoad: false,
              surface: TrackLocation.OnTrack,
            };
    expect(run({ car: crawlsOut(90.05), until: 200 }).completed).toHaveLength(
      0
    );
    expect(run({ car: crawlsOut(89.95), until: 200 }).completed).toHaveLength(
      1
    );
  });

  it('keeps the approach when the car crosses the line just before entry', () => {
    const acrossTheLine = (t: number): CarState => {
      const state = pittingCar(t, 20);
      return { ...state, pct: (state.pct + 0.11) % 1 };
    };
    const stop = run({ car: acrossTheLine }).completed[0];
    expect(stop.taintReasons).toEqual([]);
    expect(stop.windowStartPct).toBeCloseTo(0.99, 2);
    expect(stop.windowSeconds).toBeCloseTo(54, 0);
  });

  it('reports the player stop in progress until the window end', () => {
    const seen: Record<number, ReturnType<PitStopDetector['playerStop']>> = {};
    run({
      onFrame: (t, detector) => {
        if ([30, 45, 60, 75, 95].includes(t)) seen[t] = detector.playerStop(0);
      },
    });
    expect(seen[30]).toBeNull();
    expect(seen[45]).toMatchObject({
      entryTime: 40,
      windowStartTime: expect.closeTo(38, 0),
      stationarySeconds: 0,
      serviceDone: false,
    });
    expect(seen[60]?.stationarySeconds).toBeCloseTo(10, 0);
    expect(seen[60]?.serviceDone).toBe(false);
    expect(seen[75]?.stationarySeconds).toBeCloseTo(20, 0);
    expect(seen[75]?.serviceDone).toBe(true);
    expect(seen[95]).toBeNull();
  });

  it('makes room for more cars without losing the approaches already seen', () => {
    const detector = new PitStopDetector();
    const completed: { carIdx: number; tainted: boolean }[] = [];

    for (let i = 0; i <= 1400; i++) {
      const t = i / 10;
      const cars = t < 39.5 ? 64 : 71;
      const pct = new Array<number>(cars).fill(-1);
      const onPitRoad = new Array<boolean>(cars).fill(false);
      const surface = new Array<number>(cars).fill(TrackLocation.NotInWorld);
      const place = (carIdx: number, car: CarState) => {
        pct[carIdx] = car.pct;
        onPitRoad[carIdx] = car.onPitRoad;
        surface[carIdx] = car.surface;
      };
      place(0, pittingCar(t, 20));
      if (cars > 70) place(70, pittingCar(t - 30, 20));
      const events = detector.update({
        time: t,
        pct,
        onPitRoad,
        surface,
        caution: false,
        playerCarIdx: 3,
        pitstopActive: false,
        fuelLevel: 10,
        pitSvFlags: 0,
        repairLeft: 0,
        optionalRepairLeft: 0,
        playerTowing: false,
        playerReversing: false,
        beforePct: 0.02,
        afterPct: 0.02,
      });
      for (const { carIdx, tainted } of events.completed) {
        completed.push({ carIdx, tainted });
      }

      if (t === 90)
        expect(detector.opponentStop(70)).toMatchObject({
          entryTime: 70,
          stationary: expect.closeTo(10, 0),
        });
    }
    expect(completed).toEqual([
      { carIdx: 0, tainted: false },
      { carIdx: 70, tainted: false },
    ]);
    expect(detector.opponentStop(70)).toBeUndefined();
  });

  it('ignores a car that appears in its stall, as after a tow or reset', () => {
    const towed = (t: number): CarState =>
      t < 5
        ? { pct: -1, onPitRoad: false, surface: TrackLocation.NotInWorld }
        : pittingCar(t + 45, 20);
    expect(run({ car: towed }).completed).toHaveLength(0);
  });
});
