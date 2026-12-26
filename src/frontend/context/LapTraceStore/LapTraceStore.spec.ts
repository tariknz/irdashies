import { importedLapSlots } from '@irdashies/utils/lapTrace/importedLapSlots';
import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('@irdashies/utils/logger', () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const sampleLimit = vi.hoisted(() => ({
  value: undefined as number | undefined,
}));
vi.mock('@irdashies/types', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@irdashies/types')>();
  return {
    ...actual,
    get MAX_LAP_SAMPLES() {
      return sampleLimit.value ?? actual.MAX_LAP_SAMPLES;
    },
  };
});

import type { LapTraceSampleSnapshot } from '@irdashies/types';
import logger from '@irdashies/utils/logger';
import {
  runPendingLapTraceWork,
  subscribeLapFinishing,
  useLapTraceStore,
} from './LapTraceStore';
import {
  sampleGarage61Csv,
  sampleGarage61FileName,
} from '../../domain/lapTrace/fixtures/sampleGarage61Csv';

const TRACK_LENGTH_M = 100;
/** Frames per lap in the drive helpers — one every 5 m. */
const STEPS = 20;

interface Frame {
  pct: number;
  time: number;
  throttle?: number;
  brake?: number;
  speed?: number;
  gear?: number;
  abs?: boolean;
  onPitRoad?: boolean;
  onTrack?: boolean;
  lastLapTime?: number;
  lapCompleted?: number;
  /** PlayerCarMyIncidentCount at this instant — cumulative, not per-frame. */
  incidents?: number;
  /** LMU's own lap-void flag. iRacing never sets it. */
  simInvalid?: boolean;
}

let version = 0;

const sample = (frame: Frame): LapTraceSampleSnapshot => ({
  sessionTime: frame.time,
  lapDistPct: frame.pct,
  throttle: frame.throttle ?? 0,
  brake: frame.brake ?? 0,
  speed: frame.speed ?? 40,
  gear: frame.gear ?? 3,
  brakeAbsActive: frame.abs ?? false,
  onPitRoad: frame.onPitRoad ?? false,
  isOnTrack: frame.onTrack ?? true,
  sessionNum: 0,
  lastLapTime: frame.lastLapTime ?? 0,
  lapCompleted: frame.lapCompleted ?? 0,
  incidentCount: frame.incidents ?? 0,
  simLapInvalidated: frame.simInvalid ?? false,
  offTrack: false,
  trackLimitsPoints: 0,
  version: ++version,
});

// Lap-line work waits for idle frames in the app. These tests check what it
// does, so each frame runs it at once unless a test turns this off.
let feedRunsIdleWork = true;
const feed = (frame: Frame) => {
  useLapTraceStore.getState().collectPlayerFrame(undefined, sample(frame));
  if (feedRunsIdleWork) runPendingLapTraceWork();
};

/**
 * Session clock. Laps are contiguous — a lap starts when the previous one
 * crossed the line — so the helper advances a single clock rather than taking
 * an arbitrary start time.
 */
let clock = 0;

/**
 * Drive one full clean lap, one frame every 5 m, ending on the crossing frame.
 * The lap is captured as pending but not yet promoted — its official time has
 * not arrived, so the fresh active lap is left pristine.
 */
const driveLapAndCross = (lapTimeSec: number) => {
  const lapStart = clock;
  feed({ pct: 0, time: lapStart });
  const step = lapTimeSec / (STEPS + 1);
  for (let i = 0; i < STEPS; i++) {
    feed({ pct: 0.01 + i * 0.05, time: lapStart + step * (i + 1) });
  }
  clock = lapStart + lapTimeSec;
  // Crossing the line captures the lap; LapLastLapTime is still the previous
  // lap's value here (0 by default in these frames).
  feed({ pct: 0.01, time: clock });
};

/**
 * Drive a clean lap and then deliver its official LapLastLapTime a beat later
 * (it lags the crossing), which is what actually decides promotion.
 */
const driveCleanLap = (lapTimeSec: number, telemetryTime = lapTimeSec) => {
  driveLapAndCross(lapTimeSec);
  feed({ pct: 0.02, time: clock, lastLapTime: telemetryTime });
};

const activeLap = () => useLapTraceStore.getState().activeLap;

const makeBridge = (record: unknown = null, picked: unknown = null) => ({
  getLapTrace: vi.fn().mockResolvedValue(record),
  saveLapTrace: vi.fn().mockResolvedValue(undefined),
  clearLapTrace: vi.fn().mockResolvedValue(undefined),
  pickAndParseIbtLap: vi.fn(),
  fetchLapTraceFromGarage61: vi.fn(),
  pickGarage61Csv: vi.fn().mockResolvedValue(picked),
  notifyReferenceUpdated: vi.fn(),
  onReferenceUpdated: vi.fn(() => () => undefined),
  requestClearBestLap: vi.fn(),
  onClearBestLap: vi.fn(() => () => undefined),
  getCurrentBestLapInfo: vi.fn().mockResolvedValue(null),
  getGarage61SearchInfo: vi.fn().mockResolvedValue(null),
  getSessionBestLap: vi.fn().mockResolvedValue(null),
  clearSessionBest: vi.fn().mockResolvedValue(false),
});

/**
 * A parsed .ibt lap for the session the harness initializes, so an import of it
 * counts as "for the track and car being driven now".
 */
const makeIbtResult = (fileName: string, lapTimeSec: number) => {
  const n = 40;
  const pct = new Float32Array(n);
  const timeSec = new Float32Array(n);
  const throttle = new Float32Array(n);
  const brake = new Float32Array(n);
  const speed = new Float32Array(n);
  const gear = new Float32Array(n);
  const absActive = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const f = i / (n - 1);
    pct[i] = f * 0.999;
    timeSec[i] = f * lapTimeSec;
    // Keyed off the lap time so each import is distinguishable in the samples.
    throttle[i] = lapTimeSec / 100;
    brake[i] = 0;
    speed[i] = 30;
    gear[i] = 4;
    absActive[i] = 0;
  }
  return {
    fileName,
    lapNumber: 1,
    lapTimeSec,
    trackId: 1,
    trackConfigName: 'Grand Prix',
    carPath: 'testcar',
    trackLengthM: TRACK_LENGTH_M,
    trackDisplayName: 'Test Circuit',
    driverName: 'Test Driver',
    carScreenName: 'Test Car',
    samples: { pct, timeSec, throttle, brake, speed, gear, absActive },
  };
};

