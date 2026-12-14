import { describe, expect, it } from 'vitest';
import {
  type LapRecorderFrame,
  createLapRecorderStep,
  createRecorderLap,
  recordLapFrame,
} from './lapRecorderCore';
import { SampleBuffer } from './lapSamples';

const TRACK_M = 1000;
const DT = 0.02;
const SPEED = 50;

const baseFrame = (): LapRecorderFrame => ({
  lapDistPct: 0.5,
  sessionTime: 10,
  throttle: 1,
  brake: 0,
  speed: SPEED,
  gear: 4,
  brakeAbsActive: false,
  onPitRoad: false,
  isOnTrack: true,
  lastLapTime: -1,
  lapCompleted: 0,
  incidentCount: 0,
  simLapInvalidated: false,
});

const driveOneLap = (
  shouldCapture?: () => boolean,
  startM = TRACK_M / 2,
  timeFirstLapFromLine?: boolean
) => {
  const lap = createRecorderLap(null);
  const step = createLapRecorderStep<number>();
  const frame = baseFrame();
  let pending = null;
  let captured = 0;
  const options = {
    carryOverM: 0,
    capture: () => ++captured,
    shouldCapture,
    timeFirstLapFromLine,
  };
  let distanceM = startM;
  for (let i = 0; i < (TRACK_M * 1.6) / (SPEED * DT); i += 1) {
    distanceM = (distanceM + SPEED * DT) % TRACK_M;
    frame.lapDistPct = distanceM / TRACK_M;
    frame.sessionTime += DT;
    recordLapFrame(lap, pending, frame, TRACK_M, options, step);
    pending = step.pending;
  }
  return { lap, pending, captured };
};

describe('recordLapFrame', () => {
  it('records without a carry-over buffer', () => {
    const { lap, pending } = driveOneLap();
    expect(lap.carryOver).toBeNull();
    expect(pending?.payload).toBe(1);
    expect(lap.samples.length).toBeGreaterThan(0);
  });

  it('skips the copy of a lap the caller does not want', () => {
    const { pending, captured } = driveOneLap(() => false);
    expect(pending).toBeNull();
    expect(captured).toBe(0);
  });
});

describe('recordLapFrame first lap', () => {
  it('times a lap first seen just past the line from the line by default', () => {
    const { pending } = driveOneLap(undefined, 20);
    expect(pending?.payload).toBe(1);
  });

  it('waits for a crossing when told not to time the first lap from the line', () => {
    const { pending, captured } = driveOneLap(undefined, 20, false);
    expect(pending).toBeNull();
    expect(captured).toBe(0);
  });
});

describe('createRecorderLap', () => {
  it('reuses a buffer it is handed, emptied', () => {
    const samples = new SampleBuffer();
    samples.push(1, 0, 1, 0, 10, 3, 0);
    const lap = createRecorderLap(null, samples);
    expect(lap.samples).toBe(samples);
    expect(lap.samples.length).toBe(0);
  });
});

