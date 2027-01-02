import { describe, expect, it } from 'vitest';
import {
  createLapRecorderStep,
  createRecorderLap,
  recordLapFrame,
  type LapRecorderFrame,
  type RecorderLap,
} from '@irdashies/shared/lapTrace/lapRecorderCore';
import {
  OptimalLapTracker,
  SEGMENT_CONFIRM_DELAY_SEC,
  crossingPoint,
} from './optimalLapTracker';
import { segmentSpans } from './optimalLap';

const TRACK_M = 1000;
const DT = 1 / 60;
/** Segments [0, 450], [450, 950], [950, 1000]. */
const SPANS = segmentSpans(
  [
    { start_pct: 0.2, end_pct: 0.3 },
    { start_pct: 0.6, end_pct: 0.7 },
  ],
  TRACK_M
);

/** Speed by segment index for one lap. */
type LapPlan = [number, number, number];

interface Track {
  lengthM: number;
  spans: ReturnType<typeof segmentSpans>;
}

const TRACK: Track = { lengthM: TRACK_M, spans: SPANS };

/**
 * Drive laps through the real recorder, feeding the tracker as the overlay
 * does. `problem(lap, d)` marks frames on which something disqualifying holds.
 */
const drive = (
  tracker: OptimalLapTracker,
  plans: LapPlan[],
  {
    startM = 0,
    problem = () => false,
    track = TRACK,
  }: {
    startM?: number;
    problem?: (lapIndex: number, d: number) => boolean;
    track?: Track;
  } = {}
) => {
  const { lengthM, spans } = track;
  const segmentOf = (d: number) => spans.findIndex((s) => d < s.endM);
  const lap = createRecorderLap(null);
  const step = createLapRecorderStep<number>();
  const published: { lapIndex: number; d: number }[] = [];
  const frame: LapRecorderFrame = {
    lapDistPct: startM / lengthM,
    sessionTime: 100,
    throttle: 1,
    brake: 0,
    speed: plans[0][segmentOf(startM)],
    gear: 4,
    brakeAbsActive: false,
    onPitRoad: false,
    isOnTrack: true,
    lastLapTime: -1,
    lapCompleted: 0,
    incidentCount: 0,
    simLapInvalidated: false,
    offTrack: false,
  };
  const options = {
    carryOverM: 0,
    capture: () => 1,
    onLapFinishing: (finishing: RecorderLap, crossing: LapRecorderFrame) =>
      tracker.finishLap(
        finishing,
        crossingPoint(crossing, finishing, lengthM),
        crossing.sessionTime
      ),
  };
  let distanceM = startM;
  let lapIndex = 0;
  // A quarter lap of the last plan after the final line, for the delay.
  while (lapIndex < plans.length || distanceM < lengthM * 0.25) {
    const plan = plans[Math.min(lapIndex, plans.length - 1)];
    const speed = plan[segmentOf(distanceM)];
    distanceM += speed * DT;
    if (distanceM >= lengthM) {
      distanceM -= lengthM;
      lapIndex += 1;
    }
    frame.lapDistPct = distanceM / lengthM;
    frame.sessionTime += DT;
    frame.speed = speed;
    frame.offTrack = problem(lapIndex, distanceM);
    recordLapFrame(lap, null, frame, lengthM, options, step);
    if (tracker.observe(lap, frame.sessionTime)) {
      published.push({ lapIndex, d: distanceM });
    }
  }
  return published;
};

const freshTracker = (track = TRACK) => {
  const tracker = new OptimalLapTracker();
  tracker.setSegments(track.spans, track.lengthM);
  return tracker;
};

/**
 * The lap before the first one measured, as an out-lap would be: slow, and
 * what gives the first lap's opening segment its start at the line.
 */
const LEAD_IN: LapPlan = [30, 30, 30];