describe('LapTraceStore', () => {
  beforeEach(async () => {
    clock = 0;
    useLapTraceStore.getState().reset();
    await useLapTraceStore
      .getState()
      .initialize(undefined, 1, 'Grand Prix', 'testcar', TRACK_LENGTH_M);
  });

  it('allocates an active lap for a valid session', () => {
    const state = useLapTraceStore.getState();
    expect(state.trackLengthM).toBe(TRACK_LENGTH_M);
    expect(state.activeLap).not.toBeNull();
    expect(state.activeLap?.samples.length).toBe(0);
  });

  it('refuses to initialize without a car path', async () => {
    useLapTraceStore.getState().reset();
    await useLapTraceStore
      .getState()
      .initialize(undefined, 1, 'Grand Prix', '', TRACK_LENGTH_M);
    expect(useLapTraceStore.getState().activeLap).toBeNull();
  });

  it('stores every advancing frame as one sample with its exact pedal values', () => {
    feed({ pct: 0, time: 0 });
    feed({ pct: 0.01, time: 1, throttle: 0.2, brake: 0.3 });
    feed({ pct: 0.012, time: 2, throttle: 0.8, brake: 0.7 });
    feed({ pct: 0.014, time: 3, throttle: 0.8, brake: 0.1 });

    const lap = activeLap();
    expect(lap?.samples.length).toBe(4);
    // No aggregation: a lift and a stab are two samples, not one blend.
    expect(lap?.samples.throttle[1]).toBeCloseTo(0.2, 5);
    expect(lap?.samples.brake[2]).toBeCloseTo(0.7, 5);
    expect(lap?.samples.brake[3]).toBeCloseTo(0.1, 5);
    expect(lap?.samples.distanceM[3]).toBeCloseTo(1.4, 4);
    expect(lap?.samples.gear[3]).toBe(3);
  });

  it('keeps the sample clock relative to the first sample of the lap', () => {
    feed({ pct: 0, time: 10 });
    feed({ pct: 0.01, time: 10.5 });
    feed({ pct: 0.02, time: 11.25 });
    const lap = activeLap();
    expect(lap?.samples.timeSec[0]).toBe(0);
    expect(lap?.samples.timeSec[1]).toBeCloseTo(0.5, 5);
    expect(lap?.samples.timeSec[2]).toBeCloseTo(1.25, 5);
  });

  it('drops a frame that does not advance along the lap', () => {
    feed({ pct: 0, time: 0 });
    feed({ pct: 0.01, time: 1 });
    feed({ pct: 0.01, time: 2 });
    feed({ pct: 0.01000001, time: 3 });
    expect(activeLap()?.samples.length).toBe(2);
  });

  it('records ABS per sample', () => {
    feed({ pct: 0, time: 0 });
    feed({ pct: 0.01, time: 1, abs: false });
    feed({ pct: 0.012, time: 2, abs: true });
    feed({ pct: 0.014, time: 3, abs: false });
    expect(
      Array.from(activeLap()?.samples.absActive.slice(0, 4) ?? [])
    ).toEqual([0, 0, 1, 0]);
  });

  it('notifies subscribers every few metres, not every frame', () => {
    feed({ pct: 0, time: 0 });
    const listener = vi.fn();
    const unsubscribe = useLapTraceStore.subscribe(listener);

    feed({ pct: 0.01, time: 1 }); // 1 m on — under the interval
    feed({ pct: 0.03, time: 2 }); // 3 m
    expect(listener).not.toHaveBeenCalled();

    feed({ pct: 0.06, time: 3 }); // 6 m — past it
    expect(listener).toHaveBeenCalledTimes(1);

    feed({ pct: 0.08, time: 4 }); // 8 m — 2 m since the last notification
    expect(listener).toHaveBeenCalledTimes(1);

    unsubscribe();
  });

  it('tracks the running speed range for the plot scale', () => {
    feed({ pct: 0, time: 0 });
    feed({ pct: 0.01, time: 1, speed: 30 });
    feed({ pct: 0.06, time: 2, speed: 70 });
    expect(activeLap()?.speedMinMs).toBe(30);
    expect(activeLap()?.speedMaxMs).toBe(70);
  });

  it('marks the lap dirty on pit road', () => {
    feed({ pct: 0, time: 0 });
    expect(activeLap()?.isCleanLap).toBe(true);
    feed({ pct: 0.01, time: 1, onPitRoad: true });
    expect(activeLap()?.isCleanLap).toBe(false);
  });

  it('marks the lap dirty when off track', () => {
    feed({ pct: 0, time: 0 });
    feed({ pct: 0.01, time: 1, onTrack: false });
    expect(activeLap()?.isCleanLap).toBe(false);
  });

  it('marks the lap dirty when an incident is picked up mid-lap', () => {
    feed({ pct: 0, time: 0, incidents: 2 });
    expect(activeLap()?.isCleanLap).toBe(true);
    // The count only ever rises, so this reads as one new incident.
    feed({ pct: 0.01, time: 1, incidents: 3 });
    expect(activeLap()?.isCleanLap).toBe(false);
  });

  it('does not dirty a lap when the incident count merely holds steady', () => {
    feed({ pct: 0, time: 0, incidents: 5 });
    feed({ pct: 0.01, time: 1, incidents: 5 });
    feed({ pct: 0.02, time: 2, incidents: 5 });
    expect(activeLap()?.isCleanLap).toBe(true);
  });

  it('marks the lap dirty when the car teleports', () => {
    feed({ pct: 0, time: 0 });
    feed({ pct: 0.01, time: 1 });
    // 1 m -> 60 m between two frames: a tow, not driving.
    feed({ pct: 0.6, time: 2 });
    expect(activeLap()?.isCleanLap).toBe(false);
    // The sample is still kept so the trace shows where the car reappeared.
    expect(activeLap()?.samples.length).toBe(3);
  });

  it('marks the lap dirty when the car goes backwards', () => {
    feed({ pct: 0, time: 0 });
    feed({ pct: 0.5, time: 1 });
    feed({ pct: 0.4, time: 2 });
    expect(activeLap()?.isCleanLap).toBe(false);
    expect(activeLap()?.samples.length).toBe(2);
  });

  it('does not start timing a lap joined mid-way', () => {
    useLapTraceStore.getState().reset();
    return useLapTraceStore
      .getState()
      .initialize(undefined, 1, 'Grand Prix', 'testcar', TRACK_LENGTH_M)
      .then(() => {
        feed({ pct: 0.5, time: 10 });
        expect(activeLap()?.isCleanLap).toBe(false);
        expect(activeLap()?.startTime).toBe(Number.MAX_SAFE_INTEGER);
        // The frames are still recorded — the corner panel can use them.
        expect(activeLap()?.samples.length).toBe(1);
      });
  });

  describe('why a lap cannot be recorded', () => {
    const reason = () => activeLap()?.invalidReason ?? null;

    it('leaves the reason unset while the lap is still a candidate', () => {
      feed({ pct: 0, time: 0 });
      feed({ pct: 0.01, time: 1 });
      expect(reason()).toBeNull();
      expect(activeLap()?.isCleanLap).toBe(true);
    });

    it('reports an incident picked up mid-lap', () => {
      feed({ pct: 0, time: 0, incidents: 2 });
      feed({ pct: 0.01, time: 1, incidents: 3 });
      expect(reason()).toBe('incident');
    });

    it('reports a pit entry part-way through a clean lap', () => {
      feed({ pct: 0, time: 0 });
      feed({ pct: 0.01, time: 1, onPitRoad: true });
      expect(reason()).toBe('pitted');
    });

    it('reports an out-lap when the lap begins on pit road', () => {
      // The same OnPitRoad bit as the test above, read at the start of a lap
      // rather than part-way through: leaving the pits, not entering them.
      feed({ pct: 0, time: 0, onPitRoad: true });
      expect(reason()).toBe('out-lap');
    });

    it('reports an out-lap when the car is still in the garage', () => {
      feed({ pct: 0, time: 0, onTrack: false });
      expect(reason()).toBe('out-lap');
    });

    it('reports an out-lap on the lap that starts as the car leaves the pits', () => {
      feed({ pct: 0, time: 0 });
      feed({ pct: 0.96, time: 1 });
      // Crossing the line while still on pit road: the new lap is an out-lap.
      feed({ pct: 0.01, time: 2, onPitRoad: true });
      expect(reason()).toBe('out-lap');
    });

    it('reports a partial lap when recording joins mid-way round', () => {
      feed({ pct: 0.5, time: 10 });
      expect(reason()).toBe('partial-lap');
    });

    it('reports a reset when the car is moved mid-track', () => {
      feed({ pct: 0, time: 0 });
      feed({ pct: 0.5, time: 1 });
      // 50 m back in a tenth of a second: nothing on wheels does that.
      feed({ pct: 0.1, time: 1.1 });
      expect(reason()).toBe('reset');
    });

    it('reports a reset to the pit box as the out-lap it leaves behind', () => {
      feed({ pct: 0, time: 0 });
      feed({ pct: 0.5, time: 1 });
      // The same teleport, but it lands the car in the pits. What matters
      // next is that the lap out of them is an out-lap.
      feed({ pct: 0.1, time: 1.1, onPitRoad: true });
      expect(reason()).toBe('out-lap');
    });

    it('reports a spin', () => {
      feed({ pct: 0, time: 0 });
      feed({ pct: 0.5, time: 1 });
      feed({ pct: 0.4, time: 2 });
      expect(reason()).toBe('spin');
    });

    it('reports a teleport the jump detector lets through', () => {
      feed({ pct: 0, time: 0 });
      // Under the jump detector's threshold for the time elapsed, but a wider
      // step than a driven sample: continuity is gone even so.
      feed({ pct: 0.6, time: 30 });
      expect(reason()).toBe('discontinuity');
    });

    it("reports the sim's own verdict, with no incident count at all", () => {
      // The LMU shape: PlayerCarMyIncidentCount is always 0 there, so this
      // must fire on the void flag alone.
      feed({ pct: 0, time: 0, incidents: 0 });
      feed({ pct: 0.01, time: 1, incidents: 0, simInvalid: true });
      expect(reason()).toBe('sim-invalidated');
      expect(activeLap()?.isCleanLap).toBe(false);
    });

    it('keeps the first cause when a later one follows', () => {
      feed({ pct: 0, time: 0, incidents: 1 });
      feed({ pct: 0.01, time: 1, incidents: 2 });
      // The incident is usually what sent the car down the pit lane; it is
      // the cause worth reporting.
      feed({ pct: 0.02, time: 2, incidents: 2, onPitRoad: true });
      expect(reason()).toBe('incident');
    });

    it('clears the reason when the next lap starts clean', () => {
      feed({ pct: 0, time: 0 });
      feed({ pct: 0.01, time: 1, onPitRoad: true });
      expect(reason()).toBe('pitted');

      feed({ pct: 0.96, time: 2 });
      feed({ pct: 0.01, time: 3 });
      expect(reason()).toBeNull();
      expect(activeLap()?.isCleanLap).toBe(true);
    });

    it('republishes the store when a car that is not moving invalidates its lap', () => {
      feed({ pct: 0, time: 0 });

      const published = vi.fn();
      const unsubscribe = useLapTraceStore.subscribe(published);
      // Same position, so the sample is dropped and the distance-gated notify
      // never runs. A car stopped in its pit box or sitting in the garage is
      // exactly this case, and it is the one this reporting exists for:
      // without the explicit republish the widget would never hear about it.
      feed({ pct: 0, time: 1, onPitRoad: true });
      unsubscribe();

      expect(reason()).toBe('pitted');
      expect(published).toHaveBeenCalledTimes(1);
    });
  });

  it('promotes a clean lap to the reference', () => {
    driveCleanLap(90);

    const state = useLapTraceStore.getState();
    expect(state.referenceLap).not.toBeNull();
    expect(state.referenceLap?.lapTimeSec).toBeCloseTo(90, 5);
    expect(state.referenceLap?.source.kind).toBe('best');
    expect(state.referenceLap?.samples.length).toBe(STEPS + 1);
    expect(state.bestLapTimeSec).toBeCloseTo(90, 5);
  });

  it('starts a fresh lap at the crossing frame', () => {
    feed({ pct: 0, time: 0 });
    const serial = activeLap()?.lapSerial ?? -1;
    driveLapAndCross(90);
    const lap = activeLap();
    // The crossing frame is the new lap's first sample — nothing from the
    // previous lap survives, so the ghost can never show a stale trace.
    expect(lap?.samples.length).toBe(1);
    expect(lap?.samples.distanceM[0]).toBeCloseTo(1, 4);
    expect(lap?.samples.timeSec[0]).toBe(0);
    expect(lap?.isCleanLap).toBe(true);
    expect(lap?.lapSerial).toBe(serial + 1);
  });

  it('finishes and promotes the lap even if a finish listener throws', () => {
    const error = new Error('finish listener failed');
    const stopFailing = subscribeLapFinishing(() => {
      throw error;
    });
    const observer = vi.fn();
    const stopObserving = subscribeLapFinishing(observer);
    try {
      driveLapAndCross(90);
      expect(logger.error).toHaveBeenCalledWith(
        expect.stringContaining('listener'),
        error
      );
      expect(observer).toHaveBeenCalledTimes(1);
      expect(activeLap()?.samples.length).toBe(1);
      expect(activeLap()?.lastTrackedPct).toBeCloseTo(0.01);
      expect(useLapTraceStore.getState().pendingBest).not.toBeNull();

      feed({ pct: 0.02, time: clock + 0.1, lastLapTime: 90 });
      expect(observer).toHaveBeenCalledTimes(1);
      expect(useLapTraceStore.getState().bestLapTimeSec).toBe(90);
    } finally {
      stopFailing();
      stopObserving();
    }
  });

  it('does not promote a dirty lap', () => {
    feed({ pct: 0, time: 0 });
    for (let i = 0; i < STEPS; i++) {
      feed({ pct: 0.01 + i * 0.05, time: i + 1, onPitRoad: i === 3 });
    }
    feed({ pct: 0.01, time: 90 });
    feed({ pct: 0.02, time: 90, lastLapTime: 90 });

    expect(useLapTraceStore.getState().referenceLap).toBeNull();
  });

  it('never promotes an invalid lap, even as the first and only lap driven', () => {
    // The exact regression reported: the very first lap of the session, and
    // the only one timed so far — it must still never become the best.
    feed({ pct: 0, time: 0 });
    for (let i = 0; i < STEPS; i++) {
      // One incident partway through the lap; the count never drops back down.
      feed({ pct: 0.01 + i * 0.05, time: i + 1, incidents: i >= 8 ? 1 : 0 });
    }
    feed({ pct: 0.01, time: 90, incidents: 1 });
    feed({ pct: 0.02, time: 90, lastLapTime: 90, incidents: 1 });

    const state = useLapTraceStore.getState();
    expect(state.referenceLap).toBeNull();
    expect(state.bestLapTimeSec).toBe(Number.POSITIVE_INFINITY);
  });

  it('drops a pending lap invalidated by an incident reported only after the crossing', () => {
    // The incident telemetry lags a tick or two behind the crossing itself —
    // the crossing frame still reads the old (0) count, so the lap is
    // snapshotted as clean. The count rises only afterwards, before the
    // official lap time has even settled.
    feed({ pct: 0, time: 0 });
    for (let i = 0; i < STEPS; i++) {
      feed({ pct: 0.01 + i * 0.05, time: i + 1 });
    }
    feed({ pct: 0.01, time: 90 });
    expect(useLapTraceStore.getState().pendingBest).not.toBeNull();

    feed({ pct: 0.02, time: 90, lastLapTime: 90, incidents: 1 });

    const state = useLapTraceStore.getState();
    expect(state.referenceLap).toBeNull();
    expect(state.bestLapTimeSec).toBe(Number.POSITIVE_INFINITY);
  });

  it('does not promote a slower lap over the existing best', () => {
    driveCleanLap(90);
    const first = useLapTraceStore.getState().referenceLap;

    driveCleanLap(95);

    const state = useLapTraceStore.getState();
    expect(state.bestLapTimeSec).toBeCloseTo(90, 5);
    expect(state.referenceLap).toBe(first);
  });

  it('promotes a faster lap over the existing best', () => {
    driveCleanLap(90);
    driveCleanLap(85);
    expect(useLapTraceStore.getState().bestLapTimeSec).toBeCloseTo(85, 5);
  });

  it('does not promote until the official lap time settles', () => {
    // Crossing the line alone captures the lap but must not promote it — the
    // telemetry lap time has not arrived yet.
    driveLapAndCross(90);
    expect(useLapTraceStore.getState().referenceLap).toBeNull();
    expect(useLapTraceStore.getState().bestLapTimeSec).toBe(
      Number.POSITIVE_INFINITY
    );

    // The settled LapLastLapTime, a beat later, is what promotes.
    feed({ pct: 0.02, time: clock, lastLapTime: 90 });
    expect(useLapTraceStore.getState().referenceLap?.lapTimeSec).toBe(90);
  });

  it('promotes a lap whose official time arrives just before the crossing', () => {
    // LMU's lap counter, and the official time with it, flips a couple of
    // metres before the distance the recorder follows reaches the line. The
    // time is then already showing on the crossing frame and the one before,
    // and a baseline taken from either would wait for a change that never
    // comes.
    feed({ pct: 0, time: 0 });
    for (let i = 0; i < STEPS; i++) {
      feed({ pct: 0.01 + i * 0.0485, time: 1 + i * 4 });
    }
    feed({ pct: 0.98, time: 89.9, lastLapTime: 90.1, lapCompleted: 1 });
    feed({ pct: 0.01, time: 90.2, lastLapTime: 90.1, lapCompleted: 1 });
    feed({ pct: 0.02, time: 90.3, lastLapTime: 90.1, lapCompleted: 1 });

    expect(useLapTraceStore.getState().referenceLap?.lapTimeSec).toBe(90.1);
    expect(useLapTraceStore.getState().bestLapTimeSec).toBe(90.1);
  });

  it('does not take a late time for the previous lap as this one', () => {
    // iRacing publishes LapLastLapTime a few ticks after the line. That late
    // value belongs to the lap before, and must not promote the next one when
    // it crosses.
    driveLapAndCross(90);
    feed({ pct: 0.02, time: clock, lastLapTime: 90 });
    expect(useLapTraceStore.getState().bestLapTimeSec).toBe(90);

    driveLapAndCross(85);
    feed({ pct: 0.02, time: clock });
    expect(useLapTraceStore.getState().bestLapTimeSec).toBe(90);
    feed({ pct: 0.03, time: clock, lastLapTime: 85 });
    expect(useLapTraceStore.getState().bestLapTimeSec).toBe(85);
  });

  it('records the telemetry lap time, not the coarse sessionTime delta', () => {
    // The frames imply a 90.000 s delta, but the official time is 90.123.
    driveCleanLap(90, 90.123);
    expect(useLapTraceStore.getState().referenceLap?.lapTimeSec).toBe(90.123);
    expect(useLapTraceStore.getState().bestLapTimeSec).toBe(90.123);
  });

  it('drops a captured lap whose official time never arrives', () => {
    // First lap: cross the line but never deliver its LapLastLapTime.
    driveLapAndCross(90);
    expect(useLapTraceStore.getState().pendingBest).not.toBeNull();

    // A second clean crossing arrives before the first ever settled; the stale
    // pending lap is discarded rather than mis-timed against the newer lap.
    driveLapAndCross(88);
    // Neither lap was ever promoted, because no official time was delivered.
    expect(useLapTraceStore.getState().referenceLap).toBeNull();
    expect(useLapTraceStore.getState().bestLapTimeSec).toBe(
      Number.POSITIVE_INFINITY
    );
  });

  describe('active reset', () => {
    /**
     * A telemetry frame's worth of time. Frames this close apart are what makes
     * a teleport unmistakable — the same move spread over a second is just a
     * fast car.
     */
    const FRAME = 1 / 60;

    /** Drive to 60% of the lap, then Active Reset back to 20%. */
    const driveAndReset = () => {
      feed({ pct: 0, time: 0 });
      feed({ pct: 0.2, time: 4 });
      feed({ pct: 0.4, time: 8 });
      feed({ pct: 0.6, time: 12 });
      feed({ pct: 0.2, time: 12 + FRAME });
    };

    it('discards the lap in progress when the car is teleported back', () => {
      feed({ pct: 0, time: 0 });
      feed({ pct: 0.2, time: 4 });
      feed({ pct: 0.4, time: 8 });
      feed({ pct: 0.6, time: 12 });
      const serial = activeLap()?.lapSerial ?? -1;
      expect(activeLap()?.samples.length).toBe(4);

      feed({ pct: 0.2, time: 12 + FRAME });

      const lap = activeLap();
      // Nothing from before the reset survives: the buffer's tail sat ahead of
      // where the car now is, so keeping it would freeze the trace until the
      // car drove back past 60%.
      expect(lap?.samples.length).toBe(1);
      expect(lap?.samples.distanceM[0]).toBeCloseTo(20, 4);
      expect(lap?.samples.timeSec[0]).toBe(0);
      // The signal every consumer resynchronises on.
      expect(lap?.lapSerial).toBe(serial + 1);
    });

    it('never lets the restarted partial lap be promoted', () => {
      driveAndReset();
      const lap = activeLap();
      expect(lap?.isCleanLap).toBe(false);
      expect(lap?.startTime).toBe(Number.MAX_SAFE_INTEGER);
    });

    it('keeps recording forwards from the reset point', () => {
      driveAndReset();
      feed({ pct: 0.25, time: 13 });
      feed({ pct: 0.3, time: 14 });
      const lap = activeLap();
      expect(lap?.samples.length).toBe(3);
      expect(Array.from(lap?.samples.distanceM.slice(0, 3) ?? [])).toEqual([
        20, 25, 30,
      ]);
    });

    it('does not treat a teleport across the line as a completed lap', () => {
      // A reset point set just past start/finish: the car jumps from 60% to 2%
      // without ever driving the last 40% of the lap.
      feed({ pct: 0, time: 0 });
      feed({ pct: 0.3, time: 6 });
      feed({ pct: 0.6, time: 12 });
      feed({ pct: 0.02, time: 12 + FRAME });

      // The crossing test alone would have snapshotted this as a clean lap.
      expect(useLapTraceStore.getState().pendingBest).toBeNull();
      feed({ pct: 0.04, time: 13, lastLapTime: 12 });
      expect(useLapTraceStore.getState().referenceLap).toBeNull();
      expect(useLapTraceStore.getState().bestLapTimeSec).toBe(
        Number.POSITIVE_INFINITY
      );
    });

    it('still promotes the next full lap driven after a reset', () => {
      driveAndReset();
      // Back round to the line under the car's own power, which starts a
      // normal lap again.
      for (let i = 5; i < STEPS; i++) {
        feed({ pct: 0.01 + i * 0.05, time: 13 + i });
      }
      clock = 40;
      feed({ pct: 0.01, time: clock });
      feed({ pct: 0.02, time: clock, lastLapTime: 88 });
      expect(useLapTraceStore.getState().pendingBest).toBeNull();
      expect(useLapTraceStore.getState().referenceLap).toBeNull();

      driveCleanLap(90);
      expect(useLapTraceStore.getState().bestLapTimeSec).toBeCloseTo(90, 5);
    });

    it('leaves an already-completed lap waiting for its official time alone', () => {
      // The lap is over and snapshotted; only its LapLastLapTime is still in
      // flight. A reset afterwards must not throw that lap away.
      driveLapAndCross(90);
      expect(useLapTraceStore.getState().pendingBest).not.toBeNull();

      feed({ pct: 0.35, time: clock + 6 });
      feed({ pct: 0.05, time: clock + 6 + FRAME });
      expect(activeLap()?.samples.length).toBe(1);

      feed({ pct: 0.07, time: clock + 7, lastLapTime: 90 });
      expect(useLapTraceStore.getState().bestLapTimeSec).toBeCloseTo(90, 5);
    });

    it('restarts when SessionTime runs backwards', () => {
      feed({ pct: 0, time: 100 });
      feed({ pct: 0.1, time: 102 });
      const serial = activeLap()?.lapSerial ?? -1;
      // A replay scrub, or the session clock restarting.
      feed({ pct: 0.11, time: 20 });
      expect(activeLap()?.lapSerial).toBe(serial + 1);
      expect(activeLap()?.samples.length).toBe(1);
    });
  });

  it('clears the stored best lap and resets the promotion threshold', async () => {
    driveCleanLap(90);
    expect(useLapTraceStore.getState().bestLapTimeSec).toBeCloseTo(90, 5);
    expect(useLapTraceStore.getState().referenceLap).not.toBeNull();

    const bridge = makeBridge();
    await useLapTraceStore.getState().clearBestLap(bridge);

    const state = useLapTraceStore.getState();
    // Keyed to the initialized track/car (see beforeEach).
    expect(bridge.clearLapTrace).toHaveBeenCalledWith(1, 'testcar', 'best');
    expect(state.bestLapTimeSec).toBe(Number.POSITIVE_INFINITY);
    // The on-screen best reference is dropped so it stops showing a lap that no
    // longer exists.
    expect(state.referenceLap).toBeNull();
  });

  it('copies the promoted lap so the recorder can reuse its buffer', () => {
    driveCleanLap(90);
    const reference = useLapTraceStore.getState().referenceLap;
    const lap = activeLap();
    expect(reference?.samples.distanceM).not.toBe(lap?.samples.distanceM);
    expect(reference?.samples.length).toBe(STEPS + 1);

    // Driving on must not disturb the promoted copy.
    const firstThrottle = reference?.samples.throttle[0];
    feed({ pct: 0.03, time: clock + 1, throttle: 1 });
    expect(reference?.samples.throttle[0]).toBe(firstThrottle);
    expect(reference?.samples.length).toBe(STEPS + 1);
  });

  it('counts and saves a new best at the line, and shows it in an idle frame after', async () => {
    const bridge = makeBridge();

    useLapTraceStore.getState().reset();
    await useLapTraceStore
      .getState()
      .initialize(bridge, 7, 'Grand Prix', 'gt3car', TRACK_LENGTH_M);

    // No queued work is run here, as in the app until the line has passed.
    const { collectPlayerFrame } = useLapTraceStore.getState();
    collectPlayerFrame(bridge, sample({ pct: 0, time: 0 }));
    for (let i = 0; i < STEPS; i++) {
      collectPlayerFrame(bridge, sample({ pct: 0.01 + i * 0.05, time: i + 1 }));
    }
    collectPlayerFrame(bridge, sample({ pct: 0.01, time: 90 }));
    collectPlayerFrame(
      bridge,
      sample({ pct: 0.02, time: 90, lastLapTime: 90, lapCompleted: 1 })
    );

    expect(useLapTraceStore.getState().bestLapTimeSec).toBe(90);
    expect(useLapTraceStore.getState().referenceLap).toBeNull();
    expect(bridge.saveLapTrace).toHaveBeenCalledWith(
      7,
      'gt3car',
      'best',
      expect.objectContaining({ lapTimeSec: 90 })
    );

    runPendingLapTraceWork();
    expect(useLapTraceStore.getState().referenceLap?.lapTimeSec).toBe(90);
    expect(bridge.saveLapTrace).toHaveBeenCalledTimes(1);
  });

  it('does not show or save a new best again once it is cleared before an idle frame', async () => {
    const bridge = makeBridge();

    useLapTraceStore.getState().reset();
    await useLapTraceStore
      .getState()
      .initialize(bridge, 7, 'Grand Prix', 'gt3car', TRACK_LENGTH_M);

    const { collectPlayerFrame } = useLapTraceStore.getState();
    collectPlayerFrame(bridge, sample({ pct: 0, time: 0 }));
    for (let i = 0; i < STEPS; i++) {
      collectPlayerFrame(bridge, sample({ pct: 0.01 + i * 0.05, time: i + 1 }));
    }
    collectPlayerFrame(bridge, sample({ pct: 0.01, time: 90 }));
    collectPlayerFrame(
      bridge,
      sample({ pct: 0.02, time: 90, lastLapTime: 90, lapCompleted: 1 })
    );
    expect(bridge.saveLapTrace).toHaveBeenCalledTimes(1);

    await useLapTraceStore.getState().clearBestLap(bridge as never);
    runPendingLapTraceWork();

    // Saved before the clear, never after it, and not shown.
    expect(bridge.saveLapTrace).toHaveBeenCalledTimes(1);
    expect(bridge.saveLapTrace.mock.invocationCallOrder[0]).toBeLessThan(
      bridge.clearLapTrace.mock.invocationCallOrder[0]
    );
    expect(useLapTraceStore.getState().referenceLap).toBeNull();
  });

  it('persists a promoted lap through the bridge', async () => {
    const bridge = makeBridge();

    useLapTraceStore.getState().reset();
    await useLapTraceStore
      .getState()
      .initialize(bridge, 7, 'Grand Prix', 'gt3car', TRACK_LENGTH_M);

    const collectPlayerFrame = (
      ...args: Parameters<
        ReturnType<typeof useLapTraceStore.getState>['collectPlayerFrame']
      >
    ) => {
      useLapTraceStore.getState().collectPlayerFrame(...args);
      runPendingLapTraceWork();
    };
    collectPlayerFrame(bridge, sample({ pct: 0, time: 0 }));
    for (let i = 0; i < STEPS; i++) {
      collectPlayerFrame(bridge, sample({ pct: 0.01 + i * 0.05, time: i + 1 }));
    }
    // Cross the line, then a frame carrying the settled LapLastLapTime.
    collectPlayerFrame(bridge, sample({ pct: 0.01, time: 90 }));
    collectPlayerFrame(
      bridge,
      sample({ pct: 0.02, time: 90, lastLapTime: 90, lapCompleted: 1 })
    );

    expect(bridge.saveLapTrace).toHaveBeenCalledWith(
      7,
      'gt3car',
      'best',
      expect.objectContaining({
        schemaVersion: 2,
        trackId: 7,
        trackLengthM: TRACK_LENGTH_M,
        lapTimeSec: 90,
        samples: expect.objectContaining({ length: STEPS + 1 }),
      })
    );
  });

  it('ignores frames before telemetry is valid', () => {
    feed({ pct: -1, time: 0 });
    feed({ pct: 0.1, time: -1 });
    expect(activeLap()?.samples.length).toBe(0);
  });

  it('records a brake application point between samples', () => {
    // Two samples 4 m apart, brake rising 0 -> 0.12, so the 0.01 threshold
    // is crossed 1/12 of the way in.
    feed({ pct: 0, time: 0 });
    feed({ pct: 0.5, time: 1, brake: 0 });
    feed({ pct: 0.54, time: 2, brake: 0.12 });

    const lap = activeLap();
    expect(lap?.events.brakeOnCount).toBe(1);
    // 0.5 lap = 50 m, plus (0.01 / 0.12) of the 4 m step ≈ 50.333 m.
    expect(lap?.events.brakeOnM[0]).toBeCloseTo(50.3333, 3);
  });

  it('records brake release and throttle application separately', () => {
    feed({ pct: 0, time: 0 });
    feed({ pct: 0.2, time: 1, brake: 0 });
    feed({ pct: 0.25, time: 2, brake: 1 });
    feed({ pct: 0.3, time: 3, brake: 0 });
    feed({ pct: 0.35, time: 4, throttle: 1 });

    const lap = activeLap();
    expect(lap?.events.brakeOnCount).toBe(1);
    expect(lap?.events.brakeOffCount).toBe(1);
    expect(lap?.events.throttleOnCount).toBe(1);
    expect(lap?.events.brakeOffM[0]).toBeGreaterThan(
      lap?.events.brakeOnM[0] ?? 0
    );
  });

  it('does not re-trigger while the pedal stays applied', () => {
    feed({ pct: 0, time: 0 });
    feed({ pct: 0.2, time: 1, brake: 0.5 });
    feed({ pct: 0.25, time: 2, brake: 0.9 });
    feed({ pct: 0.3, time: 3, brake: 0.4 });
    expect(activeLap()?.events.brakeOnCount).toBe(1);
  });

  it('ignores pedal noise that stays below the on-threshold', () => {
    feed({ pct: 0, time: 0 });
    // Wobbling below the 0.01 on-threshold must not emit anything.
    feed({ pct: 0.2, time: 1, brake: 0.004 });
    feed({ pct: 0.25, time: 2, brake: 0.008 });
    feed({ pct: 0.3, time: 3, brake: 0.005 });
    expect(activeLap()?.events.brakeOnCount).toBe(0);
  });

  it('derives the same application points on the promoted reference', () => {
    feed({ pct: 0, time: 0 });
    for (let i = 0; i < STEPS; i++) {
      feed({
        pct: 0.01 + i * 0.05,
        time: i + 1,
        brake: i === 10 ? 1 : 0,
        throttle: i === 12 ? 1 : 0,
      });
    }
    const live = activeLap()?.events;
    const liveBrakeOnM = live?.brakeOnM[0];
    clock = 90;
    feed({ pct: 0.01, time: clock });
    // The official lap time settles a beat later, promoting the lap.
    feed({ pct: 0.02, time: clock, lastLapTime: 90 });

    const events = useLapTraceStore.getState().referenceLap?.events;
    expect(events?.brakeOnM.length).toBe(1);
    expect(events?.throttleOnM.length).toBe(1);
    expect(events?.brakeOnM[0]).toBe(liveBrakeOnM);
  });

  it('does not replace an imported reference with a new personal best', () => {
    // Comparing against a Garage 61 import: beating your own best still records
    // and saves the lap, but the lap on screen must stay the one you chose to
    // chase rather than silently becoming your own.
    useLapTraceStore.setState({
      referenceSource: 'garage61',
      referenceLap: null,
      bestLapTimeSec: 120,
    });

    driveCleanLap(60);

    expect(useLapTraceStore.getState().bestLapTimeSec).toBe(60);
    expect(useLapTraceStore.getState().referenceLap).toBeNull();
  });

  it('still swaps in a new personal best when showing the best lap', () => {
    useLapTraceStore.setState({
      referenceSource: 'best',
      referenceLap: null,
      bestLapTimeSec: 120,
    });

    driveCleanLap(60);

    expect(useLapTraceStore.getState().bestLapTimeSec).toBe(60);
    expect(useLapTraceStore.getState().referenceLap).not.toBeNull();
  });

  it('clears application points when the next lap starts', () => {
    feed({ pct: 0, time: 0 });
    feed({ pct: 0.2, time: 1, brake: 1 });
    expect(activeLap()?.events.brakeOnCount).toBe(1);

    for (let i = 4; i < STEPS; i++) {
      feed({ pct: 0.01 + i * 0.05, time: i + 1 });
    }
    clock = 90;
    feed({ pct: 0.01, time: clock });

    expect(activeLap()?.events.brakeOnCount).toBe(0);
    expect(activeLap()?.events.brakeIsOn).toBe(false);
  });

  it('resets everything, keeping no lap resident', () => {
    driveCleanLap(90);
    useLapTraceStore.getState().reset();

    const state = useLapTraceStore.getState();
    expect(state.activeLap).toBeNull();
    expect(state.referenceLap).toBeNull();
    expect(state.trackLengthM).toBe(0);
    expect(state.trackId).toBeNull();
    expect(state.bestLapTimeSec).toBe(Number.POSITIVE_INFINITY);
  });
});

