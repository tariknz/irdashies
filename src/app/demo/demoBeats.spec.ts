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
import {
  DEMO_DAMAGE_REPAIRED_AT,
  DEMO_DAMAGE_REPAIR_START,
} from './demoDamage';
import { DEMO_LOOP_SECONDS } from './demoScenario';
import {
  CHASER_SPINS_AT,
  DEMO_CHASER,
  DEMO_CONTACT_AT,
  DEMO_DIVER,
  DEMO_ESCORT_STATIONS,
  DEMO_RIVAL,
  THREE_WIDE_AT,
} from './demoTraffic';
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

const driver = (carIdx: number) =>
  demo.session.DriverInfo.Drivers.find((entry) => entry.CarIdx === carIdx);

const rejoinGap = (sample: Sample): number => {
  let nearest: number | undefined;
  let nearestPct = -Infinity;
  sample.relativePcts.forEach((pct, carIdx) => {
    if (carIdx === player() || pct === null || pct >= 0) return;
    if (carIdx === demo.session.DriverInfo.PaceCarIdx) return;
    if (pct > nearestPct) {
      nearestPct = pct;
      nearest = carIdx;
    }
  });
  const delta = nearest === undefined ? null : sample.deltas[nearest];
  return delta === null ? Infinity : Math.abs(delta);
};

describe('demo beats through the real processors', () => {
  beforeAll(() => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    demo = runDemo(DEMO_LOOP_SECONDS + 1);
  }, 60_000);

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

  it('puts the diving GT3 on the left of the blind-spot monitor', () => {
    const alongside = during(12, DEMO_CONTACT_AT + 1);
    expect(alongside.length).toBeGreaterThan(0);
    for (const sample of alongside) {
      expect(sample.carLeftRight).toBe(CarLeftRight.CarLeft);
      expect(Math.abs(offsetOf(sample, DEMO_DIVER))).toBeLessThan(5);
    }
  });

  it('goes three wide, then the chaser spins off behind', () => {
    for (const sample of during(THREE_WIDE_AT + 1, CHASER_SPINS_AT)) {
      expect(sample.carLeftRight).toBe(CarLeftRight.CarLeftRight);
    }
    const spun = during(CHASER_SPINS_AT + 1, CHASER_SPINS_AT + 3);
    expect(spun.length).toBeGreaterThan(0);
    for (const sample of spun) {
      expect(offsetOf(sample, DEMO_CHASER)).toBeLessThan(-20);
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

  it('shows the radar pack beside, ahead and behind the player', () => {
    const [cruising] = during(3, 4);
    const rival = cruising.radarCars.find(
      ({ carIdx }) => carIdx === DEMO_RIVAL
    );
    const diver = cruising.radarCars.find(
      ({ carIdx }) => carIdx === DEMO_DIVER
    );
    expect(rival?.dist).toBeCloseTo(15, 0);
    expect(diver?.dist).toBeCloseTo(-26, 0);
    const [beside] = during(13, 13.2);
    const diving = beside.radarCars.find(({ carIdx }) => carIdx === DEMO_DIVER);
    expect(Math.abs(diving?.dist ?? Infinity)).toBeLessThan(5);
    expect(diving?.lane).toBeLessThan(0);
  });

  it('warns of the wreck ahead on the radar', () => {
    const hazards = during(42, 64).flatMap(({ hazards }) => hazards);
    expect(hazards.length).toBeGreaterThan(0);
    expect(hazards.every(({ dist }) => dist > 0)).toBe(true);
    expect(during(0, 40).every(({ hazards }) => hazards.length === 0)).toBe(
      true
    );
  });

  it('keeps a faster-class car within 1.5 s behind for most of the race beats', () => {
    const playerSpeed = driver(player())?.CarClassRelSpeed ?? 0;
    const window = during(0, 120);
    const withFasterCar = window.filter((sample) =>
      sample.deltas.some(
        (delta, carIdx) =>
          delta !== null &&
          delta < 0 &&
          delta >= -1.5 &&
          (driver(carIdx)?.CarClassRelSpeed ?? 0) > playerSpeed
      )
    );
    expect(withFasterCar.length / window.length).toBeGreaterThan(0.75);
    expect(driver(DEMO_DIVER)?.CarClassShortName).toBe('GT3');
    expect(driver(DEMO_CHASER)?.CarClassShortName).toBe('GT3');
  });

  it('shows a stopped and then an off-track slow car ahead', () => {
    const states = during(42, 64).flatMap((sample) => {
      const mine = sample.carSpeeds[player()];
      return sample.pcts.flatMap((pct, carIdx) => {
        if (pct < 0 || carIdx === player()) return [];
        if (carIdx === demo.session.DriverInfo.PaceCarIdx) return [];
        const distance = offsetOf(sample, carIdx);
        const speed = sample.carSpeeds[carIdx];
        if (distance <= 0 || distance > 250) return [];
        if (speed > 50 || speed + 50 > mine) return [];
        return [
          speed <= 5 ? 'stopped' : 'slow',
          sample.surfaces[carIdx] === 0 ? 'off track' : 'on track',
        ];
      });
    });
    expect(states).toContain('stopped');
    expect(states).toContain('on track');
    expect(states).toContain('off track');
  });

  it('slows the player off track and closes the gap behind for the rejoin indicator', () => {
    const slow = during(66, 80).filter(({ speedKmh }) => speedKmh <= 30);
    expect(slow.length).toBeGreaterThan(20);
    expect(slow.some((sample) => sample.surfaces[player()] === 0)).toBe(true);
    const gaps = slow.map(rejoinGap);
    expect(gaps.some((gap) => gap >= 2)).toBe(true);
    expect(gaps.some((gap) => gap < 1)).toBe(true);
    expect(during(0, 60).every(({ speedKmh }) => speedKmh > 30)).toBe(true);
  });

  it('keeps the contact damage from the dive until the repair', () => {
    expect(
      during(0, DEMO_CONTACT_AT).every(({ dentSeverity }) =>
        dentSeverity.every((severity) => severity === 0)
      )
    ).toBe(true);
    const damaged = during(DEMO_CONTACT_AT + 0.5, DEMO_DAMAGE_REPAIRED_AT);
    for (const sample of damaged) {
      expect(sample.dentSeverity.some((severity) => severity > 0)).toBe(true);
      expect(sample.repairLeft).toBeGreaterThan(0);
    }
    const repairing = during(
      DEMO_DAMAGE_REPAIR_START,
      DEMO_DAMAGE_REPAIRED_AT
    ).map(({ repairLeft }) => repairLeft);
    expect(repairing.at(-1)).toBeLessThan(repairing[0]);
    for (const sample of during(DEMO_DAMAGE_REPAIRED_AT + 0.5, 240)) {
      expect(sample.dentSeverity.every((severity) => severity === 0)).toBe(
        true
      );
      expect(sample.repairLeft).toBe(0);
    }
  });

  it('brings the scripted cars back to their stations for the next loop', () => {
    for (const at of [119.5, DEMO_LOOP_SECONDS - 0.5]) {
      const [sample] = during(at, at + 0.4);
      for (const [carIdx, station] of DEMO_ESCORT_STATIONS) {
        expect(offsetOf(sample, carIdx)).toBeCloseTo(station, 0);
      }
    }
  });
});
