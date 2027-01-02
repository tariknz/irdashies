import type { IrSdkSourceBridge, Session, Telemetry } from '@irdashies/types';
import { GlobalFlags, SessionState, TrackLocation } from '@irdashies/types';
import mockSessionInfo from '../irsdk/node/utils/mock-data/session.json';
import mockTelemetry from '../irsdk/node/utils/mock-data/telemetry.json';
import type { TelemetryPerfMetrics } from '../perfMetrics';
import { createDemoSession, DEMO_DISPLAY_UNITS_METRIC } from './demoSession';
import { createDemoTimeline } from './demoScenario';
import type { createPreviewTyres } from './previewTyres';
import { DEMO_WEATHER } from './demoWeather';
import { DemoMotion, parseDemoTrackLength } from './demoMotion';
import { DemoResults } from './demoResults';
import { DEMO_PACE_CAR_PARKED_PCT } from './demoPitLane';
import { demoSpotter } from './demoSpotter';
import {
  applyDemoSession,
  createActiveDemoBeats,
  createDemoTelemetryPatcher,
  demoPlayerPace,
  demoPlayerRefuel,
  type DemoTimeline,
} from './timeline';

type MockPerfMetrics = Pick<TelemetryPerfMetrics, 'markStart' | 'markEnd'>;

export async function generateMockDataFromPath(
  path?: string
): Promise<IrSdkSourceBridge> {
  if (!path) {
    return generateMockData();
  }

  const telemetry = (await import(/* @vite-ignore */ `${path}/telemetry.json`))
    .default;
  const sessionInfo = (await import(/* @vite-ignore */ `${path}/session.json`))
    .default;

  return generateMockData({
    telemetry,
    sessionInfo,
  });
}

type TelemetryBag = { value?: unknown[] } & Record<string, unknown>;

const MOCK_TICKS_PER_SEC = 60;
export const DEMO_SPEED = 4;

const CORNERS = ['LF', 'RF', 'LR', 'RR'] as const;

const numCell = (
  prev: Telemetry | Record<string, unknown>,
  key: string,
  value: number
): TelemetryBag => {
  const existing = (prev as Record<string, TelemetryBag | undefined>)[key];
  return existing
    ? { ...existing, value: [value] }
    : ({ value: [value] } as TelemetryBag);
};

function demoCornerTelemetry(
  prev: Telemetry,
  sessionTime: number,
  opts: { brake: number }
): Record<string, TelemetryBag> {
  const t = sessionTime;
  const out: Record<string, TelemetryBag> = {};

  CORNERS.forEach((corner, i) => {
    const phase = t * 1.2 + i * 0.9;
    const tempMid = 75 + Math.sin(phase) * 28 + i * 3;
    out[`${corner}tempCL`] = numCell(prev, `${corner}tempCL`, tempMid - 5);
    out[`${corner}tempCM`] = numCell(prev, `${corner}tempCM`, tempMid);
    out[`${corner}tempCR`] = numCell(prev, `${corner}tempCR`, tempMid + 4);
    const wear = Math.max(
      0.2,
      0.95 - (t % 60) * 0.008 - i * 0.03 + Math.sin(phase) * 0.04
    );
    out[`${corner}wearL`] = numCell(prev, `${corner}wearL`, wear);
    out[`${corner}wearM`] = numCell(prev, `${corner}wearM`, wear);
    out[`${corner}wearR`] = numCell(prev, `${corner}wearR`, wear);
    out[`${corner}coldPressure`] = numCell(
      prev,
      `${corner}coldPressure`,
      155 + Math.sin(phase * 0.8) * 18 + i * 2
    );
    const brakePress =
      opts.brake > 0.05
        ? opts.brake * (2.8 + i * 0.15) + Math.sin(t * 8 + i) * 0.05
        : Math.max(0, Math.sin(t * 0.5 + i) * 0.1);
    out[`${corner}brakeLinePress`] = numCell(
      prev,
      `${corner}brakeLinePress`,
      brakePress
    );
    out[`${corner}shockDefl`] = numCell(
      prev,
      `${corner}shockDefl`,
      0.04 + Math.sin(t * 3.2 + i * 1.1) * 0.025 + opts.brake * 0.02
    );
  });

  out.SessionTimeOfDay = numCell(
    prev,
    'SessionTimeOfDay',
    (54_000 + sessionTime) % 86_400
  );

  const step = Math.floor(sessionTime / 4);
  out.dcBrakeBias = numCell(prev, 'dcBrakeBias', 48 + (step % 7));
  out.dcABS = numCell(prev, 'dcABS', 1 + (step % 5));
  out.dcTractionControl = numCell(prev, 'dcTractionControl', 2 + (step % 6));
  out.dcTractionControl2 = numCell(prev, 'dcTractionControl2', step % 5);
  out.dcThrottleShape = numCell(prev, 'dcThrottleShape', 1 + (step % 4));
  out.dcFuelMixture = numCell(prev, 'dcFuelMixture', 1 + (step % 3));
  out.dcAntiRollFront = numCell(prev, 'dcAntiRollFront', 2 + (step % 5));
  out.dcAntiRollRear = numCell(prev, 'dcAntiRollRear', 1 + (step % 5));
  out.dcBrakeBiasFine = numCell(
    prev,
    'dcBrakeBiasFine',
    Math.sin(sessionTime * 0.4) * 0.8
  );

  out.OilTemp = numCell(prev, 'OilTemp', 90 + Math.sin(sessionTime * 0.3) * 12);
  out.WaterTemp = numCell(
    prev,
    'WaterTemp',
    82 + Math.sin(sessionTime * 0.25) * 8
  );

  return out;
}