describe('LapTraceStore ghost carry-over', () => {
  beforeEach(async () => {
    clock = 0;
    useLapTraceStore.getState().reset();
    await useLapTraceStore
      .getState()
      .initialize(undefined, 1, 'Grand Prix', 'testcar', TRACK_LENGTH_M);
  });

  const carryOver = () => useLapTraceStore.getState().activeLap?.carryOver;

  it('has nothing to carry before the first crossing', () => {
    feed({ pct: 0, time: 0 });
    feed({ pct: 0.3, time: 6 });

    expect(carryOver()?.length).toBe(0);
  });

  it('keeps the end of the lap just finished when the line is crossed', () => {
    driveLapAndCross(90);

    const tail = carryOver();
    // The finished lap ran to 96 m of this 100 m track; that is the road
    // immediately behind the car now, and it has to survive the rewind.
    expect(tail?.length).toBeGreaterThan(1);
    expect(tail?.lastDistanceM()).toBeCloseTo(96, 5);
  });

  it('keeps the carry-over independent of the lap now being recorded', () => {
    driveLapAndCross(90);
    const tailLength = carryOver()?.length;

    // Drive well into the new lap: its own buffer fills from zero again.
    feed({ pct: 0.2, time: clock + 5 });
    feed({ pct: 0.4, time: clock + 10 });

    expect(carryOver()?.length).toBe(tailLength);
    expect(carryOver()?.lastDistanceM()).toBeCloseTo(96, 5);
    expect(useLapTraceStore.getState().activeLap?.samples.lastDistanceM()).toBe(
      40
    );
  });

  it('replaces the carry-over at each crossing', () => {
    driveLapAndCross(90);
    driveLapAndCross(85);

    expect(carryOver()?.lastDistanceM()).toBeCloseTo(96, 5);
    expect(carryOver()?.length).toBeGreaterThan(1);
  });

  it('drops the carry-over when the car is teleported', () => {
    driveLapAndCross(90);
    expect(carryOver()?.length).toBeGreaterThan(1);

    // An Active Reset drops the car somewhere it did not drive to. The road
    // behind it was never driven into, so keeping the previous lap's tail
    // would draw a stretch of trace the car was never on.
    const frameSec = 1 / 60;
    feed({ pct: 0.3, time: clock + 6 });
    feed({ pct: 0.6, time: clock + 12 });
    feed({ pct: 0.2, time: clock + 12 + frameSec });

    expect(carryOver()?.length).toBe(0);
  });

  it('drops the carry-over when the session restarts mid-lap', () => {
    driveLapAndCross(90);
    expect(carryOver()?.length).toBeGreaterThan(1);

    useLapTraceStore.getState().reset();
    expect(carryOver()).toBeUndefined();
  });
});