/** A stretch of lap at one speed, sampled every 5 m, timed from its start. */
const stretch = (fromM: number, toM: number, speed: number) => {
  const distances: number[] = [];
  for (let d = fromM; d <= toM; d += 5) distances.push(d);
  const n = distances.length;
  return {
    length: n,
    distanceM: Float32Array.from(distances),
    timeSec: Float32Array.from(distances.map((d) => (d - fromM) / speed)),
    throttle: new Float32Array(n).fill(1),
    brake: new Float32Array(n),
    speed: new Float32Array(n).fill(speed),
    gear: new Float32Array(n).fill(4),
    absActive: new Float32Array(n),
  };
};

const CROSSING = {
  distanceM: 1002,
  timeSec: 1002 / 60,
  throttle: 1,
  brake: 0,
  speed: 60,
  gear: 4,
  absActive: 0,
};

/** The first 460 m of a lap at 60 m/s, from SessionTime 100. */
const fastOpening = (lapSerial = 1) => ({
  samples: stretch(0, 460, 60),
  lapSerial,
  firstSampleTime: 100,
  lastProblemTime: Number.NEGATIVE_INFINITY,
});

/** A tracker starting from a stored lap driven at 50 m/s. */
const trackerWithStoredLap = () => {
  const first = freshTracker();
  drive(first, [LEAD_IN, [50, 50, 50]]);
  const samples = first.stitched();
  if (!samples) throw new Error('expected a lap');
  const tracker = freshTracker();
  tracker.load({ samples, lapTimeSec: first.lapTimeSec });
  return tracker;
};

const segmentTimes = (plan: LapPlan) =>
  SPANS.map((span, i) => (span.endM - span.startM) / plan[i]);