describe('recordLapFrame problem tracking', () => {
  const options = { carryOverM: 0, capture: () => 1 };

  /** Drive from 10% of the lap; `at(i)` may change frame i. */
  const drive = (
    frames: number,
    at: (frame: LapRecorderFrame, i: number) => void = () => undefined
  ) => {
    const lap = createRecorderLap(null);
    const step = createLapRecorderStep<number>();
    const frame = baseFrame();
    let distanceM = TRACK_M * 0.1;
    const times: number[] = [];
    for (let i = 0; i < frames; i += 1) {
      distanceM = (distanceM + SPEED * DT) % TRACK_M;
      frame.lapDistPct = distanceM / TRACK_M;
      frame.sessionTime += DT;
      at(frame, i);
      recordLapFrame(lap, null, frame, TRACK_M, options, step);
      times.push(frame.sessionTime);
    }
    return { lap, times };
  };

  it('has no problem time while driving cleanly', () => {
    expect(drive(50).lap.lastProblemTime).toBe(Number.NEGATIVE_INFINITY);
  });

  it('notes the frame an incident lands on, but not the count it began with', () => {
    const { lap, times } = drive(50, (frame, i) => {
      frame.incidentCount = i >= 20 ? 3 : 2;
    });
    expect(lap.lastProblemTime).toBe(times[20]);
  });

  it('notes the frame a track-limits strike lands on', () => {
    const { lap, times } = drive(50, (frame, i) => {
      frame.trackLimitsPoints = i >= 30 ? 2 : 1;
    });
    expect(lap.lastProblemTime).toBe(times[30]);
  });

  it('notes a track-limits strike that follows a frame with no reading', () => {
    const { lap, times } = drive(50, (frame, i) => {
      frame.trackLimitsPoints = i === 29 ? -1 : i >= 30 ? 2 : 1;
    });
    expect(lap.lastProblemTime).toBe(times[30]);
  });

  it('notes trouble on a frame that has no lap position', () => {
    const { lap, times } = drive(50, (frame, i) => {
      frame.isOnTrack = i !== 20;
      if (i === 20) frame.lapDistPct = -1;
    });
    expect(lap.lastProblemTime).toBe(times[20]);
  });

  it('notes the void flag coming on in a frame with no lap position', () => {
    const { lap, times } = drive(50, (frame, i) => {
      frame.simLapInvalidated = i === 20;
      if (i === 20) frame.lapDistPct = -1;
    });
    expect(lap.lastProblemTime).toBe(times[20]);
  });

  it('notes the frame the void flag comes on', () => {
    const { lap, times } = drive(50, (frame, i) => {
      frame.simLapInvalidated = i >= 12;
    });
    expect(lap.lastProblemTime).toBe(times[12]);
  });

  it('notes every frame spent off track or on pit road', () => {
    const offTrack = drive(50, (frame, i) => {
      frame.offTrack = i >= 10 && i < 15;
    });
    expect(offTrack.lap.lastProblemTime).toBe(offTrack.times[14]);

    const pitRoad = drive(50, (frame, i) => {
      frame.onPitRoad = i >= 40;
    });
    expect(pitRoad.lap.lastProblemTime).toBe(pitRoad.times[49]);
  });

  it('keeps the problem time across the start/finish line', () => {
    const { lap, times } = drive(
      Math.ceil((TRACK_M * 1.1) / (SPEED * DT)),
      (frame, i) => {
        frame.incidentCount = i >= 3 ? 1 : 0;
      }
    );
    expect(lap.lastProblemTime).toBe(times[3]);
  });
});

describe('recordLapFrame onLapFinishing', () => {
  it('hands over each lap before the line rewinds it, with the frame past the line', () => {
    const finished: { samples: number; lastM: number; framePct: number }[] = [];
    const lap = createRecorderLap(null);
    const step = createLapRecorderStep<number>();
    const frame = baseFrame();
    const options = {
      carryOverM: 0,
      capture: () => 1,
      onLapFinishing: (finishing: typeof lap, crossing: LapRecorderFrame) => {
        finished.push({
          samples: finishing.samples.length,
          lastM: finishing.samples.distanceM[finishing.samples.length - 1],
          framePct: crossing.lapDistPct,
        });
      },
    };
    let distanceM = TRACK_M * 0.9;
    for (let i = 0; i < (TRACK_M * 2.2) / (SPEED * DT); i += 1) {
      distanceM = (distanceM + SPEED * DT) % TRACK_M;
      frame.lapDistPct = distanceM / TRACK_M;
      frame.sessionTime += DT;
      recordLapFrame(lap, null, frame, TRACK_M, options, step);
    }

    expect(finished).toHaveLength(3);
    for (const lapEnd of finished) {
      expect(lapEnd.samples).toBeGreaterThan(1);
      expect(lapEnd.lastM).toBeGreaterThan(TRACK_M * 0.95);
      expect(lapEnd.framePct).toBeLessThan(0.05);
    }
  });
});