describe('LapTraceStore best-lap promotion', () => {
  beforeEach(() => {
    clock = 0;
    useLapTraceStore.getState().reset();
  });

  const initWith = async (bridge: ReturnType<typeof makeBridge>) =>
    useLapTraceStore
      .getState()
      .initialize(bridge, 1, 'Grand Prix', 'testcar', TRACK_LENGTH_M);

  it('promotes once the stored best has been read', async () => {
    const bridge = makeBridge(null);
    await initWith(bridge);

    driveCleanLap(90);

    expect(useLapTraceStore.getState().bestLapTimeSec).toBe(90);
  });

  it('will not promote before the stored best is known', async () => {
    const bridge = makeBridge(null);
    // Initialize without awaiting: the read is still in flight, exactly as it
    // is for the first moments of a session.
    void initWith(bridge);

    driveCleanLap(90);

    // A lap finishing in that window would otherwise beat the infinite
    // starting threshold and overwrite a genuinely faster stored lap.
    expect(useLapTraceStore.getState().bestLapTimeSec).toBe(
      Number.POSITIVE_INFINITY
    );
  });

  it('will not promote when the stored best could not be read', async () => {
    const bridge = makeBridge(null);
    bridge.getLapTrace.mockRejectedValue(new Error('disk gone'));
    await initWith(bridge);

    driveCleanLap(90);

    // A best that cannot be read is not a best that can be beaten.
    expect(useLapTraceStore.getState().bestLapTimeSec).toBe(
      Number.POSITIVE_INFINITY
    );
  });

  /**
   * Frames of one clean lap, ending just before the crossing frame. The
   * throttle value tags the lap, so a promoted record can be traced back to
   * the lap that drove it.
   */
  const driveToTheLine = (
    lapTimeSec: number,
    incidents = 0,
    throttle = 1,
    lastLapTime = 0
  ) => {
    feed({ pct: 0, time: clock, incidents, throttle, lastLapTime });
    const step = lapTimeSec / (STEPS + 1);
    for (let i = 0; i < STEPS; i++) {
      feed({
        pct: 0.01 + i * 0.05,
        time: clock + step * (i + 1),
        incidents,
        throttle,
        lastLapTime,
      });
    }
    clock += lapTimeSec;
  };

  it('times a lap whose official time arrives on the crossing frame', async () => {
    const bridge = makeBridge(null);
    await initWith(bridge);

    driveToTheLine(88);
    // iRacing can publish the finished lap's time in the very frame the line
    // is crossed. Taking that as the baseline would leave the lap waiting for
    // a change only the next lap's time could bring.
    feed({ pct: 0.01, time: clock, lastLapTime: 88, lapCompleted: 1 });
    feed({ pct: 0.02, time: clock + 0.1, lastLapTime: 88, lapCompleted: 1 });

    expect(useLapTraceStore.getState().bestLapTimeSec).toBe(88);
  });

  it('does not promote a lap that picked up an incident on the crossing frame', async () => {
    const bridge = makeBridge(null);
    await initWith(bridge);

    driveToTheLine(90);
    // The incident lands on the crossing frame itself, before the per-frame
    // cleanliness check for the finishing lap has seen it.
    feed({ pct: 0.01, time: clock, incidents: 1, lapCompleted: 1 });
    feed({ pct: 0.02, time: clock + 0.1, lastLapTime: 90, incidents: 1 });

    expect(useLapTraceStore.getState().bestLapTimeSec).toBe(
      Number.POSITIVE_INFINITY
    );
  });

  it('does not promote a lap the sim voids on the crossing frame', async () => {
    const bridge = makeBridge(null);
    await initWith(bridge);

    driveToTheLine(90);
    // LMU's flag comes on at the line: it is the finishing lap's verdict.
    feed({ pct: 0.01, time: clock, simInvalid: true, lapCompleted: 1 });
    expect(useLapTraceStore.getState().pendingBest).toBeNull();
    // And the lap starting on that frame is not charged with it.
    expect(activeLap()?.invalidReason).toBeNull();

    feed({
      pct: 0.02,
      time: clock + 0.1,
      simInvalid: true,
      lastLapTime: 90,
      lapCompleted: 1,
    });
    expect(useLapTraceStore.getState().bestLapTimeSec).toBe(
      Number.POSITIVE_INFINITY
    );
    expect(activeLap()?.invalidReason).toBeNull();
  });

  it('does not promote a lap the sim voids just after the line', async () => {
    const bridge = makeBridge(null);
    await initWith(bridge);

    driveToTheLine(90);
    feed({ pct: 0.01, time: clock, lapCompleted: 1 });
    expect(useLapTraceStore.getState().pendingBest).not.toBeNull();
    // The flag arrives a tick after the line, before the official time. It
    // may describe either lap, so neither is allowed to stand -- the same
    // allowance a late incident gets.
    feed({ pct: 0.015, time: clock + 0.05, simInvalid: true, lapCompleted: 1 });
    feed({
      pct: 0.02,
      time: clock + 0.1,
      simInvalid: true,
      lastLapTime: 90,
      lapCompleted: 1,
    });

    expect(useLapTraceStore.getState().bestLapTimeSec).toBe(
      Number.POSITIVE_INFINITY
    );
    expect(activeLap()?.invalidReason).toBe('sim-invalidated');
  });

  it('does not promote a lap the sim voids on a reset just after the line', async () => {
    const bridge = makeBridge(null);
    await initWith(bridge);

    driveToTheLine(90);
    feed({ pct: 0.01, time: clock, lapCompleted: 1 });
    expect(useLapTraceStore.getState().pendingBest).not.toBeNull();
    // A tow or Active Reset lands with the flag coming on. That frame takes
    // the position-jump path, which must still tell the pending lap.
    feed({ pct: 0.7, time: clock + 0.05, simInvalid: true, lapCompleted: 1 });
    feed({
      pct: 0.7,
      time: clock + 0.1,
      simInvalid: true,
      lastLapTime: 90,
      lapCompleted: 1,
    });

    expect(useLapTraceStore.getState().bestLapTimeSec).toBe(
      Number.POSITIVE_INFINITY
    );
  });

  it('does not charge the next lap with a flag still showing the last one', async () => {
    const bridge = makeBridge(null);
    await initWith(bridge);

    // Lap 1 is voided early, and the flag stays on through the line and the
    // first frames of lap 2 before LMU clears it.
    feed({ pct: 0, time: clock });
    const step = 90 / (STEPS + 1);
    for (let i = 0; i < STEPS; i++) {
      feed({
        pct: 0.01 + i * 0.05,
        time: clock + step * (i + 1),
        simInvalid: i >= 2,
      });
    }
    clock += 90;
    feed({ pct: 0.01, time: clock, simInvalid: true, lapCompleted: 1 });
    feed({
      pct: 0.02,
      time: clock + 0.1,
      simInvalid: true,
      lastLapTime: 90,
      lapCompleted: 1,
    });
    feed({ pct: 0.02, time: clock + 0.15, lastLapTime: 90, lapCompleted: 1 });
    expect(activeLap()?.invalidReason).toBeNull();
    clock += 0.2;

    // Lap 2 is clean, and is recorded.
    driveToTheLine(88, 0, 1, 90);
    feed({ pct: 0.01, time: clock, lastLapTime: 90, lapCompleted: 2 });
    feed({ pct: 0.02, time: clock + 0.1, lastLapTime: 88, lapCompleted: 2 });

    expect(useLapTraceStore.getState().bestLapTimeSec).toBe(88);
  });

  it('never gives a pending lap the next lap time to arrive', async () => {
    const bridge = makeBridge(null);
    await initWith(bridge);

    // Lap 1 finishes, and LapLastLapTime does not move: its official time is
    // never published (it reads 90 before and after the line).
    driveToTheLine(90, 0, 0.25, 90);
    feed({ pct: 0.01, time: clock, lastLapTime: 90, lapCompleted: 1 });
    feed({ pct: 0.02, time: clock + 0.1, lastLapTime: 90, lapCompleted: 1 });
    expect(useLapTraceStore.getState().pendingBest).not.toBeNull();
    // Past the two frames above, so lap 2's clock keeps moving forwards.
    clock += 0.2;

    // Lap 2 finishes, and its time arrives on the crossing frame. Lap 1 is
    // still waiting, and 85 s is not lap 1's time.
    driveToTheLine(85, 0, 0.75, 90);
    feed({ pct: 0.01, time: clock, lastLapTime: 85, lapCompleted: 2 });
    feed({ pct: 0.02, time: clock + 0.1, lastLapTime: 85, lapCompleted: 2 });

    const state = useLapTraceStore.getState();
    expect(state.bestLapTimeSec).toBe(85);
    // The recorded trace must be lap 2's, the lap that actually set 85 s.
    expect(state.referenceLap?.samples.throttle[5]).toBeCloseTo(0.75, 5);
    // Lap 1 is gone, not waiting for a time that can no longer identify it.
    expect(state.pendingBest).toBeNull();
  });

  it('drops a pending lap once a further lap has completed', async () => {
    const bridge = makeBridge(null);
    await initWith(bridge);

    driveToTheLine(90);
    feed({ pct: 0.01, time: clock, lapCompleted: 1 });
    // Telemetry resumes several laps later (the overlay was hidden, the app
    // was paused): this time belongs to a lap that is not the pending one.
    feed({ pct: 0.02, time: clock + 30, lastLapTime: 85, lapCompleted: 4 });

    expect(useLapTraceStore.getState().bestLapTimeSec).toBe(
      Number.POSITIVE_INFINITY
    );
    expect(useLapTraceStore.getState().pendingBest).toBeNull();
  });

  it('promotes again after the driver clears the best', async () => {
    const bridge = makeBridge(null);
    bridge.getLapTrace.mockRejectedValue(new Error('disk gone'));
    await initWith(bridge);

    await useLapTraceStore.getState().clearBestLap(bridge);
    driveCleanLap(95);

    // Clearing tells us the slot is empty, so there is nothing left to guard.
    expect(useLapTraceStore.getState().bestLapTimeSec).toBe(95);
  });
});

describe('LapTraceStore import failures', () => {
  beforeEach(() => {
    useLapTraceStore.getState().reset();
  });

  const failingBridge = (error: unknown) => {
    const bridge = makeBridge();
    bridge.pickAndParseIbtLap.mockRejectedValue(error);
    bridge.pickGarage61Csv.mockRejectedValue(error);
    return bridge;
  };

  it('words a code of the main process, with its values', async () => {
    const bridge = makeBridge();
    bridge.pickAndParseIbtLap.mockResolvedValue({
      error: 'missing-channels',
      values: { channels: 'Speed, Gear' },
    });

    const result = await useLapTraceStore.getState().importIbtLap(bridge);

    expect(result).toEqual({
      ok: false,
      error: {
        key: 'import.ibt.missingChannels',
        values: { channels: 'Speed, Gear' },
      },
    });
    expect(bridge.saveLapTrace).not.toHaveBeenCalled();
  });

  it('reports a CSV file that could not be read', async () => {
    const bridge = makeBridge();
    bridge.pickGarage61Csv.mockResolvedValue({ error: 'csv-unreadable' });

    const result = await useLapTraceStore.getState().importGarage61Lap(bridge);

    expect(result).toMatchObject({
      ok: false,
      error: { key: 'import.garage61.couldNotRead' },
    });
  });

  it('keeps the message of an unexpected failure out of the window', async () => {
    const bridge = failingBridge(
      new Error("Error invoking remote method 'lapTrace:pickAndParseIbt': EIO")
    );

    const result = await useLapTraceStore.getState().importIbtLap(bridge);

    expect(result).toEqual({
      ok: false,
      error: { key: 'reference.ibtImportFailed' },
    });
  });

  it('clears the stored lap so a failed import leaves nothing behind', async () => {
    const bridge = failingBridge(new Error('broken file'));
    useLapTraceStore.setState({
      referenceSource: 'manual',
      referenceLap: {} as never,
    });

    await useLapTraceStore.getState().importIbtLap(bridge);

    // Both slots are global, so a lap kept from an earlier import would be
    // rescaled onto whatever track is loaded and read as the file that just
    // failed, drawn wrong.
    expect(bridge.clearLapTrace).toHaveBeenCalledWith(
      importedLapSlots.manual.trackId,
      importedLapSlots.manual.carPath,
      'manual'
    );
    expect(useLapTraceStore.getState().referenceLap).toBeNull();
    expect(useLapTraceStore.getState().referenceError).toBe(
      importedLapSlots.manual.missingKey
    );
  });

  it('does the same for a failed Garage 61 import', async () => {
    const bridge = failingBridge(new Error('broken file'));
    useLapTraceStore.setState({
      referenceSource: 'garage61',
      referenceLap: {} as never,
    });

    await useLapTraceStore.getState().importGarage61Lap(bridge);

    expect(bridge.clearLapTrace).toHaveBeenCalledWith(
      importedLapSlots.garage61.trackId,
      importedLapSlots.garage61.carPath,
      'garage61'
    );
    expect(useLapTraceStore.getState().referenceLap).toBeNull();
  });

  it('leaves another source on screen untouched', async () => {
    const bridge = failingBridge(new Error('broken file'));
    const showing = {} as never;
    useLapTraceStore.setState({
      referenceSource: 'best',
      referenceLap: showing,
    });

    await useLapTraceStore.getState().importIbtLap(bridge);

    // The stored .ibt still goes, but the personal best on screen stays.
    expect(useLapTraceStore.getState().referenceLap).toBe(showing);
  });
});

