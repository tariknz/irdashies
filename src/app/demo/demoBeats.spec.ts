import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  CarLeftRight,
  type RadarHazard,
  type RadarSnapshot,
  type Session,
  type Telemetry,
} from '@irdashies/types';
import { BlindSpotProcessor } from '../processors/BlindSpotProcessor';
import { CarConditionProcessor } from '../processors/CarConditionProcessor';
import { CarSpeedsProcessor } from '../processors/CarSpeedsProcessor';
import { RadarProcessor } from '../processors/RadarProcessor';
import { ReferenceLapProcessor } from '../processors/ReferenceLapProcessor';
import { RelativeGapProcessor } from '../processors/RelativeGapProcessor';
import { TrackStateProcessor } from '../processors/TrackStateProcessor';
import type { TelemetryProcessor } from '../processors/TelemetryProcessor';
import { DEMO_LOOP_SECONDS } from './demoScenario';
import { generateMockData } from './generateMockData';

interface Sample {
  t: number;
  carLeftRight: number;
  pcts: number[];
  surfaces: number[];
  radarCars: RadarSnapshot['cars'];
  hazards: readonly RadarHazard[];
  carSpeeds: number[];
  deltas: (number | null)[];
  relativePcts: (number | null)[];
  speedKmh: number;
  dentSeverity: number[];
  repairLeft: number;
}

const SAMPLE_HZ = 5;

const fed = (processor: TelemetryProcessor<unknown>) => {
  const interval =
    processor.tickRateHz === 'event' ? 0 : 1 / processor.tickRateHz;
  let last = -Infinity;
  return (frame: Telemetry, time: number) => {
    if (time - last < interval - 1e-6) return;
    last = time;
    processor.onFrame(frame);
  };
};

const runDemo = (seconds: number) => {
  const bridge = generateMockData();
  let session: Session | undefined;
  bridge.onSessionData((value) => {
    session = value;
  });
  if (!session) throw new Error('The demo published no session');
  const referenceLaps = new ReferenceLapProcessor({
    load: () => null,
    save: () => undefined,
  });
  const blindSpot = new BlindSpotProcessor();
  const radar = new RadarProcessor();
  const carSpeeds = new CarSpeedsProcessor();
  const relative = new RelativeGapProcessor(referenceLaps);
  const condition = new CarConditionProcessor();
  const trackState = new TrackStateProcessor();
  const processors: TelemetryProcessor<unknown>[] = [
    referenceLaps,
    blindSpot,
    radar,
    carSpeeds,
    relative,
    condition,
    trackState,
  ];
  for (const processor of processors) processor.init(session);
  const feeds = processors.map((processor) => fed(processor));

  const samples: Sample[] = [];
  let start: number | undefined;
  let lastSample = -Infinity;
  bridge.onTelemetry((frame) => {
    const time = frame.SessionTime.value[0] ?? 0;
    start ??= time - 1 / 60;
    feeds.forEach((feed) => feed(frame, time));
    const t = time - start;
    if (t - lastSample < 1 / SAMPLE_HZ - 1e-6) return;
    lastSample = t;
    const condition_ = condition.snapshot();
    samples.push({
      t,
      carLeftRight: blindSpot.snapshot().carLeftRight,
      pcts: [...(frame.CarIdxLapDistPct.value as number[])],
      surfaces: [...(frame.CarIdxTrackSurface.value as number[])],
      radarCars: radar.snapshot().cars,
      hazards: radar.snapshot().hazards,
      carSpeeds: [...carSpeeds.snapshot().carSpeeds],
      deltas: [...relative.snapshot().deltas],
      relativePcts: [...relative.snapshot().relativePcts],
      speedKmh: (trackState.snapshot().speed ?? 0) * 3.6,
      dentSeverity: [...(condition_.dentSeverity ?? [])],
      repairLeft: condition_.pitRepairLeft ?? 0,
    });
  });
  vi.advanceTimersByTime(seconds * 1000);
  bridge.stop();
  return { session, samples };
};

let demo: ReturnType<typeof runDemo>;

const during = (from: number, to: number) =>
  demo.samples.filter(({ t }) => t >= from && t < to);

const player = () => demo.session.DriverInfo.DriverCarIdx;
const trackLength = () =>
  Number.parseFloat(demo.session.WeekendInfo.TrackLength) * 1000;

const offsetOf = (sample: Sample, carIdx: number) => {
  let delta = sample.pcts[carIdx] - sample.pcts[player()];
  if (delta > 0.5) delta -= 1;
  else if (delta < -0.5) delta += 1;
  return delta * trackLength();
};

describe('demo beats through the real processors', () => {
  beforeAll(() => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    demo = runDemo(DEMO_LOOP_SECONDS + 1);
  });

  afterAll(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('drives the field at the speed of its class lap time', () => {
    const sample = during(30, 31)[0];
    const playerKmh = sample.carSpeeds[player()];
    const expected =
      (trackLength() / demo.session.DriverInfo.DriverCarEstLapTime) * 3.6;
    expect(playerKmh).toBeGreaterThan(expected * 0.95);
    expect(playerKmh).toBeLessThan(expected * 1.05);
    for (const speed of sample.carSpeeds) {
      expect(speed).toBeLessThan(250);
    }
  });

  it('only calls a car alongside while one overlaps the player', () => {
    for (const sample of demo.samples) {
      const overlapping = sample.pcts.some(
        (pct, carIdx) =>
          pct >= 0 &&
          carIdx !== player() &&
          carIdx !== demo.session.DriverInfo.PaceCarIdx &&
          Math.abs(offsetOf(sample, carIdx)) < 5
      );
      expect(sample.carLeftRight > CarLeftRight.Clear).toBe(overlapping);
    }
  });
});
