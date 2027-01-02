import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  CarLeftRight,
  EngineWarnings,
  GlobalFlags,
  IncidentType,
  TrackLocation,
  type Incident,
  type PitStopRecord,
  type RadarHazard,
  type RadarSnapshot,
  type Session,
  type Telemetry,
} from '@irdashies/types';
import { BlindSpotProcessor } from '../processors/BlindSpotProcessor';
import { CarConditionProcessor } from '../processors/CarConditionProcessor';
import { CarSpeedsProcessor } from '../processors/CarSpeedsProcessor';
import { IncidentProcessor } from '../processors/IncidentProcessor';
import { PitStopProcessor } from '../processors/PitStopProcessor';
import { RadarProcessor } from '../processors/RadarProcessor';
import { ReferenceLapProcessor } from '../processors/ReferenceLapProcessor';
import { RelativeGapProcessor } from '../processors/RelativeGapProcessor';
import { SessionBarProcessor } from '../processors/SessionBarProcessor';
import { TrackStateProcessor } from '../processors/TrackStateProcessor';
import type { TelemetryProcessor } from '../processors/TelemetryProcessor';
import {
  DEMO_DAMAGE_REPAIRED_AT,
  DEMO_DAMAGE_REPAIR_START,
} from './demoDamage';
import { DEMO_PIT_BOX_PCT } from './demoPitLane';
import { DEMO_PACK_LEAVES_BOX_AT, DEMO_PIT_STOP_FROM } from './demoPitStop';
import { DEMO_LOOP_SECONDS } from './demoScenario';
import {
  DEMO_RAIN_STARTS_AT,
  DEMO_RAIN_STOPS_AT,
  DEMO_TRACK_DRIER_AT,
  DEMO_TRACK_WETTER_AT,
} from './demoWeather';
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
  onPitRoad: boolean;
  playerSurface: number;
  inPitStall: boolean;
  pitstopActive: boolean;
  limiterEngaged: boolean;
  carOnPitRoad: boolean[];
  carSessionFlags: number[];
  sessionFlags: number;
  fuel: number;
  precipitation: number;
  wetness: number;
  trackTemp: number;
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
  const bridge = generateMockData(undefined, { speed: 1 });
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
  const sessionBar = new SessionBarProcessor();
  const pitStops = new PitStopProcessor();
  const incidentDetector = new IncidentProcessor();
  const processors: TelemetryProcessor<unknown>[] = [
    referenceLaps,
    blindSpot,
    radar,
    carSpeeds,
    relative,
    condition,
    trackState,
    sessionBar,
    pitStops,
  ];
  for (const processor of processors) processor.init(session);
  incidentDetector.init(session);
  const feeds = processors.map((processor) => fed(processor));

  const samples: Sample[] = [];
  const incidents: (Incident & { t: number })[] = [];
  let start: number | undefined;
  let lastSample = -Infinity;
  bridge.onTelemetry((frame) => {
    const time = frame.SessionTime.value[0] ?? 0;
    start ??= time - 1 / 60;
    feeds.forEach((feed) => feed(frame, time));
    const t = time - start;
    incidentDetector.onFrame(frame);
    for (const incident of incidentDetector.snapshot()) {
      incidents.push({ ...incident, t });
    }
    if (t - lastSample < 1 / SAMPLE_HZ - 1e-6) return;
    lastSample = t;
    const condition_ = condition.snapshot();
    const track = trackState.snapshot();
    const weather = sessionBar.snapshot();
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
      onPitRoad: track.onPitRoad,
      playerSurface: track.playerTrackSurface,
      inPitStall: track.playerCarInPitStall,
      pitstopActive: track.pitstopActive,
      limiterEngaged:
        (track.engineWarnings & EngineWarnings.PitSpeedLimiter) !== 0,
      carOnPitRoad: [...(frame.CarIdxOnPitRoad.value as boolean[])],
      carSessionFlags: [...(frame.CarIdxSessionFlags.value as number[])],
      sessionFlags: frame.SessionFlags.value[0] ?? 0,
      fuel: frame.FuelLevel.value[0] ?? 0,
      precipitation: weather.precipitation ?? 0,
      wetness: weather.trackWetness,
      trackTemp: weather.trackTemp ?? 0,
    });
  });
  vi.advanceTimersByTime(seconds * 1000);
  bridge.stop();
  const toLoopTime = (sessionTime: number | null) =>
    sessionTime === null ? null : sessionTime - (start ?? 0);
  const stops = pitStops.snapshot().stops.map((stop): PitStopRecord => ({
    ...stop,
    entryTime: toLoopTime(stop.entryTime) ?? 0,
    exitTime: toLoopTime(stop.exitTime),
    stallTime: toLoopTime(stop.stallTime),
  }));
  return { session, samples, incidents, stops };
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
      if (sample.carOnPitRoad[player()]) continue;
      const overlapping = sample.pcts.some(
        (pct, carIdx) =>
          pct >= 0 &&
          carIdx !== player() &&
          carIdx !== demo.session.DriverInfo.PaceCarIdx &&
          !sample.carOnPitRoad[carIdx] &&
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
        if (sample.carOnPitRoad[carIdx]) return [];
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
    for (const sample of during(
      DEMO_DAMAGE_REPAIRED_AT + 0.5,
      DEMO_LOOP_SECONDS
    )) {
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

  it('pits the player with the limiter, a stop in the box and a clean exit', () => {
    const stop = during(DEMO_PIT_STOP_FROM, DEMO_LOOP_SECONDS);
    const approach = stop.filter(
      (sample) =>
        sample.playerSurface === TrackLocation.ApproachingPits &&
        !sample.onPitRoad &&
        !sample.inPitStall
    );
    expect(approach.length).toBeGreaterThan(5);
    const unlimited = stop.filter(
      (sample) => sample.onPitRoad && !sample.limiterEngaged
    );
    expect(unlimited.length).toBeGreaterThan(0);
    expect(unlimited.every(({ speedKmh }) => speedKmh > 60)).toBe(true);
    const limited = stop.filter(
      (sample) =>
        sample.onPitRoad && sample.limiterEngaged && !sample.inPitStall
    );
    expect(limited.length).toBeGreaterThan(20);
    expect(limited.every(({ speedKmh }) => speedKmh <= 60)).toBe(true);
    expect(limited.some(({ speedKmh }) => speedKmh > 55)).toBe(true);

    const stalled = stop.filter(({ inPitStall }) => inPitStall);
    expect(stalled.length).toBeGreaterThan(25 * SAMPLE_HZ);
    for (const sample of stalled) {
      expect(sample.speedKmh).toBe(0);
      expect(sample.playerSurface).toBe(TrackLocation.InPitStall);
      expect(sample.pcts[player()]).toBeCloseTo(DEMO_PIT_BOX_PCT, 3);
      for (const carIdx of DEMO_ESCORT_STATIONS.keys()) {
        expect(sample.carOnPitRoad[carIdx]).toBe(true);
        expect(sample.surfaces[carIdx]).toBe(TrackLocation.InPitStall);
      }
    }
    const serviced = stalled.filter(({ pitstopActive }) => pitstopActive);
    expect(serviced.length).toBeGreaterThan(stalled.length - 2 * SAMPLE_HZ);
    expect(stalled.at(-1)?.t).toBeLessThan(DEMO_PACK_LEAVES_BOX_AT + 0.2);
    const [first] = stalled;
    expect(stalled[0].fuel).toBeLessThan(stalled.at(-1)?.fuel ?? 0);
    expect(first.t).toBeLessThan(DEMO_DAMAGE_REPAIR_START);

    const [end] = during(DEMO_LOOP_SECONDS - 1, DEMO_LOOP_SECONDS);
    expect(end.onPitRoad).toBe(false);
    expect(end.playerSurface).toBe(TrackLocation.OnTrack);
    expect(end.pcts[player()]).toBeCloseTo(demo.samples[0].pcts[player()], 1);
  });

  it('records the pack stop, a free car stop and a drive-through', () => {
    const pack = [player(), ...DEMO_ESCORT_STATIONS.keys()];
    for (const carIdx of pack) {
      const stop = demo.stops.find((entry) => entry.carIdx === carIdx);
      expect(stop?.exitTime).not.toBeNull();
      expect(stop?.stallSeconds).toBeGreaterThan(25);
      expect(stop?.entryTime).toBeGreaterThan(DEMO_PIT_STOP_FROM);
    }
    const others = demo.stops.filter((stop) => !pack.includes(stop.carIdx));
    expect(others.some((stop) => stop.stallTime !== null)).toBe(true);
    expect(others.some((stop) => stop.stallTime === null)).toBe(true);
    expect(others.every((stop) => stop.exitTime !== null)).toBe(true);
  });

  it('raises incidents and flags on other cars for race control', () => {
    const types = new Set(demo.incidents.map(({ type }) => type));
    for (const type of Object.values(IncidentType)) {
      expect(types).toContain(type);
    }
    const pack = new Set([player(), ...DEMO_ESCORT_STATIONS.keys()]);
    for (const type of [IncidentType.Slowdown, IncidentType.BlackFlag]) {
      expect(
        demo.incidents.filter((incident) => incident.type === type)
      ).toHaveLength(1);
      expect(
        demo.incidents.some(
          (incident) => incident.type === type && !pack.has(incident.carIdx)
        )
      ).toBe(true);
    }
    const pitEntries = demo.incidents.filter(
      ({ type }) => type === IncidentType.PitEntry
    );
    for (const carIdx of pack) {
      expect(pitEntries.some((incident) => incident.carIdx === carIdx)).toBe(
        true
      );
    }
  });

  it('flags the damaged diver for repair until its stop', () => {
    const meatball = (sample: Sample) =>
      (sample.carSessionFlags[DEMO_DIVER] & GlobalFlags.Repair) !== 0;
    expect(during(0, DEMO_CONTACT_AT).some(meatball)).toBe(false);
    expect(
      during(DEMO_CONTACT_AT + 2, DEMO_DAMAGE_REPAIRED_AT).every(meatball)
    ).toBe(true);
    expect(
      during(DEMO_DAMAGE_REPAIRED_AT + 0.5, DEMO_LOOP_SECONDS).some(meatball)
    ).toBe(false);
  });

  it('waves a local yellow only around the wreck', () => {
    const yellow = (sample: Sample) =>
      (sample.sessionFlags & GlobalFlags.Yellow) !== 0;
    const flagged = demo.samples.filter(yellow);
    expect(flagged.length).toBeGreaterThan(0);
    expect(flagged.every(({ t }) => t >= 45 && t < 59.1)).toBe(true);
    expect(
      demo.samples.every(
        (sample) => (sample.sessionFlags & GlobalFlags.Green) !== 0
      )
    ).toBe(true);
  });

  it('brings a rain shower that wets the track and dries out by the end', () => {
    const at = (time: number) => during(time, time + 0.4)[0];
    expect(at(1).precipitation).toBe(0);
    expect(at(1).wetness).toBe(1);
    expect(at(DEMO_RAIN_STARTS_AT + 5).precipitation).toBeGreaterThan(0.02);
    expect(at(DEMO_TRACK_WETTER_AT[0] + 1).wetness).toBe(2);
    expect(at(DEMO_TRACK_WETTER_AT[1] + 1).wetness).toBe(3);
    expect(at(DEMO_RAIN_STOPS_AT + 1).precipitation).toBeLessThan(0.005);
    expect(at(DEMO_TRACK_DRIER_AT[0] + 1).wetness).toBe(2);
    expect(at(DEMO_TRACK_DRIER_AT[1] + 1).wetness).toBe(1);
    expect(at(DEMO_RAIN_STOPS_AT).trackTemp).toBeLessThan(at(1).trackTemp - 3);
    expect(at(DEMO_LOOP_SECONDS - 1).trackTemp).toBeCloseTo(at(1).trackTemp, 1);
  });
});