describe('LapTraceStore.setReferenceFromSource', () => {
  const storedRecord = (overrides = {}) => {
    const n = STEPS;
    return {
      schemaVersion: 2,
      source: { kind: 'best', label: 'Personal Best', importedAt: 0 },
      trackId: 1,
      trackConfigName: 'Grand Prix',
      carPath: 'testcar',
      trackLengthM: TRACK_LENGTH_M,
      lapTimeSec: 88,
      samples: {
        length: n,
        distanceM: Float32Array.from({ length: n }, (_, i) => i * 5),
        timeSec: Float32Array.from({ length: n }, (_, i) => i * 4.4),
        throttle: new Float32Array(n).fill(1),
        brake: new Float32Array(n),
        speed: new Float32Array(n).fill(40),
        gear: new Float32Array(n).fill(3),
        absActive: new Float32Array(n),
      },
      recordedAt: 0,
      ...overrides,
    };
  };

  beforeEach(() => {
    useLapTraceStore.getState().reset();
  });

  it('loads and hydrates a stored lap', async () => {
    const bridge = makeBridge(storedRecord());
    await useLapTraceStore
      .getState()
      .initialize(bridge, 1, 'Grand Prix', 'testcar', TRACK_LENGTH_M);
    await useLapTraceStore.getState().setReferenceFromSource(bridge, 'best');

    const reference = useLapTraceStore.getState().referenceLap;
    expect(reference?.lapTimeSec).toBe(88);
    expect(reference?.speedMaxMs).toBe(40);
    expect(reference?.events.brakeOnM.length).toBe(0);
  });

  it('rejects a lap recorded on a different track config', async () => {
    const bridge = makeBridge(storedRecord({ trackConfigName: 'Reverse' }));
    await useLapTraceStore
      .getState()
      .initialize(bridge, 1, 'Grand Prix', 'testcar', TRACK_LENGTH_M);
    await useLapTraceStore.getState().setReferenceFromSource(bridge, 'best');

    expect(useLapTraceStore.getState().referenceLap).toBeNull();
  });

  it('rejects a lap from another schema version', async () => {
    const bridge = makeBridge(storedRecord({ schemaVersion: 1 }));
    await useLapTraceStore
      .getState()
      .initialize(bridge, 1, 'Grand Prix', 'testcar', TRACK_LENGTH_M);
    await useLapTraceStore.getState().setReferenceFromSource(bridge, 'best');

    const state = useLapTraceStore.getState();
    expect(state.referenceLap).toBeNull();
    expect(state.referenceError).toBeNull();
    // Nor does it seed the promotion threshold.
    expect(state.bestLapTimeSec).toBe(Number.POSITIVE_INFINITY);
  });

  it('rescales a lap saved with a slightly different track length', async () => {
    const bridge = makeBridge(storedRecord({ trackLengthM: 101 }));
    await useLapTraceStore
      .getState()
      .initialize(bridge, 1, 'Grand Prix', 'testcar', TRACK_LENGTH_M);
    await useLapTraceStore.getState().setReferenceFromSource(bridge, 'best');

    const reference = useLapTraceStore.getState().referenceLap;
    expect(reference?.trackLengthM).toBe(TRACK_LENGTH_M);
    const last = STEPS - 1;
    expect(reference?.samples.distanceM[last]).toBeCloseTo(
      (last * 5 * 100) / 101,
      3
    );
    expect(reference?.samples.timeSec[last]).toBeCloseTo(last * 4.4, 3);
  });

  it('prompts to import an .ibt lap when the manual source has none stored', async () => {
    const bridge = makeBridge(null);
    await useLapTraceStore
      .getState()
      .initialize(bridge, 1, 'Grand Prix', 'testcar', TRACK_LENGTH_M);
    await useLapTraceStore.getState().setReferenceFromSource(bridge, 'manual');

    const state = useLapTraceStore.getState();
    expect(state.referenceLap).toBeNull();
    expect(state.referenceError).toBe(importedLapSlots.manual.missingKey);
  });

  it('leaves no error for a best lap that simply has not been driven', async () => {
    const bridge = makeBridge(null);
    await useLapTraceStore
      .getState()
      .initialize(bridge, 1, 'Grand Prix', 'testcar', TRACK_LENGTH_M);
    await useLapTraceStore.getState().setReferenceFromSource(bridge, 'best');

    const state = useLapTraceStore.getState();
    expect(state.referenceLap).toBeNull();
    expect(state.referenceError).toBeNull();
  });

  it('seeds the promotion threshold from the stored best', async () => {
    const bridge = makeBridge(storedRecord());
    await useLapTraceStore
      .getState()
      .initialize(bridge, 1, 'Grand Prix', 'testcar', TRACK_LENGTH_M);
    expect(useLapTraceStore.getState().bestLapTimeSec).toBe(88);
  });

  it('looks up garage61 via the sentinel key, not the live session', async () => {
    const bridge = makeBridge(
      storedRecord({
        source: { kind: 'garage61', label: 'Imported', importedAt: 0 },
      })
    );
    await useLapTraceStore
      .getState()
      .initialize(bridge, 1, 'Grand Prix', 'testcar', TRACK_LENGTH_M);
    await useLapTraceStore
      .getState()
      .setReferenceFromSource(bridge, 'garage61');

    expect(bridge.getLapTrace).toHaveBeenCalledWith(
      importedLapSlots.garage61.trackId,
      importedLapSlots.garage61.carPath,
      'garage61'
    );
    expect(useLapTraceStore.getState().referenceLap?.source.label).toBe(
      'Imported'
    );
  });

  it('resolves garage61 even before a session has ever initialized the store', async () => {
    const bridge = makeBridge(
      storedRecord({
        source: { kind: 'garage61', label: 'Imported', importedAt: 0 },
      })
    );
    await useLapTraceStore
      .getState()
      .setReferenceFromSource(bridge, 'garage61');

    expect(useLapTraceStore.getState().referenceLap?.source.label).toBe(
      'Imported'
    );
  });

  it('reports that nothing has been imported yet for garage61', async () => {
    const bridge = makeBridge(null);
    await useLapTraceStore
      .getState()
      .setReferenceFromSource(bridge, 'garage61');

    const state = useLapTraceStore.getState();
    expect(state.referenceLap).toBeNull();
    expect(state.referenceError).toBe(importedLapSlots.garage61.missingKey);
  });
});

describe('LapTraceStore stale async results', () => {
  /** A bridge whose getLapTrace resolves only when the test says so. */
  const makeDeferredBridge = () => {
    const pending: ((value: unknown) => void)[] = [];
    const bridge = makeBridge();
    bridge.getLapTrace = vi.fn(
      (_trackId: number, _carPath: string, kind: string) =>
        kind === 'optimal'
          ? Promise.resolve(null)
          : new Promise((resolve) => pending.push(resolve))
    );
    return { bridge, pending };
  };

  const storedBest = (lapTimeSec: number, overrides = {}) => ({
    schemaVersion: 2,
    source: { kind: 'best', label: 'Personal Best', importedAt: 0 },
    trackId: 1,
    trackConfigName: 'Grand Prix',
    carPath: 'testcar',
    trackLengthM: TRACK_LENGTH_M,
    lapTimeSec,
    samples: {
      length: STEPS,
      distanceM: Float32Array.from({ length: STEPS }, (_, i) => i * 5),
      timeSec: Float32Array.from({ length: STEPS }, (_, i) => i * 4.4),
      throttle: new Float32Array(STEPS).fill(1),
      brake: new Float32Array(STEPS),
      speed: new Float32Array(STEPS).fill(40),
      gear: new Float32Array(STEPS).fill(3),
      absActive: new Float32Array(STEPS),
    },
    recordedAt: 0,
    ...overrides,
  });

  beforeEach(() => {
    useLapTraceStore.getState().reset();
  });

  it('drops an initialize result that lands after a newer session started', async () => {
    const { bridge, pending } = makeDeferredBridge();
    const first = useLapTraceStore
      .getState()
      .initialize(bridge, 1, 'Grand Prix', 'testcar', TRACK_LENGTH_M);
    const second = useLapTraceStore
      .getState()
      .initialize(bridge, 2, 'Oval', 'othercar', TRACK_LENGTH_M);

    // The second session's read answers first; the first session's answers last.
    pending[1](null);
    pending[0](storedBest(70));
    await Promise.all([first, second]);

    const state = useLapTraceStore.getState();
    expect(state.trackId).toBe(2);
    // The old session's stored best must not seed the new session's threshold.
    expect(state.bestLapTimeSec).toBe(Number.POSITIVE_INFINITY);
  });

  it('marks the session loaded only for the session that is current', async () => {
    const { bridge, pending } = makeDeferredBridge();
    const first = useLapTraceStore
      .getState()
      .initialize(bridge, 1, 'Grand Prix', 'testcar', TRACK_LENGTH_M);
    const second = useLapTraceStore
      .getState()
      .initialize(bridge, 2, 'Oval', 'othercar', TRACK_LENGTH_M);

    pending[0](storedBest(70));
    await first;
    // The newer session is still waiting on its own read, so promotion stays
    // blocked rather than being unblocked by the older one.
    expect(useLapTraceStore.getState().bestLapLoaded).toBe(false);

    pending[1](null);
    await second;
    expect(useLapTraceStore.getState().bestLapLoaded).toBe(true);
  });

  it('drops a reference read that lands after the source changed', async () => {
    const { bridge, pending } = makeDeferredBridge();
    const init = useLapTraceStore
      .getState()
      .initialize(bridge, 1, 'Grand Prix', 'testcar', TRACK_LENGTH_M);
    pending[0](null);
    await init;
    pending.length = 0;

    const best = useLapTraceStore
      .getState()
      .setReferenceFromSource(bridge, 'best');
    const garage61 = useLapTraceStore
      .getState()
      .setReferenceFromSource(bridge, 'garage61');

    // The newer garage61 read resolves first, the older 'best' read last.
    pending[1](null);
    pending[0](storedBest(88));
    await Promise.all([best, garage61]);

    const state = useLapTraceStore.getState();
    expect(state.referenceSource).toBe('garage61');
    expect(state.referenceLap).toBeNull();
    expect(state.referenceError).toBe(importedLapSlots.garage61.missingKey);
  });
});

describe('LapTraceStore.importGarage61Lap', () => {
  beforeEach(() => {
    useLapTraceStore.getState().reset();
  });

  it('saves the parsed record under the sentinel key', async () => {
    const bridge = makeBridge(null, {
      fileName: sampleGarage61FileName,
      csvText: sampleGarage61Csv,
    });

    const result = await useLapTraceStore.getState().importGarage61Lap(bridge);

    expect(result).toEqual({
      ok: true,
      label: 'Test Driver - Test Car - Test Track (Full)',
      // Reported so Settings can show it on its own row, as .ibt already does.
      lapTimeSec: 60.895,
      driver: 'Test Driver',
      car: 'Test Car',
      track: 'Test Track (Full)',
    });
    expect(bridge.saveLapTrace).toHaveBeenCalledWith(
      importedLapSlots.garage61.trackId,
      importedLapSlots.garage61.carPath,
      'garage61',
      expect.objectContaining({
        schemaVersion: 2,
        source: expect.objectContaining({ kind: 'garage61' }),
      })
    );
  });

  it('reports a cancelled picker without saving anything', async () => {
    const bridge = makeBridge(null, null);

    const result = await useLapTraceStore.getState().importGarage61Lap(bridge);

    expect(result).toEqual({ ok: 'cancelled' });
    expect(bridge.saveLapTrace).not.toHaveBeenCalled();
  });

  it('surfaces a parse failure without saving anything', async () => {
    const bridge = makeBridge(null, {
      fileName: 'lap.csv',
      csvText: 'Speed\n1\n',
    });

    const result = await useLapTraceStore.getState().importGarage61Lap(bridge);

    expect(result.ok).toBe(false);
    expect(bridge.saveLapTrace).not.toHaveBeenCalled();
  });

  it('refreshes the visible reference immediately when garage61 is already selected', async () => {
    const bridge = makeBridge(null, {
      fileName: sampleGarage61FileName,
      csvText: sampleGarage61Csv,
    });
    await useLapTraceStore
      .getState()
      .setReferenceFromSource(bridge, 'garage61');

    await useLapTraceStore.getState().importGarage61Lap(bridge);

    const state = useLapTraceStore.getState();
    expect(state.referenceLap?.source.kind).toBe('garage61');
    expect(state.referenceError).toBeNull();
  });
});

describe('LapTraceStore.importIbtLap', () => {
  /**
   * A bridge backed by a real key/value map, so a save is visible to the next
   * read. The overlay reloads from disk after Settings imports, and a mock that
   * always resolves the same record cannot show whether that works.
   */
  const makeStoringBridge = () => {
    const stored = new Map<string, unknown>();
    const bridge = makeBridge();
    bridge.saveLapTrace.mockImplementation(
      async (
        trackId: number,
        carPath: string,
        kind: string,
        record: unknown
      ) => {
        stored.set(`${trackId}|${carPath}|${kind}`, record);
      }
    );
    bridge.getLapTrace.mockImplementation(
      async (trackId: number, carPath: string, kind: string) =>
        stored.get(`${trackId}|${carPath}|${kind}`) ?? null
    );
    return bridge;
  };

  const importLap = async (
    bridge: ReturnType<typeof makeStoringBridge>,
    fileName: string,
    lapTimeSec: number
  ) => {
    bridge.pickAndParseIbtLap.mockResolvedValue(
      makeIbtResult(fileName, lapTimeSec)
    );
    return useLapTraceStore.getState().importIbtLap(bridge);
  };

  beforeEach(async () => {
    useLapTraceStore.getState().reset();
    await useLapTraceStore
      .getState()
      .initialize(undefined, 1, 'Grand Prix', 'testcar', TRACK_LENGTH_M);
    useLapTraceStore.setState({ referenceSource: 'manual' });
  });

  it('replaces the on-screen reference when a second file is imported', async () => {
    const bridge = makeStoringBridge();

    await importLap(bridge, 'first.ibt', 90);
    expect(useLapTraceStore.getState().referenceLap?.source.ref).toBe(
      'first.ibt'
    );
    expect(useLapTraceStore.getState().referenceLap?.lapTimeSec).toBe(90);

    await importLap(bridge, 'second.ibt', 84);

    const reference = useLapTraceStore.getState().referenceLap;
    expect(reference?.source.ref).toBe('second.ibt');
    expect(reference?.lapTimeSec).toBe(84);
    // The samples themselves must be the new lap's, not just the label.
    expect(reference?.samples.throttle[0]).toBeCloseTo(0.84, 5);
  });

  it('overwrites the stored lap so a reload sees the second import', async () => {
    const bridge = makeStoringBridge();

    await importLap(bridge, 'first.ibt', 90);
    await importLap(bridge, 'second.ibt', 84);

    // What the overlay does when Settings tells it a reference changed.
    await useLapTraceStore.getState().setReferenceFromSource(bridge, 'manual');

    const reference = useLapTraceStore.getState().referenceLap;
    expect(reference?.source.ref).toBe('second.ibt');
    expect(reference?.lapTimeSec).toBe(84);
  });

  it('tells the other window to reload after every import', async () => {
    const bridge = makeStoringBridge();

    await importLap(bridge, 'first.ibt', 90);
    await importLap(bridge, 'second.ibt', 84);

    expect(bridge.notifyReferenceUpdated).toHaveBeenCalledTimes(2);
  });

  it('shows a lap driven on another track and car', async () => {
    const bridge = makeStoringBridge();
    await importLap(bridge, 'first.ibt', 90);

    // Same picker flow, but the file's own session identity is elsewhere.
    bridge.pickAndParseIbtLap.mockResolvedValue({
      ...makeIbtResult('other-track.ibt', 70),
      trackId: 2,
      carPath: 'othercar',
    });
    const result = await useLapTraceStore.getState().importIbtLap(bridge);

    // One global slot, not one per circuit, so the file the driver just
    // picked is the one on screen wherever they happen to be.
    expect(result).toMatchObject({ ok: true, fileName: 'other-track.ibt' });
    expect(bridge.saveLapTrace).toHaveBeenLastCalledWith(
      importedLapSlots.manual.trackId,
      importedLapSlots.manual.carPath,
      'manual',
      expect.anything()
    );

    await useLapTraceStore.getState().setReferenceFromSource(bridge, 'manual');
    expect(useLapTraceStore.getState().referenceLap?.source.ref).toBe(
      'other-track.ibt'
    );
  });

  it('loads an imported lap with no session of its own', async () => {
    const bridge = makeStoringBridge();
    await importLap(bridge, 'first.ibt', 90);

    // Settings has no live track or car; the slot has to be reachable anyway.
    useLapTraceStore.getState().reset();
    await useLapTraceStore.getState().setReferenceFromSource(bridge, 'manual');

    expect(useLapTraceStore.getState().referenceLap?.source.ref).toBe(
      'first.ibt'
    );
  });

  it('leaves the reference alone while another source is selected', async () => {
    const bridge = makeStoringBridge();
    useLapTraceStore.setState({ referenceSource: 'best' });

    await importLap(bridge, 'first.ibt', 90);

    expect(useLapTraceStore.getState().referenceLap).toBeNull();
    expect(bridge.notifyReferenceUpdated).toHaveBeenCalledTimes(1);
  });
});