function publishedArrayCell<T>(
  source: readonly T[],
  template: TelemetryBag | undefined
): () => TelemetryBag {
  let value = [...source];
  let cell: TelemetryBag = { ...template, value };
  return () => {
    for (let i = 0; i < source.length; i++) {
      if (value[i] !== source[i]) {
        value = [...source];
        cell = { ...cell, value };
        break;
      }
    }
    return cell;
  };
}

function publishedScalarCell<T>(
  template: TelemetryBag | undefined
): (value: T) => TelemetryBag {
  let cell: TelemetryBag | undefined;
  return (value) => {
    if (!cell || cell.value?.[0] !== value) {
      cell = { ...template, value: [value] };
    }
    return cell;
  };
}

function createMockFeed<T>(intervalMs: number, sample: () => T) {
  const subscribers = new Set<(value: T) => void>();
  let timer: ReturnType<typeof setInterval> | undefined;
  const publish = () => {
    const value = sample();
    subscribers.forEach((callback) => callback(value));
  };
  const stop = () => {
    clearInterval(timer);
    timer = undefined;
    subscribers.clear();
  };
  return {
    publish,
    stop,
    subscribe(callback: (value: T) => void) {
      subscribers.add(callback);
      timer ??= setInterval(publish, intervalMs);
      return () => {
        subscribers.delete(callback);
        if (!subscribers.size) stop();
      };
    },
  };
}