describe('OptimalLapTracker', () => {
  it('needs the lap before to measure the first segment from the line', () => {
    const tracker = freshTracker();
    drive(tracker, [[50, 50, 50]]);
    expect(tracker.isComplete).toBe(false);
  });

  it('builds a whole lap from the first full lap, reported just after the line', () => {
    const tracker = freshTracker();
    const published = drive(tracker, [LEAD_IN, [50, 50, 50]]);

    expect(tracker.isComplete).toBe(true);
    expect(tracker.lapTimeSec).toBeCloseTo(20, 1);
    expect(published).toHaveLength(1);
    expect(published[0].lapIndex).toBe(2);
    expect(published[0].d).toBeLessThan(
      50 * (SEGMENT_CONFIRM_DELAY_SEC + 2 * DT)
    );

    const lap = tracker.stitched();
    expect(lap?.distanceM[0]).toBe(0);
    expect(lap?.distanceM[(lap?.length ?? 1) - 1]).toBeLessThan(TRACK_M);
  });

  it('takes each segment from whichever lap was fastest through it', () => {
    const tracker = freshTracker();
    const laps: LapPlan[] = [
      [50, 40, 50],
      [40, 60, 40],
    ];
    drive(tracker, [LEAD_IN, ...laps]);

    const expected = [
      segmentTimes(laps[0])[0],
      segmentTimes(laps[1])[1],
      segmentTimes(laps[0])[2],
    ].reduce((a, b) => a + b);
    expect(tracker.lapTimeSec).toBeCloseTo(expected, 1);
  });

  it('keeps a clean segment from a lap that went wrong elsewhere', () => {
    const tracker = freshTracker();
    drive(tracker, [LEAD_IN, [50, 50, 50], [60, 60, 50]], {
      problem: (lapIndex, d) => lapIndex === 2 && d > 600 && d < 610,
    });

    const times = [450 / 60, 500 / 50, 50 / 50];
    expect(tracker.lapTimeSec).toBeCloseTo(
      times.reduce((a, b) => a + b),
      1
    );
  });

  it('rules out a segment when trouble is reported just after it ends', () => {
    const tracker = freshTracker();
    drive(tracker, [LEAD_IN, [50, 50, 50], [60, 50, 50]], {
      problem: (lapIndex, d) => lapIndex === 2 && d > 452 && d < 455,
    });

    expect(tracker.lapTimeSec).toBeCloseTo(20, 1);
  });

  it('keeps a segment when trouble starts only after its window', () => {
    const tracker = trackerWithStoredLap();
    const lap = {
      samples: stretch(0, 460, 60),
      lapSerial: 1,
      firstSampleTime: 100,
      lastProblemTime: Number.NEGATIVE_INFINITY,
    };
    const passedEnd = 100 + 460 / 60;
    tracker.observe(lap, passedEnd);
    tracker.observe(lap, passedEnd + SEGMENT_CONFIRM_DELAY_SEC - 0.01);
    lap.lastProblemTime = passedEnd + SEGMENT_CONFIRM_DELAY_SEC + 0.01;
    tracker.observe(lap, lap.lastProblemTime);
    tracker.finishLap(lap, CROSSING, passedEnd + 0.9);

    const next = { ...lap, samples: stretch(0, 0, 60), lapSerial: 2 };
    expect(tracker.observe(next, passedEnd + 1)).toBe(true);
    expect(tracker.lapTimeSec).toBeCloseTo(450 / 60 + 500 / 50 + 50 / 50, 1);
  });

  it('times the window from the interpolated end of the segment', () => {
    const tracker = trackerWithStoredLap();
    const lap = fastOpening();
    const endedAt = 100 + 450 / 60;
    tracker.observe(lap, 100 + 460 / 60);
    lap.lastProblemTime = endedAt + SEGMENT_CONFIRM_DELAY_SEC + 0.05;
    tracker.observe(lap, lap.lastProblemTime);
    tracker.finishLap(lap, CROSSING, endedAt + 1);

    const next = { ...lap, samples: stretch(0, 0, 60), lapSerial: 2 };
    expect(tracker.observe(next, endedAt + 1.1)).toBe(true);
    expect(tracker.lapTimeSec).toBeCloseTo(450 / 60 + 500 / 50 + 50 / 50, 1);
  });

  it('remembers a problem inside the window when the next frame arrives late', () => {
    const tracker = trackerWithStoredLap();
    const lap = {
      samples: stretch(0, 440, 60),
      lapSerial: 1,
      firstSampleTime: 100,
      lastProblemTime: Number.NEGATIVE_INFINITY,
    };
    tracker.observe(lap, 100 + 440 / 60);
    const endedAt = 100 + 450 / 60;
    lap.lastProblemTime = endedAt + 0.2;
    tracker.observe(lap, lap.lastProblemTime);
    lap.samples = stretch(0, 520, 60);
    lap.lastProblemTime = endedAt + 1;
    tracker.observe(lap, endedAt + 1);
    tracker.observe(lap, endedAt + 2);
    tracker.finishLap(lap, CROSSING, endedAt + 3);

    const next = { ...lap, samples: stretch(0, 0, 60), lapSerial: 2 };
    tracker.observe(next, endedAt + 3.1);
    expect(tracker.lapTimeSec).toBeCloseTo(20, 1);
  });

  it('builds again only from laps started after a reset', () => {
    const tracker = freshTracker();
    const lap = fastOpening();
    tracker.observe(lap, 100 + 1);
    tracker.restart();
    tracker.observe(lap, 100 + 460 / 60);
    tracker.observe(lap, 100 + 460 / 60 + 1);
    tracker.finishLap(lap, CROSSING, 100 + 460 / 60 + 2);

    const next = { ...lap, samples: stretch(0, 0, 60), lapSerial: 2 };
    tracker.observe(next, 100 + 460 / 60 + 2.1);
    expect(tracker.isComplete).toBe(false);
    expect(tracker.stitched()).toBeNull();
  });

  it('forgets problems from a timeline the session clock rewound past', () => {
    const tracker = trackerWithStoredLap();
    const old = {
      samples: stretch(0, 100, 60),
      lapSerial: 1,
      firstSampleTime: 100,
      lastProblemTime: 105,
    };
    tracker.observe(old, 105);
    tracker.observe(old, 200);

    const lap = fastOpening(2);
    tracker.observe(lap, 100 + 460 / 60);
    tracker.observe(lap, 100 + 460 / 60 + 1);
    tracker.finishLap(lap, CROSSING, 100 + 460 / 60 + 2);
    const next = { ...lap, samples: stretch(0, 0, 60), lapSerial: 3 };
    expect(tracker.observe(next, 100 + 460 / 60 + 2.1)).toBe(true);
  });

  it('measures every segment of the first lap of a new session', () => {
    const tracker = trackerWithStoredLap();
    const before = fastOpening(1);
    tracker.observe(before, 100 + 460 / 60);
    tracker.clear();
    tracker.load({
      samples: trackerWithStoredLap().stitched() as NonNullable<
        ReturnType<OptimalLapTracker['stitched']>
      >,
      lapTimeSec: 20,
    });

    const lap = fastOpening(1);
    tracker.observe(lap, 100 + 460 / 60);
    tracker.observe(lap, 100 + 460 / 60 + 1);
    tracker.finishLap(lap, CROSSING, 100 + 460 / 60 + 2);
    const next = { ...lap, samples: stretch(0, 0, 60), lapSerial: 2 };
    expect(tracker.observe(next, 100 + 460 / 60 + 2.1)).toBe(true);
    expect(tracker.lapTimeSec).toBeCloseTo(450 / 60 + 500 / 50 + 50 / 50, 1);
  });

  it('drops the improvements of a lap that never reached the line', () => {
    const tracker = trackerWithStoredLap();
    const lap = fastOpening();
    tracker.observe(lap, 100 + 460 / 60);
    tracker.observe(lap, 100 + 460 / 60 + 1);

    const restarted = { ...lap, samples: stretch(0, 0, 60), lapSerial: 2 };
    expect(tracker.observe(restarted, 100 + 460 / 60 + 1.1)).toBe(false);
    expect(tracker.lapTimeSec).toBeCloseTo(20, 1);
  });

  it('holds reports until the stored lap is in, then keeps what beats it', () => {
    const stored = trackerWithStoredLap();
    const storedLap = {
      samples: stored.stitched() as NonNullable<
        ReturnType<typeof stored.stitched>
      >,
      lapTimeSec: stored.lapTimeSec,
    };
    const tracker = freshTracker();
    tracker.begin();
    drive(tracker, [LEAD_IN, [60, 40, 40]]);
    expect(tracker.isComplete).toBe(true);

    const lap = fastOpening(99);
    expect(tracker.observe(lap, 5000)).toBe(false);

    tracker.seed(storedLap);
    expect(tracker.observe(lap, 5001)).toBe(true);
    expect(tracker.lapTimeSec).toBeCloseTo(450 / 60 + 500 / 50 + 50 / 50, 1);
  });

  it('reports nothing when the stored lap beats everything driven meanwhile', () => {
    const stored = trackerWithStoredLap();
    const storedLap = {
      samples: stored.stitched() as NonNullable<
        ReturnType<typeof stored.stitched>
      >,
      lapTimeSec: stored.lapTimeSec,
    };
    const tracker = freshTracker();
    tracker.begin();
    drive(tracker, [LEAD_IN, [40, 40, 40]]);

    tracker.seed(storedLap);
    expect(tracker.observe(fastOpening(99), 5000)).toBe(false);
    expect(tracker.lapTimeSec).toBeCloseTo(20, 1);
  });

  it('reports a finished lap even when the next lap improves on the same frame', () => {
    const tracker = trackerWithStoredLap();
    const finished = {
      samples: stretch(0, 995, 60),
      lapSerial: 1,
      firstSampleTime: 100,
      lastProblemTime: Number.NEGATIVE_INFINITY,
    };
    const crossedAt = 100 + 1002 / 60;
    tracker.observe(finished, crossedAt - 0.1);
    tracker.observe(finished, crossedAt - 0.1 + 1);
    tracker.finishLap(
      finished,
      {
        distanceM: 1002,
        timeSec: 1002 / 60,
        throttle: 1,
        brake: 0,
        speed: 60,
        gear: 4,
        absActive: 0,
      },
      crossedAt
    );

    const next = {
      samples: stretch(2, 460, 60),
      lapSerial: 2,
      firstSampleTime: crossedAt,
      lastProblemTime: Number.NEGATIVE_INFINITY,
    };
    tracker.observe(next, crossedAt);

    expect(
      tracker.observe(next, crossedAt + SEGMENT_CONFIRM_DELAY_SEC + 0.01)
    ).toBe(true);
    expect(tracker.lapTimeSec).toBeCloseTo(1000 / 60, 1);
  });

  it('builds the later segments of a lap joined part-way round', () => {
    const tracker = freshTracker();
    drive(tracker, [[30, 70, 30]], { startM: 300 });
    expect(tracker.isComplete).toBe(false);

    drive(tracker, [LEAD_IN, [50, 50, 50]], { startM: 300 });
    expect(tracker.isComplete).toBe(true);
    expect(tracker.lapTimeSec).toBeCloseTo(450 / 50 + 500 / 70 + 50 / 50, 1);
  });

  it('starts again from a stored lap, cut into the current segments', () => {
    const first = freshTracker();
    drive(first, [LEAD_IN, [50, 50, 50]]);
    const samples = first.stitched();
    if (!samples) throw new Error('expected a lap');

    const later = new OptimalLapTracker();
    later.load({ samples, lapTimeSec: first.lapTimeSec });
    expect(later.isComplete).toBe(false);
    later.setSegments(SPANS, TRACK_M);
    expect(later.isComplete).toBe(true);
    expect(later.lapTimeSec).toBeCloseTo(first.lapTimeSec, 2);

    drive(later, [LEAD_IN, [40, 40, 40]]);
    expect(later.lapTimeSec).toBeCloseTo(first.lapTimeSec, 2);
  });

  it('keeps a stored lap on a track whose length a Float32 cannot hold', () => {
    const lengthM = 5216.9;
    expect(Math.fround(lengthM)).toBeLessThan(lengthM);
    const track: Track = {
      lengthM,
      spans: segmentSpans(
        [
          { start_pct: 0.2, end_pct: 0.3 },
          { start_pct: 0.6, end_pct: 0.7 },
        ],
        lengthM
      ),
    };
    const first = freshTracker(track);
    drive(first, [LEAD_IN, [50, 50, 50]], { track });
    const samples = first.stitched();
    if (!samples) throw new Error('expected a lap');

    const later = freshTracker(track);
    later.begin();
    later.seed({ samples, lapTimeSec: first.lapTimeSec });
    expect(later.isComplete).toBe(true);
    expect(later.lapTimeSec).toBeCloseTo(first.lapTimeSec, 2);

    const published = drive(later, [LEAD_IN, [40, 40, 40]], { track });
    expect(published).toEqual([]);
    expect(later.lapTimeSec).toBeCloseTo(first.lapTimeSec, 2);
  });

  it('keeps its lap when the segments change, and forgets it on clear', () => {
    const tracker = freshTracker();
    drive(tracker, [LEAD_IN, [50, 50, 50]]);
    const before = tracker.lapTimeSec;

    tracker.setSegments(
      segmentSpans([{ start_pct: 0.5, end_pct: 0.6 }], TRACK_M),
      TRACK_M
    );
    expect(tracker.lapTimeSec).toBeCloseTo(before, 2);

    tracker.clear();
    expect(tracker.isComplete).toBe(false);
    expect(tracker.lapTimeSec).toBe(-1);
  });

  it('does nothing without segments', () => {
    const tracker = new OptimalLapTracker();
    expect(drive(tracker, [[50, 50, 50]])).toEqual([]);
    expect(tracker.hasSegments).toBe(false);
  });
});