describe('LapTraceStore session best', () => {
  const sessionRecord = (lapTimeSec: number, driver: string) => {
    const n = STEPS;
    return {
      schemaVersion: 2,
      source: {
        kind: 'session',
        label: 'Session Best',
        importedAt: 0,
        driver,
      },
      trackId: 1,
      trackConfigName: 'Grand Prix',
      carPath: 'othercar',
      trackLengthM: TRACK_LENGTH_M,
      lapTimeSec,
      samples: {
        length: n,
        distanceM: Float32Array.from({ length: n }, (_, i) => i * 5),
        timeSec: Float32Array.from({ length: n }, (_, i) => i * 4.4),
        throttle: new Float32Array(n).fill(1),
        brake: new Float32Array(n),
        speed: new Float32Array(n).fill(40),
        gear: new Float32Array(n).fill(3),
        absActive: new Float32Array(n),
      },
      recordedAt: 0,
    };
  };
  const best = (lapTimeSec: number, driverName: string) => ({
    carIdx: 3,
    driverName,
    lapTimeSec,
    restored: false,
  });

  const setup = async (current: unknown = null) => {
    useLapTraceStore.getState().reset();
    clock = 0;
    const bridge = makeBridge();
    bridge.getSessionBestLap.mockResolvedValue(current);
    await useLapTraceStore
      .getState()
      .initialize(bridge, 1, 'Grand Prix', 'testcar', TRACK_LENGTH_M);
    await useLapTraceStore.getState().setReferenceFromSource(bridge, 'session');
    return bridge;
  };

  beforeEach(() => {
    vi.useRealTimers();
  });

  it('waits for a lap when nobody has set one', async () => {
    await setup();
    const state = useLapTraceStore.getState();
    expect(state.referenceSource).toBe('session');
    expect(state.referenceLap).toBeNull();
    expect(state.referenceError).toBe('reference.waitingForCleanLap');
  });

  it('shows the first session best at once, with a notice', async () => {
    const bridge = await setup();
    bridge.getSessionBestLap.mockResolvedValue(sessionRecord(80, 'Alice'));

    await useLapTraceStore
      .getState()
      .receiveSessionBest(bridge, best(80, 'Alice'), true);

    const state = useLapTraceStore.getState();
    expect(state.referenceLap?.lapTimeSec).toBe(80);
    expect(state.referenceLap?.source.driver).toBe('Alice');
    expect(state.sessionBestNotice).toMatchObject({ driverName: 'Alice' });
  });

  it('holds a faster lap until the driver starts a new lap', async () => {
    const bridge = await setup(sessionRecord(80, 'Alice'));
    feed({ pct: 0.5, time: 0 });
    feed({ pct: 0.55, time: 0.5 });
    bridge.getSessionBestLap.mockResolvedValue(sessionRecord(79, 'Bruno'));

    await useLapTraceStore
      .getState()
      .receiveSessionBest(bridge, best(79, 'Bruno'), true);

    expect(useLapTraceStore.getState().referenceLap?.lapTimeSec).toBe(80);
    expect(useLapTraceStore.getState().pendingReference?.lapTimeSec).toBe(79);

    feed({ pct: 0.6, time: 1 });
    expect(useLapTraceStore.getState().referenceLap?.lapTimeSec).toBe(80);

    feed({ pct: 0.97, time: 4 });
    feed({ pct: 0.01, time: 4.5 });
    expect(useLapTraceStore.getState().referenceLap?.lapTimeSec).toBe(79);
    expect(useLapTraceStore.getState().pendingReference).toBeNull();
  });

  it('swaps the driver own new best in at once mid-lap', async () => {
    const bridge = await setup(sessionRecord(80, 'Alice'));
    feed({ pct: 0.5, time: 0 });
    feed({ pct: 0.55, time: 0.5 });
    bridge.getSessionBestLap.mockResolvedValue(sessionRecord(79, 'Me'));

    await useLapTraceStore
      .getState()
      .receiveSessionBest(bridge, best(79, 'Me'), true, true);

    expect(useLapTraceStore.getState().referenceLap?.lapTimeSec).toBe(79);
    expect(useLapTraceStore.getState().pendingReference).toBeNull();
  });

  it('swaps a new best in at once within a second of the line', async () => {
    const bridge = await setup(sessionRecord(80, 'Alice'));
    feed({ pct: 0.97, time: 0 });
    feed({ pct: 0.01, time: 0.5 });
    feed({ pct: 0.02, time: 1.2 });
    bridge.getSessionBestLap.mockResolvedValue(sessionRecord(79, 'Bruno'));

    await useLapTraceStore
      .getState()
      .receiveSessionBest(bridge, best(79, 'Bruno'), true);

    expect(useLapTraceStore.getState().referenceLap?.lapTimeSec).toBe(79);
    expect(useLapTraceStore.getState().pendingReference).toBeNull();
  });

  it('holds a new best that arrives over a second after the line', async () => {
    const bridge = await setup(sessionRecord(80, 'Alice'));
    feed({ pct: 0.97, time: 0 });
    feed({ pct: 0.01, time: 0.5 });
    feed({ pct: 0.03, time: 1.6 });
    bridge.getSessionBestLap.mockResolvedValue(sessionRecord(79, 'Bruno'));

    await useLapTraceStore
      .getState()
      .receiveSessionBest(bridge, best(79, 'Bruno'), true);

    expect(useLapTraceStore.getState().referenceLap?.lapTimeSec).toBe(80);
    expect(useLapTraceStore.getState().pendingReference?.lapTimeSec).toBe(79);
  });

  it('keeps holding a faster lap through an on-track position jump', async () => {
    const bridge = await setup(sessionRecord(80, 'Alice'));
    feed({ pct: 0.5, time: 0 });
    feed({ pct: 0.55, time: 0.5 });
    bridge.getSessionBestLap.mockResolvedValue(sessionRecord(79, 'Bruno'));
    await useLapTraceStore
      .getState()
      .receiveSessionBest(bridge, best(79, 'Bruno'), true);

    feed({ pct: 0.2, time: 0.6 });

    expect(useLapTraceStore.getState().referenceLap?.lapTimeSec).toBe(80);
    expect(useLapTraceStore.getState().pendingReference?.lapTimeSec).toBe(79);

    feed({ pct: 0.6, time: 1.6 });
    feed({ pct: 0.97, time: 4 });
    feed({ pct: 0.01, time: 4.5 });
    expect(useLapTraceStore.getState().referenceLap?.lapTimeSec).toBe(79);
  });

  it('applies a session best that arrives while the stored one loads', async () => {
    useLapTraceStore.getState().reset();
    const bridge = makeBridge();
    await useLapTraceStore
      .getState()
      .initialize(bridge, 1, 'Grand Prix', 'testcar', TRACK_LENGTH_M);
    let finishLoad: (record: unknown) => void = () => undefined;
    bridge.getSessionBestLap.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishLoad = resolve;
        })
    );
    const selecting = useLapTraceStore
      .getState()
      .setReferenceFromSource(bridge, 'session');

    bridge.getSessionBestLap.mockResolvedValue(sessionRecord(79, 'Bruno'));
    await useLapTraceStore
      .getState()
      .receiveSessionBest(bridge, best(79, 'Bruno'), true);
    finishLoad(sessionRecord(80, 'Alice'));
    await selecting;

    const state = useLapTraceStore.getState();
    expect(state.referenceSource).toBe('session');
    expect(state.referenceLap?.lapTimeSec).toBe(79);
    expect(state.sessionBestNotice).toMatchObject({ driverName: 'Bruno' });
  });

  it('swaps a held lap in while the car is off track', async () => {
    const bridge = await setup(sessionRecord(80, 'Alice'));
    feed({ pct: 0.5, time: 0 });
    bridge.getSessionBestLap.mockResolvedValue(sessionRecord(79, 'Bruno'));
    await useLapTraceStore
      .getState()
      .receiveSessionBest(bridge, best(79, 'Bruno'), true);

    feed({ pct: 0.5, time: 1, onTrack: false });

    expect(useLapTraceStore.getState().referenceLap?.lapTimeSec).toBe(79);
  });

  it('does not announce what was already there when it subscribes', async () => {
    const bridge = await setup(sessionRecord(80, 'Alice'));

    await useLapTraceStore
      .getState()
      .receiveSessionBest(bridge, best(80, 'Alice'), false);

    expect(useLapTraceStore.getState().sessionBestNotice).toBeNull();
  });

  it('clears the notice after a few seconds', async () => {
    const bridge = await setup();
    bridge.getSessionBestLap.mockResolvedValue(sessionRecord(80, 'Alice'));
    vi.useFakeTimers();
    await useLapTraceStore
      .getState()
      .receiveSessionBest(bridge, best(80, 'Alice'), true);
    expect(useLapTraceStore.getState().sessionBestNotice).not.toBeNull();

    vi.advanceTimersByTime(4000);

    expect(useLapTraceStore.getState().sessionBestNotice).toBeNull();
    vi.useRealTimers();
  });

  it('drops the reference when the session best is cleared', async () => {
    const bridge = await setup(sessionRecord(80, 'Alice'));

    await useLapTraceStore.getState().receiveSessionBest(bridge, null, true);

    const state = useLapTraceStore.getState();
    expect(state.referenceLap).toBeNull();
    expect(state.referenceError).toBe('reference.waitingForCleanLap');
  });

  it('drops a lap fetched before the recorder entered this session', async () => {
    const bridge = await setup(sessionRecord(80, 'Alice'));

    await useLapTraceStore.getState().receiveSessionBest(bridge, null, false);

    const state = useLapTraceStore.getState();
    expect(state.referenceLap).toBeNull();
    expect(state.referenceError).toBe('reference.waitingForCleanLap');
  });

  it('shows a faster lap at once while the car is parked', async () => {
    const bridge = await setup(sessionRecord(80, 'Alice'));
    feed({ pct: 0.5, time: 0, onTrack: false });
    bridge.getSessionBestLap.mockResolvedValue(sessionRecord(79, 'Bruno'));

    await useLapTraceStore
      .getState()
      .receiveSessionBest(bridge, best(79, 'Bruno'), true);

    expect(useLapTraceStore.getState().referenceLap?.lapTimeSec).toBe(79);
    expect(useLapTraceStore.getState().pendingReference).toBeNull();
  });

  it('takes the notice down when another source is chosen', async () => {
    const bridge = await setup();
    bridge.getSessionBestLap.mockResolvedValue(sessionRecord(80, 'Alice'));
    await useLapTraceStore
      .getState()
      .receiveSessionBest(bridge, best(80, 'Alice'), true);
    expect(useLapTraceStore.getState().sessionBestNotice).not.toBeNull();

    await useLapTraceStore.getState().setReferenceFromSource(bridge, 'best');

    expect(useLapTraceStore.getState().sessionBestNotice).toBeNull();
  });

  it('ignores session bests while another source is chosen', async () => {
    const bridge = makeBridge();
    useLapTraceStore.getState().reset();
    await useLapTraceStore
      .getState()
      .initialize(bridge, 1, 'Grand Prix', 'testcar', TRACK_LENGTH_M);
    await useLapTraceStore.getState().setReferenceFromSource(bridge, 'best');
    bridge.getSessionBestLap.mockResolvedValue(sessionRecord(80, 'Alice'));

    await useLapTraceStore
      .getState()
      .receiveSessionBest(bridge, best(80, 'Alice'), true);

    expect(useLapTraceStore.getState().referenceLap).toBeNull();
    expect(bridge.getSessionBestLap).not.toHaveBeenCalled();
  });

  it('reports that a browser source cannot show it', async () => {
    useLapTraceStore.getState().reset();
    await useLapTraceStore
      .getState()
      .setReferenceFromSource(undefined, 'session');

    expect(useLapTraceStore.getState().referenceError).toBe(
      'reference.sessionBestDesktopOnly'
    );
  });

  it('lets a browser source go back to its own best', async () => {
    useLapTraceStore.getState().reset();
    await useLapTraceStore
      .getState()
      .setReferenceFromSource(undefined, 'session');

    await useLapTraceStore.getState().setReferenceFromSource(undefined, 'best');

    const state = useLapTraceStore.getState();
    expect(state.referenceSource).toBe('best');
    expect(state.referenceError).toBeNull();
  });
});

