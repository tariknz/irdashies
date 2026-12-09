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