export function generateMockData(
  sessionData?: {
    telemetry: Telemetry | Telemetry[];
    sessionInfo: Session | Session[];
  },
  {
    metrics,
    timeline = createDemoTimeline(),
    speed = DEMO_SPEED,
    previewTyres,
  }: {
    metrics?: MockPerfMetrics;
    timeline?: DemoTimeline;
    speed?: number;
    previewTyres?: ReturnType<typeof createPreviewTyres>;
  } = {}
): IrSdkSourceBridge {
  const tickSec = speed / MOCK_TICKS_PER_SEC;
  const telemetry = sessionData?.telemetry;
  const sessionInfo = sessionData?.sessionInfo;
  const demoSession = createDemoSession(mockSessionInfo as unknown as Session);
  const trackLength = parseDemoTrackLength(demoSession.WeekendInfo.TrackLength);
  const playerLapSec = demoSession.DriverInfo.DriverCarEstLapTime;
  const playerLapInc = tickSec / playerLapSec;

  let telemetryIdx = 0;
  let sessionIdx = 0;

  let prevTelemetry = mockTelemetry as unknown as Telemetry;
  if (previewTyres) {
    demoSession.DriverInfo.DriverTires = previewTyres.catalogue;
    prevTelemetry = {
      ...prevTelemetry,
      CarIdxTireCompound: {
        ...prevTelemetry.CarIdxTireCompound,
        value: previewTyres.current,
      },
    };
  }

  const mockState = {
    fuelLevel: 45.0, // FUEL_START
    lapDistPct: 0.1, // Start a bit into the lap
    currentLap: 3,
    sessionTime: 600.0, // Start 10 mins in
    sessionLaps: 15,
    sessionLapsRemain: 12,
    lapCompleted: 2,
  };
  const scenarioStartTime = mockState.sessionTime;

  // Animate all cars around the track — seed initial positions from mock telemetry
  const playerCarIdx = demoSession.DriverInfo.DriverCarIdx;
  const carLapDistPcts = [
    ...(prevTelemetry.CarIdxLapDistPct.value as number[]),
  ];
  const carLapCompleted = [
    ...((prevTelemetry.CarIdxLapCompleted?.value as number[]) ??
      carLapDistPcts.map(() => -1)),
  ];
  const carEstTimes = [
    ...((prevTelemetry.CarIdxEstTime?.value as number[]) ??
      carLapDistPcts.map(() => 0)),
  ];
  const carF2Times = [
    ...((prevTelemetry.CarIdxF2Time?.value as number[]) ??
      carLapDistPcts.map(() => 0)),
  ];
  const carPositions = [
    ...((prevTelemetry.CarIdxPosition?.value as number[]) ??
      carLapDistPcts.map(() => 0)),
  ];
  const carClassPositions = [
    ...((prevTelemetry.CarIdxClassPosition?.value as number[]) ??
      carLapDistPcts.map(() => 0)),
  ];
  const carTrackSurfaces = [
    ...((prevTelemetry.CarIdxTrackSurface?.value as number[]) ??
      carLapDistPcts.map(() => -1)),
  ];
  const carOnPitRoad = [
    ...((prevTelemetry.CarIdxOnPitRoad?.value as boolean[]) ??
      carLapDistPcts.map(() => false)),
  ];
  const paceCarIdx = demoSession.DriverInfo.PaceCarIdx ?? -1;
  const DEMO_PACK = [
    playerCarIdx,
    ...[1, 2, 3, 5, 6, 7, 8, 9].filter(
      (idx) => idx !== playerCarIdx && idx !== paceCarIdx
    ),
  ].slice(0, 8);
  for (let packIndex = 0; packIndex < DEMO_PACK.length; packIndex++) {
    const idx = DEMO_PACK[packIndex];
    if (idx < 0 || idx >= carLapDistPcts.length) continue;
    carLapDistPcts[idx] = (0.05 + packIndex * 0.07) % 1;
    carTrackSurfaces[idx] = 3;
    carOnPitRoad[idx] = false;
  }
  carLapDistPcts.forEach((pct, idx) => {
    if (pct >= 0 && idx !== paceCarIdx) {
      carLapCompleted[idx] = mockState.lapCompleted;
      carTrackSurfaces[idx] = TrackLocation.OnTrack;
      carOnPitRoad[idx] = false;
    }
  });
  const carClassIds = carLapDistPcts.map(() => -1);
  const carEstLapSecs = carLapDistPcts.map(() => 90);
  for (const driver of demoSession.DriverInfo.Drivers) {
    if (driver.CarIdx < 0 || driver.CarIdx >= carLapDistPcts.length) continue;
    carClassIds[driver.CarIdx] = driver.CarClassID;
    if (driver.CarClassEstLapTime > 0) {
      carEstLapSecs[driver.CarIdx] = driver.CarClassEstLapTime;
    }
  }
  // Per-car speed multipliers: 1-3% variation so gaps are realistic
  const carSpeedMultipliers = carLapDistPcts.map((pct, idx) => {
    if (pct < 0) return 0; // not on track
    return 1 + ((idx % 7) - 3) / 100;
  });
  if (paceCarIdx >= 0 && paceCarIdx < carLapDistPcts.length) {
    carLapDistPcts[paceCarIdx] = DEMO_PACE_CAR_PARKED_PCT;
    carSpeedMultipliers[paceCarIdx] = 0;
  }

  const motion = new DemoMotion({
    timeline,
    trackLength,
    playerCarIdx,
    paceCarIdx,
    carLapDistPcts,
    carLapCompleted,
    carTrackSurfaces,
    carOnPitRoad,
    carEstLapSecs,
    carSpeedMultipliers,
  });
  motion.seedEscorts(mockState.lapDistPct, mockState.lapCompleted);
  const carExpectedLapSecs = carEstLapSecs.map((lapSecs, idx) =>
    idx === playerCarIdx || timeline.escorts.has(idx)
      ? playerLapSec
      : lapSecs / (carSpeedMultipliers[idx] || 1)
  );
  const results = new DemoResults(
    { carLapCompleted, carLapDistPcts, carExpectedLapSecs, carClassIds },
    demoSession,
    Number(prevTelemetry.SessionNum?.value?.[0] ?? 0),
    mockState.sessionTime
  );

  const sectorStarts = mockSessionInfo.SplitTimeInfo.Sectors.map(
    (sector) => sector.SectorStartPct
  );

  function getPlayerSectorIdx(lapDistPct: number): number {
    return Math.max(
      0,
      sectorStarts.findLastIndex((start) => lapDistPct >= start)
    );
  }

  /** Generate a fresh set of per-sector multipliers, each ±1% of baseline. */
  function newSectorMultipliers(): number[] {
    return sectorStarts.map(() => 0.99 + Math.random() * 0.02);
  }

  let playerSectorMultipliers = newSectorMultipliers();
  let playerCurrentSectorIdx = getPlayerSectorIdx(mockState.lapDistPct);

  const p2pDemo = {
    frame: 0,
    activeCount: 100, // carIdx 2: slowly decreasing while active
  };
  // Cycle lengths for carIdx 4 (cooldown demo car): 5s active → transition → 5s inactive → repeat
  const P2P_CYCLE_FRAMES = 60 * 20; // 20s full cycle
  const P2P_ACTIVE_FRAMES = 60 * 5; // 5s active phase

  // Demo mode: Simulate RPM and gear changes for Mazda MX-5
  let demoRpm = 2000;
  let demoGear = 1;
  let holdAtRedlineCounter = 0; // Counter to hold at redline
  const shiftRpm = 7400; // BMW M4 GT4 shift point
  const minRpm = 2000;
  const rpmStep = 15; // RPM change per update
  const holdAtRedlineTicks = 15; // Hold for 1.5 seconds (15 ticks * 100ms)
  const CORNER_REFRESH_TICKS = 6;
  const carCount = carLapDistPcts.length;
  const raceOrder = carLapDistPcts.map((_, idx) => idx);
  const activeDemoBeatsOf = createActiveDemoBeats();
  const patchTelemetry = createDemoTelemetryPatcher();
  const prevBase = <Key extends keyof Telemetry>(key: Key) =>
    patchTelemetry.base(prevTelemetry, key);
  const raceGroup = new Uint8Array(carCount);
  const raceKey = new Float64Array(carCount);
  const classCounts = new Map<number, number>();
  const byRaceOrder = (a: number, b: number) =>
    raceGroup[a] - raceGroup[b] || raceKey[a] - raceKey[b];
  const carLaps = carLapDistPcts.map(() => -1);
  const telemetryCells = prevTelemetry as unknown as Record<
    string,
    TelemetryBag | undefined
  >;
  const publishedCarCells = {
    CarIdxLapDistPct: publishedArrayCell(
      carLapDistPcts,
      telemetryCells.CarIdxLapDistPct
    ),
    CarIdxLapCompleted: publishedArrayCell(
      carLapCompleted,
      telemetryCells.CarIdxLapCompleted
    ),
    CarIdxLap: publishedArrayCell(carLaps, telemetryCells.CarIdxLap),
    CarIdxEstTime: publishedArrayCell(
      carEstTimes,
      telemetryCells.CarIdxEstTime
    ),
    CarIdxF2Time: publishedArrayCell(carF2Times, telemetryCells.CarIdxF2Time),
    CarIdxPosition: publishedArrayCell(
      carPositions,
      telemetryCells.CarIdxPosition
    ),
    CarIdxClassPosition: publishedArrayCell(
      carClassPositions,
      telemetryCells.CarIdxClassPosition
    ),
    CarIdxTrackSurface: publishedArrayCell(
      carTrackSurfaces,
      telemetryCells.CarIdxTrackSurface
    ),
    CarIdxOnPitRoad: publishedArrayCell(
      carOnPitRoad,
      telemetryCells.CarIdxOnPitRoad
    ),
    CarIdxLastLapTime: publishedArrayCell(
      results.carLastLapTime,
      telemetryCells.CarIdxLastLapTime
    ),
    CarIdxBestLapTime: publishedArrayCell(
      results.carBestLapTime,
      telemetryCells.CarIdxBestLapTime
    ),
    CarIdxBestLapNum: publishedArrayCell(
      results.carBestLapNum,
      telemetryCells.CarIdxBestLapNum
    ),
  };
  const publishedLapCompleted = publishedScalarCell<number>(
    telemetryCells.LapCompleted
  );
  const publishedLastLapTime = publishedScalarCell<number>(
    telemetryCells.LapLastLapTime
  );
  const publishedBestLapTime = publishedScalarCell<number>(
    telemetryCells.LapBestLapTime
  );
  const publishedBestLap = publishedScalarCell<number>(
    telemetryCells.LapBestLap
  );
  const publishedCarLeftRight = publishedScalarCell<number>(
    telemetryCells.CarLeftRight
  );
  const publishedPlayerTrackSurface = publishedScalarCell<number>(
    telemetryCells.PlayerTrackSurface
  );
  const displayUnitsCell: TelemetryBag = {
    ...telemetryCells.DisplayUnits,
    value: [DEMO_DISPLAY_UNITS_METRIC],
  };
  const carClassCell: TelemetryBag = {
    ...telemetryCells.CarIdxClass,
    value: (telemetryCells.CarIdxClass?.value ?? []).map((classId, idx) =>
      carClassIds[idx] >= 0 ? carClassIds[idx] : classId
    ),
  };
  const weatherCells = {
    AirTemp: numCell(prevTelemetry, 'AirTemp', DEMO_WEATHER.airTemp),
    TrackTemp: numCell(prevTelemetry, 'TrackTemp', DEMO_WEATHER.trackTemp),
    TrackTempCrew: numCell(
      prevTelemetry,
      'TrackTempCrew',
      DEMO_WEATHER.trackTemp
    ),
    WindVel: numCell(prevTelemetry, 'WindVel', DEMO_WEATHER.windVelocity),
    Precipitation: numCell(
      prevTelemetry,
      'Precipitation',
      DEMO_WEATHER.precipitation
    ),
    TrackWetness: numCell(prevTelemetry, 'TrackWetness', DEMO_WEATHER.wetness),
    RelativeHumidity: numCell(
      prevTelemetry,
      'RelativeHumidity',
      DEMO_WEATHER.humidity
    ),
  };
  const sessionFlagsCell = numCell(
    prevTelemetry,
    'SessionFlags',
    GlobalFlags.Green
  );
  const carSessionFlagsCell: TelemetryBag = {
    ...telemetryCells.CarIdxSessionFlags,
    value: (telemetryCells.CarIdxSessionFlags?.value ?? []).map((flags) =>
      typeof flags === 'number' ? flags & GlobalFlags.Servicible : 0
    ),
  };
  const undamagedCells = {
    LmuDentSeverity: { value: [0, 0, 0, 0, 0, 0, 0, 0] },
    LmuSuspensionDamage: { value: [0, 0, 0, 0] },
    LmuWheelDetached: { value: [false, false, false, false] },
    LmuAeroDamage: { value: [0] },
  };
  let cornerTelemetry: Record<string, TelemetryBag> = {};
  let cornerTick = 0;
  let cameraCells: Record<string, TelemetryBag> = {};

  const telemetryFeed = createMockFeed(1000 / MOCK_TICKS_PER_SEC, () => {
    let t = Array.isArray(telemetry)
      ? telemetry[telemetryIdx % telemetry.length]
      : telemetry;
    if (!t) {
      const throttleValue = prevBase('Throttle').value[0];
      const brakeValue = prevBase('Brake').value[0];
      const jitteredBrakeValue = jitterValue(brakeValue);
      const jitteredThrottleValue = jitterValue(throttleValue);

      if (demoRpm >= shiftRpm) {
        if (holdAtRedlineCounter < holdAtRedlineTicks) {
          holdAtRedlineCounter++;
          demoRpm = shiftRpm; // Keep at exactly shift RPM
        } else {
          demoGear = Math.min(6, demoGear + 1);
          demoRpm = minRpm + 1000; // Drop RPM after shift
          holdAtRedlineCounter = 0; // Reset counter
          if (demoGear > 6) {
            demoGear = 1;
          }
        }
      } else {
        demoRpm += rpmStep;
      }

      // Constants for simulation
      const FUEL_TANK_MAX = 60.0;
      const FUEL_PER_LAP = 2.2;

      const elapsed = mockState.sessionTime + tickSec - scenarioStartTime;
      metrics?.markStart('mockMotion');
      const activeBeats = activeDemoBeatsOf(timeline, elapsed);
      const playerPace = demoPlayerPace(activeBeats);
      const playerPctBefore = mockState.lapDistPct;

      // Update Lap Distance — apply this sector's speed multiplier so
      // sector times vary by ±1% of baseline, changing each lap.
      const newSectorIdx = getPlayerSectorIdx(mockState.lapDistPct);
      if (newSectorIdx !== playerCurrentSectorIdx) {
        playerCurrentSectorIdx = newSectorIdx;
      }
      const playerStep =
        playerLapInc *
        playerSectorMultipliers[playerCurrentSectorIdx] *
        playerPace;
      mockState.lapDistPct += playerStep;

      if (mockState.lapDistPct >= 1.0) {
        mockState.lapCompleted += 1;
        mockState.lapDistPct -= 1;
        mockState.currentLap += 1;
        mockState.sessionLapsRemain = Math.max(
          0,
          mockState.sessionLapsRemain - 1
        );
        playerSectorMultipliers = newSectorMultipliers();
        playerCurrentSectorIdx = 0;
      }

      // Update Fuel (consume based on distance)
      // Fuel consumed = (Fuel Per Lap) * (Distance Fraction traveled this tick)
      const fuelConsumedThisTick = FUEL_PER_LAP * playerStep;
      mockState.fuelLevel = Math.min(
        FUEL_TANK_MAX,
        Math.max(0, mockState.fuelLevel - fuelConsumedThisTick) +
          demoPlayerRefuel(activeBeats) * tickSec
      );

      mockState.sessionTime += tickSec;

      motion.step(activeBeats, playerPctBefore, playerStep, tickSec);
      metrics?.markEnd('mockMotion');
      carLapDistPcts[playerCarIdx] = mockState.lapDistPct;
      carLapCompleted[playerCarIdx] = mockState.lapCompleted;
      results.update(mockState.sessionTime);
      for (let i = 0; i < carLapDistPcts.length; i++) {
        if (carLapDistPcts[i] < 0) continue; // not on track
        carEstTimes[i] = carLapDistPcts[i] * carEstLapSecs[i];
      }

      metrics?.markStart('mockRaceOrder');
      for (let idx = 0; idx < carCount; idx++) {
        carLaps[idx] =
          carLapDistPcts[idx] < 0 ? -1 : Math.max(0, carLapCompleted[idx]) + 1;
        if (carLapDistPcts[idx] >= 0 && idx !== paceCarIdx) {
          raceGroup[idx] = 0;
          raceKey[idx] = -(carLapCompleted[idx] + carLapDistPcts[idx]);
        } else if (carPositions[idx] > 0) {
          raceGroup[idx] = 1;
          raceKey[idx] = carPositions[idx];
        } else {
          raceGroup[idx] = 2;
          raceKey[idx] = idx;
        }
      }
      raceOrder.sort(byRaceOrder);
      classCounts.clear();
      const leaderKey = raceKey[raceOrder[0]];
      for (let place = 0; place < carCount; place++) {
        const idx = raceOrder[place];
        if (raceGroup[idx] === 2) break;
        const classPosition = (classCounts.get(carClassIds[idx]) ?? 0) + 1;
        classCounts.set(carClassIds[idx], classPosition);
        carPositions[idx] = place + 1;
        carClassPositions[idx] = classPosition;
        if (raceGroup[idx] === 0) {
          carF2Times[idx] = (raceKey[idx] - leaderKey) * carEstLapSecs[idx];
        }
      }
      metrics?.markEnd('mockRaceOrder');

      const state = mockState;

      if (cornerTick++ % CORNER_REFRESH_TICKS === 0) {
        cornerTelemetry = demoCornerTelemetry(
          prevTelemetry,
          state.sessionTime,
          { brake: jitteredBrakeValue }
        );
      }

      const absActive = jitteredBrakeValue > 0.8;
      const prevAbs =
        prevBase('BrakeABSactive') ?? ({ value: [false] } as const);

      p2pDemo.frame++;
      // carIdx 2 (active): count decreases 1/s, resets to 100 when exhausted
      if (p2pDemo.frame % 60 === 0) {
        p2pDemo.activeCount =
          p2pDemo.activeCount > 0 ? p2pDemo.activeCount - 1 : 100;
      }
      // carIdx 4 (cooldown cycle): active for 5s, then transitions to inactive
      const cycleFrame = p2pDemo.frame % P2P_CYCLE_FRAMES;
      const cooldownCarActive = cycleFrame < P2P_ACTIVE_FRAMES;

      const demoP2PStatus = [
        ...prevBase('CarIdxP2P_Status').value,
      ] as boolean[];
      const demoP2PCount = [...prevBase('CarIdxP2P_Count').value] as number[];
      demoP2PStatus[1] = false; // inactive
      demoP2PCount[1] = 150;
      demoP2PStatus[2] = true; // active
      demoP2PCount[2] = p2pDemo.activeCount;
      demoP2PStatus[3] = false; // exhausted
      demoP2PCount[3] = 0;
      demoP2PStatus[4] = cooldownCarActive; // cycling for cooldown demo
      demoP2PCount[4] = 80;

      t = {
        ...prevTelemetry,
        // All demo hosts simulate an active race. Recorded input above
        // retains its original state, including checkered/replay frames.
        SessionState: {
          ...prevTelemetry.SessionState,
          value: [SessionState.Racing],
        },
        SessionFlags: sessionFlagsCell,
        CarIdxSessionFlags: carSessionFlagsCell,
        Brake: {
          ...prevTelemetry.Brake,
          value: [jitteredBrakeValue],
        },
        Throttle: {
          ...prevTelemetry.Throttle,
          value: [jitteredThrottleValue],
        },
        // The demo drives with no assists, so the raw pedals are the
        // processed ones. Left as recorded they stayed at 0, and every
        // widget set to Use Raw Inputs (and the lap trace, which reads
        // raw pedals first) showed the pedals untouched.
        BrakeRaw: {
          ...prevTelemetry.BrakeRaw,
          value: [jitteredBrakeValue],
        },
        ThrottleRaw: {
          ...prevTelemetry.ThrottleRaw,
          value: [jitteredThrottleValue],
        },
        ClutchRaw: {
          ...prevTelemetry.ClutchRaw,
          value: [prevBase('Clutch').value[0]],
        },
        Gear: {
          ...prevTelemetry.Gear,
          value: [demoGear],
        },
        Speed: {
          ...prevTelemetry.Speed,
          value: [(playerStep * trackLength) / tickSec],
        },
        RPM: {
          ...prevTelemetry.RPM,
          value: [demoRpm],
        },
        FuelLevel: {
          ...prevTelemetry.FuelLevel,
          value: [state.fuelLevel],
        },
        FuelLevelPct: {
          ...prevTelemetry.FuelLevelPct,
          value: [state.fuelLevel / FUEL_TANK_MAX],
        },
        Lap: {
          ...prevTelemetry.Lap,
          value: [state.currentLap],
        },
        LapCompleted: publishedLapCompleted(state.lapCompleted),
        LapLastLapTime: publishedLastLapTime(
          results.carLastLapTime[playerCarIdx]
        ),
        LapBestLapTime: publishedBestLapTime(
          results.carBestLapTime[playerCarIdx]
        ),
        LapBestLap: publishedBestLap(results.carBestLapNum[playerCarIdx]),
        LapDistPct: {
          ...prevTelemetry.LapDistPct,
          value: [state.lapDistPct],
        },
        CarIdxLapDistPct: publishedCarCells.CarIdxLapDistPct(),
        CarIdxLapCompleted: publishedCarCells.CarIdxLapCompleted(),
        CarIdxLap: publishedCarCells.CarIdxLap(),
        CarIdxEstTime: publishedCarCells.CarIdxEstTime(),
        CarIdxF2Time: publishedCarCells.CarIdxF2Time(),
        CarIdxPosition: publishedCarCells.CarIdxPosition(),
        CarIdxClassPosition: publishedCarCells.CarIdxClassPosition(),
        CarIdxTrackSurface: publishedCarCells.CarIdxTrackSurface(),
        CarIdxOnPitRoad: publishedCarCells.CarIdxOnPitRoad(),
        CarIdxLastLapTime: publishedCarCells.CarIdxLastLapTime(),
        CarIdxBestLapTime: publishedCarCells.CarIdxBestLapTime(),
        CarIdxBestLapNum: publishedCarCells.CarIdxBestLapNum(),
        SessionTime: {
          ...prevTelemetry.SessionTime,
          value: [state.sessionTime],
        },
        // Advance with SessionTime at iRacing's 60 ticks per second: the
        // processor host rate-limits on SessionTick, so a frozen tick
        // would run every processor on every frame.
        SessionTick: {
          ...prevTelemetry.SessionTick,
          value: [Math.round(state.sessionTime * 60)],
        },
        SessionLapsRemain: {
          ...prevTelemetry.SessionLapsRemain,
          value: [state.sessionLapsRemain],
        },
        SessionLapsRemainEx: {
          ...prevTelemetry.SessionLapsRemainEx,
          value: [state.sessionLapsRemain],
        },
        SessionTimeRemain: {
          ...prevTelemetry.SessionTimeRemain,
          value: [state.sessionLapsRemain * 90], // Roughly 1.5 min laps
        },
        IsOnTrack: {
          ...prevTelemetry.IsOnTrack,
          value: [true],
        },
        OnPitRoad: {
          ...prevTelemetry.OnPitRoad,
          value: [false],
        },
        BrakeABSactive: {
          ...prevAbs,
          value: [absActive],
        },
        CarIdxP2P_Status: {
          ...prevTelemetry.CarIdxP2P_Status,
          value: demoP2PStatus,
        },
        CarIdxP2P_Count: {
          ...prevTelemetry.CarIdxP2P_Count,
          value: demoP2PCount,
        },
        LatAccel: {
          ...prevTelemetry.LatAccel,
          value: [
            Math.sin(state.sessionTime * 1.4) * 9.5 +
              Math.sin(state.sessionTime * 0.35) * 3,
          ],
        },
        LongAccel: {
          ...prevTelemetry.LongAccel,
          value: [
            (jitteredThrottleValue - jitteredBrakeValue) * 8 -
              Math.sin(state.sessionTime * 0.9) * 2,
          ],
        },
        SteeringWheelAngle: {
          ...prevTelemetry.SteeringWheelAngle,
          value: [
            Math.sin(state.sessionTime * 0.85) * 1.1 +
              Math.sin(state.sessionTime * 2.3) * 0.25,
          ],
        },
        CarLeftRight: publishedCarLeftRight(
          demoSpotter(
            playerCarIdx,
            paceCarIdx,
            trackLength,
            carLapDistPcts,
            carTrackSurfaces,
            carOnPitRoad,
            motion.sides
          )
        ),
        PlayerTrackSurface: publishedPlayerTrackSurface(
          carTrackSurfaces[playerCarIdx]
        ),
        CarIdxClass: carClassCell,
        DisplayUnits: displayUnitsCell,
        ...weatherCells,
        ...undamagedCells,
        ...cornerTelemetry,
        ...cameraCells,
      } as unknown as Telemetry;
      prevTelemetry = t;
      metrics?.markStart('mockScenario');
      t = patchTelemetry.apply(activeBeats, t);
      metrics?.markEnd('mockScenario');
    }

    telemetryIdx = telemetryIdx + 1;
    return t;
  });

  const sessionFeed = createMockFeed(2000, () => {
    let s = Array.isArray(sessionInfo)
      ? sessionInfo[sessionIdx % sessionInfo.length]
      : sessionInfo;

    if (!s) {
      s = applyDemoSession(
        timeline,
        results.apply(demoSession),
        mockState.sessionTime - scenarioStartTime
      );
    }
    sessionIdx = sessionIdx + 1;
    return s;
  });

  const runningFeed = createMockFeed(1000, () => true);
  return {
    onTelemetry: telemetryFeed.subscribe,
    onSessionData(callback) {
      const unsubscribe = sessionFeed.subscribe(callback);
      sessionFeed.publish();
      return unsubscribe;
    },
    onRunningState(callback) {
      const unsubscribe = runningFeed.subscribe(callback);
      callback(true);
      return unsubscribe;
    },
    stop() {
      telemetryFeed.stop();
      sessionFeed.stop();
      runningFeed.stop();
    },
    changeCameraNumber: (carNumber, group) => {
      const carIdx = demoSession.DriverInfo.Drivers.find(
        (driver) => driver.CarNumber === carNumber
      )?.CarIdx;
      cameraCells = {
        ...cameraCells,
        ...(group > 0 && {
          CamGroupNumber: numCell(prevTelemetry, 'CamGroupNumber', group),
        }),
        ...(carIdx !== undefined && {
          CamCarIdx: numCell(prevTelemetry, 'CamCarIdx', carIdx),
        }),
      };
    },
    // eslint-disable-next-line @typescript-eslint/no-empty-function
    changeReplayPosition: () => {},
    changeReplaySpeed: () => undefined,
    // eslint-disable-next-line @typescript-eslint/no-empty-function
    triggerReplaySessionSearch: () => {},
  };
}

const jitterValue = (value: number): number => {
  return Math.max(0, Math.min(1, value + Math.random() * 0.1 - 0.05));
};