describe('LapTraceStore optimal lap', () => {
  const SPANS = [
    { startM: 0, endM: 50 },
    { startM: 50, endM: 100 },
  ];
  let time = 1000;
  // Off to leave lap-line work queued, as it is until the next idle frame.
  let runIdleWork = true;

  const feedWith = (
    bridge: ReturnType<typeof makeBridge> | undefined,
    frame: Frame
  ) => {
    useLapTraceStore
      .getState()
      .collectPlayerFrame(
        bridge as unknown as Parameters<
          ReturnType<typeof useLapTraceStore.getState>['collectPlayerFrame']
        >[0],
        sample(frame)
      );
    if (runIdleWork) runPendingLapTraceWork();
  };

  /** One lap from the line, each half of it taking its own time. */
  const driveLap = (
    bridge: ReturnType<typeof makeBridge> | undefined,
    firstHalfSec: number,
    secondHalfSec: number
  ) => {
    for (let d = 1; d < 100; d += 5) {
      const at =
        d <= 50
          ? (firstHalfSec * d) / 50
          : firstHalfSec + (secondHalfSec * (d - 50)) / 50;
      feedWith(bridge, { pct: d / 100, time: time + at });
    }
    time += firstHalfSec + secondHalfSec;
  };

  /** Over the line and on for a second, long enough to confirm the last half. */
  const crossAndSettle = (
    bridge: ReturnType<typeof makeBridge> | undefined
  ) => {
    for (let d = 1; d <= 6; d += 1) {
      feedWith(bridge, { pct: d / 100, time: time + d * 0.2 });
    }
  };

  const optimalSaves = (bridge: ReturnType<typeof makeBridge>) =>
    bridge.saveLapTrace.mock.calls.filter(([, , kind]) => kind === 'optimal');

  const start = async (stored: unknown = null) => {
    const bridge = makeBridge();
    bridge.getLapTrace.mockImplementation(
      async (_trackId: number, _carPath: string, kind: string) =>
        kind === 'optimal' ? stored : null
    );
    const store = useLapTraceStore.getState();
    await store.initialize(
      bridge as never,
      1,
      'Grand Prix',
      'testcar',
      TRACK_LENGTH_M
    );
    await Promise.resolve();
    useLapTraceStore.getState().setOptimalSegments(SPANS);
    await useLapTraceStore
      .getState()
      .setReferenceFromSource(bridge as never, 'optimal');
    return bridge;
  };

  beforeEach(() => {
    useLapTraceStore.getState().reset();
    time = 1000;
    runIdleWork = true;
  });

  /** Two laps, the second improving the optimal; its build left queued. */
  const queueOptimalBuild = async () => {
    const bridge = await start();
    driveLap(bridge, 8, 8);
    runIdleWork = false;
    driveLap(bridge, 5, 5);
    crossAndSettle(bridge);
    expect(optimalSaves(bridge)).toHaveLength(0);
    return bridge;
  };

  it('drops a queued optimal lap when it is cleared before it is built', async () => {
    const bridge = await queueOptimalBuild();

    await useLapTraceStore.getState().clearOptimalLap(bridge as never);
    runPendingLapTraceWork();

    expect(optimalSaves(bridge)).toHaveLength(0);
    expect(useLapTraceStore.getState().referenceLap).toBeNull();
  });

  it('builds and saves a queued optimal lap before another session starts', async () => {
    const bridge = await queueOptimalBuild();

    await useLapTraceStore
      .getState()
      .initialize(bridge as never, 2, 'Oval', 'othercar', TRACK_LENGTH_M);

    expect(optimalSaves(bridge)).toHaveLength(1);
    expect(optimalSaves(bridge)[0].slice(0, 2)).toEqual([1, 'testcar']);
  });

  it('does not save a queued optimal lap once another window took over saving', async () => {
    const bridge = await queueOptimalBuild();

    useLapTraceStore.getState().cancelOptimalReload();
    runPendingLapTraceWork();

    expect(optimalSaves(bridge)).toHaveLength(0);
  });

  it('builds and saves a queued optimal lap when the page is hidden', async () => {
    const bridge = await queueOptimalBuild();

    window.dispatchEvent(new Event('pagehide'));

    expect(optimalSaves(bridge)).toHaveLength(1);
  });

  it('shows and stores the optimal lap once a whole lap of segments is known', async () => {
    const bridge = await start();
    driveLap(bridge, 8, 8);
    driveLap(bridge, 5, 5);
    crossAndSettle(bridge);

    const reference = useLapTraceStore.getState().referenceLap;
    expect(reference?.source.kind).toBe('optimal');
    expect(reference?.lapTimeSec).toBeCloseTo(10, 0);
    expect(optimalSaves(bridge)).toHaveLength(1);
    expect(optimalSaves(bridge)[0].slice(0, 2)).toEqual([1, 'testcar']);
  });

  it('keeps the faster half from each lap', async () => {
    const bridge = await start();
    driveLap(bridge, 8, 8);
    driveLap(bridge, 5, 7);
    driveLap(bridge, 6, 4);
    crossAndSettle(bridge);

    expect(useLapTraceStore.getState().referenceLap?.lapTimeSec).toBeCloseTo(
      9,
      0
    );
    expect(optimalSaves(bridge)).toHaveLength(2);
  });

  it('starts from the stored optimal lap and stores only an improvement', async () => {
    const first = await start();
    driveLap(first, 8, 8);
    driveLap(first, 5, 5);
    crossAndSettle(first);
    const stored = optimalSaves(first)[0][3];

    useLapTraceStore.getState().reset();
    time = 1000;
    const bridge = await start(stored);
    driveLap(bridge, 8, 8);
    driveLap(bridge, 6, 6);
    crossAndSettle(bridge);

    expect(optimalSaves(bridge)).toHaveLength(0);
    expect(bridge.getLapTrace).toHaveBeenCalledWith(1, 'testcar', 'optimal');
  });

  it('forgets the optimal lap on reset, on screen and on disk', async () => {
    const bridge = await start();
    driveLap(bridge, 8, 8);
    driveLap(bridge, 5, 5);
    crossAndSettle(bridge);

    await useLapTraceStore.getState().clearOptimalLap(bridge as never);

    expect(useLapTraceStore.getState().referenceLap).toBeNull();
    expect(bridge.clearLapTrace).toHaveBeenCalledWith(1, 'testcar', 'optimal');

    driveLap(bridge, 9, 9);
    driveLap(bridge, 9, 9);
    crossAndSettle(bridge);
    expect(useLapTraceStore.getState().referenceLap?.lapTimeSec).toBeCloseTo(
      18,
      0
    );
  });

  it('does not bring back an optimal lap read before a reset', async () => {
    const first = await start();
    driveLap(first, 8, 8);
    driveLap(first, 5, 5);
    crossAndSettle(first);
    const stored = optimalSaves(first)[0][3];
    useLapTraceStore.getState().reset();
    time = 1000;

    const deliveries: ((value: unknown) => void)[] = [];
    const bridge = makeBridge();
    bridge.getLapTrace.mockImplementation(
      (_trackId: number, _carPath: string, kind: string) =>
        kind === 'optimal'
          ? new Promise((resolve) => deliveries.push(resolve))
          : Promise.resolve(null)
    );
    await useLapTraceStore
      .getState()
      .initialize(bridge as never, 1, 'Grand Prix', 'testcar', TRACK_LENGTH_M);
    useLapTraceStore.getState().setOptimalSegments(SPANS);

    await useLapTraceStore.getState().clearOptimalLap(bridge as never);
    for (const deliver of deliveries) deliver(stored);
    await Promise.resolve();
    await Promise.resolve();

    driveLap(bridge, 9, 9);
    driveLap(bridge, 9, 9);
    crossAndSettle(bridge);
    expect(optimalSaves(bridge)).toHaveLength(1);
    expect(optimalSaves(bridge)[0][3].lapTimeSec).toBeCloseTo(18, 0);
  });

  it('saves no optimal lap until the stored one has been read', async () => {
    const first = await start();
    driveLap(first, 5, 5);
    driveLap(first, 5, 5);
    crossAndSettle(first);
    const stored = optimalSaves(first)[0][3];
    useLapTraceStore.getState().reset();
    time = 1000;

    let deliver: (value: unknown) => void = () => undefined;
    const bridge = makeBridge();
    bridge.getLapTrace.mockImplementation(
      (_trackId: number, _carPath: string, kind: string) =>
        kind === 'optimal'
          ? new Promise((resolve) => {
              deliver = resolve;
            })
          : Promise.resolve(null)
    );
    await useLapTraceStore
      .getState()
      .initialize(bridge as never, 1, 'Grand Prix', 'testcar', TRACK_LENGTH_M);
    useLapTraceStore.getState().setOptimalSegments(SPANS);

    driveLap(bridge, 8, 8);
    driveLap(bridge, 8, 8);
    crossAndSettle(bridge);
    expect(optimalSaves(bridge)).toHaveLength(0);

    deliver(stored);
    await Promise.resolve();
    await Promise.resolve();
    driveLap(bridge, 8, 8);
    crossAndSettle(bridge);
    expect(optimalSaves(bridge)).toHaveLength(0);
  });

  it('keeps a newly built optimal lap on screen over an older read', async () => {
    const first = await start();
    driveLap(first, 8, 8);
    driveLap(first, 8, 8);
    crossAndSettle(first);
    const older = optimalSaves(first)[0][3];
    useLapTraceStore.getState().reset();
    time = 1000;

    const bridge = await start();
    let deliver: (value: unknown) => void = () => undefined;
    bridge.getLapTrace.mockImplementation(
      () =>
        new Promise((resolve) => {
          deliver = resolve;
        })
    );
    void useLapTraceStore
      .getState()
      .setReferenceFromSource(bridge as never, 'optimal');

    driveLap(bridge, 5, 5);
    driveLap(bridge, 5, 5);
    crossAndSettle(bridge);
    expect(useLapTraceStore.getState().referenceLap?.lapTimeSec).toBeCloseTo(
      10,
      0
    );

    deliver(older);
    await Promise.resolve();
    await Promise.resolve();
    expect(useLapTraceStore.getState().referenceLap?.lapTimeSec).toBeCloseTo(
      10,
      0
    );
  });

  it('shows the optimal lap built while a switch to it was reading', async () => {
    const first = await start();
    driveLap(first, 8, 8);
    driveLap(first, 8, 8);
    crossAndSettle(first);
    const older = optimalSaves(first)[0][3];
    useLapTraceStore.getState().reset();
    time = 1000;

    const bridge = await start();
    await useLapTraceStore
      .getState()
      .setReferenceFromSource(bridge as never, 'best');
    let deliver: (value: unknown) => void = () => undefined;
    bridge.getLapTrace.mockImplementation(
      () =>
        new Promise((resolve) => {
          deliver = resolve;
        })
    );
    const switching = useLapTraceStore
      .getState()
      .setReferenceFromSource(bridge as never, 'optimal');

    driveLap(bridge, 5, 5);
    driveLap(bridge, 5, 5);
    crossAndSettle(bridge);
    deliver(older);
    await switching;

    const state = useLapTraceStore.getState();
    expect(state.referenceSource).toBe('optimal');
    expect(state.referenceLap?.lapTimeSec).toBeCloseTo(10, 0);
  });

  it('keeps a segment waiting to be confirmed across a frame with no clock', async () => {
    const bridge = await start();
    driveLap(bridge, 8, 8);
    for (let d = 1; d < 100; d += 5) {
      const at = d <= 50 ? (5 * d) / 50 : 5 + (5 * (d - 50)) / 50;
      feedWith(bridge, { pct: d / 100, time: time + at });
    }
    time += 10;
    feedWith(bridge, { pct: 0.01, time: time + 0.05 });
    feedWith(bridge, { pct: -1, time: -1 });
    crossAndSettle(bridge);

    expect(optimalSaves(bridge).at(-1)?.[3].lapTimeSec).toBeCloseTo(10, 0);
  });

  it('does not show a lap reset while a switch to it was reading', async () => {
    const bridge = await start();
    driveLap(bridge, 8, 8);
    driveLap(bridge, 5, 5);
    crossAndSettle(bridge);
    const built = optimalSaves(bridge)[0][3];
    await useLapTraceStore
      .getState()
      .setReferenceFromSource(bridge as never, 'best');

    let deliver: (value: unknown) => void = () => undefined;
    bridge.getLapTrace.mockImplementation(
      () =>
        new Promise((resolve) => {
          deliver = resolve;
        })
    );
    const switching = useLapTraceStore
      .getState()
      .setReferenceFromSource(bridge as never, 'optimal');
    await useLapTraceStore.getState().clearOptimalLap(bridge as never);
    deliver(built);
    await switching;

    expect(useLapTraceStore.getState().referenceLap).toBeNull();
  });

  it('keeps a faster optimal lap built here when switching back to it', async () => {
    const first = await start();
    driveLap(first, 8, 8);
    driveLap(first, 8, 8);
    crossAndSettle(first);
    const slower = optimalSaves(first)[0][3];
    useLapTraceStore.getState().reset();
    time = 1000;

    const bridge = await start();
    driveLap(bridge, 8, 8);
    driveLap(bridge, 5, 5);
    crossAndSettle(bridge);
    await useLapTraceStore
      .getState()
      .setReferenceFromSource(bridge as never, 'best');
    bridge.getLapTrace.mockResolvedValue(slower);

    await useLapTraceStore
      .getState()
      .setReferenceFromSource(bridge as never, 'optimal');

    expect(useLapTraceStore.getState().referenceLap?.lapTimeSec).toBeCloseTo(
      10,
      0
    );
  });

  it('lets a pending switch to the best lap finish when the optimal lap is reset', async () => {
    const bridge = await start();
    driveLap(bridge, 8, 8);
    driveLap(bridge, 5, 5);
    crossAndSettle(bridge);
    let deliver: (value: unknown) => void = () => undefined;
    bridge.getLapTrace.mockImplementation(
      () =>
        new Promise((resolve) => {
          deliver = resolve;
        })
    );
    const switching = useLapTraceStore
      .getState()
      .setReferenceFromSource(bridge as never, 'best');
    await useLapTraceStore.getState().clearOptimalLap(bridge as never);
    deliver({
      ...optimalSaves(bridge)[0][3],
      source: { kind: 'best', label: 'Personal Best', importedAt: 0 },
      lapTimeSec: 12,
    });
    await switching;

    const state = useLapTraceStore.getState();
    expect(state.referenceSource).toBe('best');
    expect(state.referenceLap?.source.kind).toBe('best');
    expect(state.referenceLap?.lapTimeSec).toBe(12);
  });

  it('ignores an optimal re-read that a newer one or a cancel replaced', async () => {
    const first = await start();
    driveLap(first, 5, 5);
    driveLap(first, 5, 5);
    crossAndSettle(first);
    const stored = optimalSaves(first)[0][3];
    useLapTraceStore.getState().reset();
    time = 1000;

    const bridge = await start();
    const deliveries: ((value: unknown) => void)[] = [];
    bridge.getLapTrace.mockImplementation(
      () => new Promise((resolve) => deliveries.push(resolve))
    );
    void useLapTraceStore.getState().reloadOptimalLap(bridge as never);
    useLapTraceStore.getState().cancelOptimalReload();
    void useLapTraceStore.getState().reloadOptimalLap(bridge as never);
    deliveries[0](null);
    await Promise.resolve();
    await Promise.resolve();
    bridge.saveLapTrace.mockClear();

    driveLap(bridge, 8, 8);
    driveLap(bridge, 8, 8);
    crossAndSettle(bridge);
    expect(optimalSaves(bridge)).toHaveLength(0);

    deliveries[1](stored);
    await Promise.resolve();
    await Promise.resolve();
    driveLap(bridge, 8, 8);
    crossAndSettle(bridge);
    expect(optimalSaves(bridge)).toHaveLength(0);
  });

  it('lets a switch away from the optimal lap finish while one is built', async () => {
    const bridge = await start();
    let deliver: (value: unknown) => void = () => undefined;
    bridge.getLapTrace.mockImplementation(
      () =>
        new Promise((resolve) => {
          deliver = resolve;
        })
    );
    const switching = useLapTraceStore
      .getState()
      .setReferenceFromSource(bridge as never, 'best');

    driveLap(bridge, 8, 8);
    driveLap(bridge, 5, 5);
    crossAndSettle(bridge);
    deliver(null);
    await switching;

    expect(useLapTraceStore.getState().referenceSource).toBe('best');
  });

  it('merges the stored optimal lap before a window that starts saving saves', async () => {
    const first = await start();
    driveLap(first, 5, 9);
    driveLap(first, 5, 9);
    crossAndSettle(first);
    const stored = optimalSaves(first)[0][3];
    useLapTraceStore.getState().reset();
    time = 1000;

    const bridge = await start();
    bridge.saveLapTrace.mockClear();
    driveLap(bridge, 8, 6);
    driveLap(bridge, 8, 6);
    crossAndSettle(bridge);
    bridge.saveLapTrace.mockClear();

    bridge.getLapTrace.mockResolvedValue(stored);
    await useLapTraceStore.getState().reloadOptimalLap(bridge as never);
    driveLap(bridge, 9, 9);
    crossAndSettle(bridge);

    expect(optimalSaves(bridge)).toHaveLength(1);
    expect(optimalSaves(bridge)[0][3].lapTimeSec).toBeCloseTo(11, 0);
  });

  it('shows a faster stored optimal lap once this window starts saving', async () => {
    const first = await start();
    driveLap(first, 8, 8);
    driveLap(first, 4, 4);
    crossAndSettle(first);
    const stored = optimalSaves(first)[0][3];
    useLapTraceStore.getState().reset();
    time = 1000;

    const bridge = await start();
    driveLap(bridge, 8, 8);
    driveLap(bridge, 5, 5);
    crossAndSettle(bridge);
    expect(useLapTraceStore.getState().referenceLap?.lapTimeSec).toBeCloseTo(
      10,
      0
    );
    bridge.saveLapTrace.mockClear();

    bridge.getLapTrace.mockResolvedValue(stored);
    await useLapTraceStore.getState().reloadOptimalLap(bridge as never);

    expect(useLapTraceStore.getState().referenceLap?.lapTimeSec).toBeCloseTo(
      8,
      0
    );
    expect(optimalSaves(bridge)).toHaveLength(0);
  });

  it('saves the optimal lap built here when nothing is stored once this window starts saving', async () => {
    const bridge = await start();
    driveLap(bridge, 8, 8);
    driveLap(bridge, 5, 5);
    crossAndSettle(bridge);
    bridge.saveLapTrace.mockClear();

    bridge.getLapTrace.mockResolvedValue(null);
    await useLapTraceStore.getState().reloadOptimalLap(bridge as never);

    expect(optimalSaves(bridge)).toHaveLength(1);
    expect(optimalSaves(bridge)[0][3].lapTimeSec).toBeCloseTo(10, 0);
  });

  it('shows but does not save an optimal lap over the sample limit', async () => {
    const bridge = await start();
    driveLap(bridge, 8, 8);
    driveLap(bridge, 5, 5);
    sampleLimit.value = 10;
    try {
      crossAndSettle(bridge);
    } finally {
      sampleLimit.value = undefined;
    }

    expect(useLapTraceStore.getState().referenceLap?.lapTimeSec).toBeCloseTo(
      10,
      0
    );
    expect(optimalSaves(bridge)).toHaveLength(0);
  });

  it('shows the best lap recorded here when a view switches back from the optimal lap', async () => {
    clock = 0;
    await useLapTraceStore
      .getState()
      .initialize(undefined, 1, 'Grand Prix', 'testcar', TRACK_LENGTH_M);
    driveCleanLap(90);
    await useLapTraceStore
      .getState()
      .setReferenceFromSource(undefined, 'optimal');

    await useLapTraceStore.getState().setReferenceFromSource(undefined, 'best');

    const state = useLapTraceStore.getState();
    expect(state.referenceSource).toBe('best');
    expect(state.referenceLap?.lapTimeSec).toBe(90);
  });

  it('builds the optimal lap in a view with no stored laps', () => {
    useLapTraceStore
      .getState()
      .initialize(undefined, 1, 'Grand Prix', 'testcar', TRACK_LENGTH_M);
    useLapTraceStore.getState().setOptimalSegments(SPANS);
    void useLapTraceStore
      .getState()
      .setReferenceFromSource(undefined, 'optimal');
    expect(useLapTraceStore.getState().referenceLap).toBeNull();

    driveLap(undefined, 8, 8);
    driveLap(undefined, 5, 5);
    crossAndSettle(undefined);

    expect(useLapTraceStore.getState().referenceLap?.lapTimeSec).toBeCloseTo(
      10,
      0
    );
  });
});

describe('LapTraceStore.reloadBestLapTime', () => {
  const stored = (lapTimeSec: number) => ({
    schemaVersion: 2,
    source: { kind: 'best', label: 'Personal Best', importedAt: 0 },
    trackId: 1,
    trackConfigName: 'Grand Prix',
    carPath: 'testcar',
    trackLengthM: TRACK_LENGTH_M,
    lapTimeSec,
    samples: {
      length: STEPS,
      distanceM: Float32Array.from({ length: STEPS }, (_, i) => i * 5),
      timeSec: Float32Array.from({ length: STEPS }, (_, i) => i * 4.4),
      throttle: new Float32Array(STEPS).fill(1),
      brake: new Float32Array(STEPS),
      speed: new Float32Array(STEPS).fill(40),
      gear: new Float32Array(STEPS).fill(3),
      absActive: new Float32Array(STEPS),
    },
    recordedAt: 0,
  });

  const recordedHere = async (bridge: ReturnType<typeof makeBridge>) => {
    await useLapTraceStore
      .getState()
      .initialize(bridge, 1, 'Grand Prix', 'testcar', TRACK_LENGTH_M);
    driveCleanLap(90);
  };

  beforeEach(() => {
    clock = 0;
    feedRunsIdleWork = true;
    useLapTraceStore.getState().reset();
  });

  it('takes a faster lap another window stored meanwhile', async () => {
    const bridge = makeBridge(null);
    await recordedHere(bridge);
    bridge.getLapTrace.mockResolvedValue(stored(85));

    await useLapTraceStore.getState().reloadBestLapTime(bridge);

    const state = useLapTraceStore.getState();
    expect(state.bestLapTimeSec).toBe(85);
    expect(state.referenceLap?.lapTimeSec).toBe(85);
  });

  it('keeps a faster stored lap on screen over a slower best still queued to show', async () => {
    const bridge = makeBridge(null);
    feedRunsIdleWork = false;
    await recordedHere(bridge);
    expect(useLapTraceStore.getState().referenceLap).toBeNull();
    bridge.getLapTrace.mockResolvedValue(stored(85));

    await useLapTraceStore.getState().reloadBestLapTime(bridge);
    runPendingLapTraceWork();

    const state = useLapTraceStore.getState();
    expect(state.bestLapTimeSec).toBe(85);
    expect(state.referenceLap?.lapTimeSec).toBe(85);
  });

  it('keeps an imported reference when the stored best wins', async () => {
    const bridge = makeBridge(null);
    await recordedHere(bridge);
    useLapTraceStore.setState({
      referenceSource: 'garage61',
      referenceLap: null,
    });
    bridge.getLapTrace.mockResolvedValue(stored(85));

    await useLapTraceStore.getState().reloadBestLapTime(bridge);

    const state = useLapTraceStore.getState();
    expect(state.bestLapTimeSec).toBe(85);
    expect(state.referenceLap).toBeNull();
  });

  it('saves the faster lap this window recorded without saving it', async () => {
    const bridge = makeBridge(null);
    await recordedHere(bridge);
    bridge.saveLapTrace.mockClear();
    bridge.getLapTrace.mockResolvedValue(stored(95));

    await useLapTraceStore.getState().reloadBestLapTime(bridge);

    expect(useLapTraceStore.getState().bestLapTimeSec).toBeCloseTo(90, 5);
    expect(bridge.saveLapTrace).toHaveBeenCalledExactlyOnceWith(
      1,
      'testcar',
      'best',
      expect.objectContaining({ lapTimeSec: expect.closeTo(90, 5) })
    );
  });

  it('uses the stored time when the faster time here is not a lap it holds', async () => {
    const bridge = makeBridge(null);
    await recordedHere(bridge);
    useLapTraceStore.getState().reset();
    await useLapTraceStore
      .getState()
      .initialize(bridge, 1, 'Grand Prix', 'testcar', TRACK_LENGTH_M);
    useLapTraceStore.setState({ bestLapTimeSec: 80 });
    bridge.saveLapTrace.mockClear();
    bridge.getLapTrace.mockResolvedValue(stored(95));

    await useLapTraceStore.getState().reloadBestLapTime(bridge);

    expect(useLapTraceStore.getState().bestLapTimeSec).toBe(95);
    expect(bridge.saveLapTrace).not.toHaveBeenCalled();
  });

  it('promotes nothing until the stored best has been read again', async () => {
    const bridge = makeBridge(null);
    await recordedHere(bridge);
    bridge.getLapTrace.mockResolvedValue(stored(85));

    const reloading = useLapTraceStore.getState().reloadBestLapTime(bridge);
    expect(useLapTraceStore.getState().bestLapLoaded).toBe(false);
    await reloading;

    expect(useLapTraceStore.getState().bestLapLoaded).toBe(true);
  });

  it('keeps a lap finished during the read when it beats the stored best', async () => {
    const bridge = makeBridge(null);
    await recordedHere(bridge);
    bridge.saveLapTrace.mockClear();
    bridge.getLapTrace.mockResolvedValue(stored(85));

    const reloading = useLapTraceStore.getState().reloadBestLapTime(bridge);
    driveCleanLap(80);
    await reloading;

    const state = useLapTraceStore.getState();
    expect(state.bestLapTimeSec).toBeCloseTo(80, 5);
    expect(state.referenceLap?.lapTimeSec).toBeCloseTo(80, 5);
    expect(bridge.saveLapTrace).toHaveBeenCalledExactlyOnceWith(
      1,
      'testcar',
      'best',
      expect.objectContaining({ lapTimeSec: expect.closeTo(80, 5) })
    );
  });

  const deferredRead = (bridge: ReturnType<typeof makeBridge>) => {
    let resolve: (value: unknown) => void = () => undefined;
    bridge.getLapTrace.mockReturnValueOnce(
      new Promise((r) => {
        resolve = r;
      })
    );
    return (value: unknown) => resolve(value);
  };

  it('keeps a held lap when a second read starts before the first ends', async () => {
    const bridge = makeBridge(null);
    await recordedHere(bridge);
    bridge.saveLapTrace.mockClear();
    const finishFirst = deferredRead(bridge);
    const finishSecond = deferredRead(bridge);

    const first = useLapTraceStore.getState().reloadBestLapTime(bridge);
    driveCleanLap(80);
    const second = useLapTraceStore.getState().reloadBestLapTime(bridge);
    finishFirst(stored(85));
    await first;
    finishSecond(stored(85));
    await second;

    expect(useLapTraceStore.getState().bestLapTimeSec).toBeCloseTo(80, 5);
    expect(bridge.saveLapTrace).toHaveBeenCalledExactlyOnceWith(
      1,
      'testcar',
      'best',
      expect.objectContaining({ lapTimeSec: expect.closeTo(80, 5) })
    );
  });

  it('writes nothing once the window stops saving laps during the read', async () => {
    const bridge = makeBridge(null);
    await recordedHere(bridge);
    bridge.saveLapTrace.mockClear();
    const finish = deferredRead(bridge);

    const reloading = useLapTraceStore.getState().reloadBestLapTime(bridge);
    useLapTraceStore.getState().cancelBestLapReload();
    finish(stored(95));
    await reloading;

    const state = useLapTraceStore.getState();
    expect(bridge.saveLapTrace).not.toHaveBeenCalled();
    expect(state.bestLapLoaded).toBe(true);
    expect(state.bestLapTimeSec).toBeCloseTo(90, 5);
  });

  it('keeps a lap held during a cancelled read in memory only', async () => {
    const bridge = makeBridge(null);
    await recordedHere(bridge);
    bridge.saveLapTrace.mockClear();
    const finish = deferredRead(bridge);

    const reloading = useLapTraceStore.getState().reloadBestLapTime(bridge);
    driveCleanLap(80);
    useLapTraceStore.getState().cancelBestLapReload();
    finish(stored(95));
    await reloading;

    expect(useLapTraceStore.getState().bestLapTimeSec).toBeCloseTo(80, 5);
    expect(bridge.saveLapTrace).not.toHaveBeenCalled();
  });

  it('keeps a lap promoted on cancel over a slower best read still in flight', async () => {
    const bridge = makeBridge(null);
    await recordedHere(bridge);
    const finishShown = deferredRead(bridge);
    const finishReload = deferredRead(bridge);

    const showing = useLapTraceStore
      .getState()
      .setReferenceFromSource(bridge, 'best');
    const reloading = useLapTraceStore.getState().reloadBestLapTime(bridge);
    driveCleanLap(80);
    useLapTraceStore.getState().cancelBestLapReload();
    finishShown(stored(85));
    await showing;
    finishReload(stored(85));
    await reloading;

    const state = useLapTraceStore.getState();
    expect(state.bestLapTimeSec).toBeCloseTo(80, 5);
    expect(state.referenceLap?.lapTimeSec).toBeCloseTo(80, 5);
  });

  it('keeps a new best over a slower best read still in flight', async () => {
    const bridge = makeBridge(null);
    await recordedHere(bridge);
    const finishShown = deferredRead(bridge);

    const showing = useLapTraceStore
      .getState()
      .setReferenceFromSource(bridge, 'best');
    driveCleanLap(80);
    finishShown(stored(85));
    await showing;

    expect(useLapTraceStore.getState().referenceLap?.lapTimeSec).toBeCloseTo(
      80,
      5
    );
  });

  it('still switches to an imported lap requested before a new best', async () => {
    const bridge = makeBridge(null);
    await recordedHere(bridge);
    const finishImport = deferredRead(bridge);

    const switching = useLapTraceStore
      .getState()
      .setReferenceFromSource(bridge, 'garage61');
    driveCleanLap(80);
    finishImport({
      ...stored(70),
      source: { kind: 'garage61', label: 'Garage 61', importedAt: 0 },
    });
    await switching;

    const state = useLapTraceStore.getState();
    expect(state.referenceSource).toBe('garage61');
    expect(state.referenceLap?.lapTimeSec).toBe(70);
  });

  it('drops a lap finished during the read when the stored best is faster', async () => {
    const bridge = makeBridge(null);
    await recordedHere(bridge);
    bridge.saveLapTrace.mockClear();
    bridge.getLapTrace.mockResolvedValue(stored(75));

    const reloading = useLapTraceStore.getState().reloadBestLapTime(bridge);
    driveCleanLap(80);
    await reloading;

    expect(useLapTraceStore.getState().bestLapTimeSec).toBe(75);
    expect(bridge.saveLapTrace).not.toHaveBeenCalled();
  });
});
