import { EngineWarnings, PitSvFlags, TrackLocation } from '@irdashies/types';
import { createDemoFlagPatch } from './demoFlags';
import {
  DEMO_PIT_APPROACH_M,
  DEMO_PIT_BOX_PCT,
  DEMO_PIT_ENTRY_PCT,
  DemoPitRun,
  demoPitSurface,
  forwardMetres,
  isInDemoPitLane,
} from './demoPitLane';
import { DEMO_ESCORT_STATIONS } from './demoTraffic';
import {
  NO_DEMO_COMMANDS,
  type DemoBeat,
  type DemoCarCommand,
  type DemoTelemetryPatch,
  type DemoWorld,
} from './timeline';

export const DEMO_PIT_STOP_FROM = 200;
export const DEMO_PACK_LEAVES_BOX_AT = 270.6;

const PACK_ENTRY_LEAD_M = Math.max(...DEMO_ESCORT_STATIONS.values());
const PACK_EXIT_CLEAR_M = -Math.min(...DEMO_ESCORT_STATIONS.values());
const LIMITER_DELAY_S = 2.5;
const REFUEL_LITRES_PER_SECOND = 2.5;
const FREE_CAR_TOP_PACE = 1.03;
const SERVICE_REQUEST =
  PitSvFlags.LFTireChange |
  PitSvFlags.RFTireChange |
  PitSvFlags.LRTireChange |
  PitSvFlags.RRTireChange |
  PitSvFlags.FuelFill;

const GEAR_TOP_SPEEDS = [9, 15, 25, 33, 40, Infinity];
const IDLE_RPM = 1100;
const LOW_RPM = 3000;
const SHIFT_RPM = 7400;

const gearFor = (speed: number): number =>
  GEAR_TOP_SPEEDS.findIndex((top) => speed < top) + 1;

const rpmFor = (speed: number, gear: number): number => {
  if (speed <= 0) return IDLE_RPM;
  const low = gear > 1 ? GEAR_TOP_SPEEDS[gear - 2] : 0;
  const high = Number.isFinite(GEAR_TOP_SPEEDS[gear - 1])
    ? GEAR_TOP_SPEEDS[gear - 1]
    : 60;
  return LOW_RPM + ((SHIFT_RPM - LOW_RPM) * (speed - low)) / (high - low);
};

const racingSpeedOf = (world: DemoWorld, carIdx: number): number =>
  world.trackLength / world.carEstLapSecs[carIdx];

export const createPackPitStopBeat = (): DemoBeat => {
  const run = new DemoPitRun({
    boxPct: DEMO_PIT_BOX_PCT,
    entryLeadM: PACK_ENTRY_LEAD_M,
    exitClearM: PACK_EXIT_CLEAR_M,
    limiterDelayS: LIMITER_DELAY_S,
    leaveAt: () => DEMO_PACK_LEAVES_BOX_AT,
  });
  const escorts = [...DEMO_ESCORT_STATIONS.keys()];
  const playerCommand: DemoCarCommand = { carIdx: -1 };
  const escortCommands: DemoCarCommand[] = escorts.map((carIdx) => ({
    carIdx,
  }));
  const commands: readonly DemoCarCommand[] = [
    playerCommand,
    ...escortCommands,
  ];
  let loop = -1;
  let racingSpeed = 1;
  return {
    id: 'pit-stop',
    start: DEMO_PIT_STOP_FROM,
    duration: 100,
    playerPace: () => (run.active ? Math.min(1, run.speed / racingSpeed) : 1),
    playerRefuel: () => (run.serviceActive ? REFUEL_LITRES_PER_SECOND : 0),
    cars: (world, context) => {
      if (context.loop !== loop) {
        loop = context.loop;
        run.reset();
      }
      const { playerCarIdx, trackLength } = world;
      racingSpeed = racingSpeedOf(world, playerCarIdx);
      run.step(
        world.carLapDistPct[playerCarIdx],
        context.loopTime,
        trackLength,
        racingSpeed
      );
      if (!run.active) return NO_DEMO_COMMANDS;
      playerCommand.carIdx = playerCarIdx;
      playerCommand.surface = run.surface;
      playerCommand.onPitRoad = run.onPitRoad;
      const stalled = run.phase === 'stall';
      for (const command of escortCommands) {
        const pct = world.carLapDistPct[command.carIdx];
        command.surface = stalled
          ? TrackLocation.InPitStall
          : demoPitSurface(pct, trackLength);
        command.onPitRoad = stalled || isInDemoPitLane(pct, trackLength);
      }
      return commands;
    },
    telemetry: (frame): DemoTelemetryPatch => {
      if (!run.active) return {};
      const speed = Math.min(run.speed, racingSpeed);
      const gear = gearFor(speed);
      const warnings = frame.EngineWarnings?.value[0] ?? 0;
      return {
        OnPitRoad: [run.onPitRoad],
        PlayerCarInPitStall: [run.phase === 'stall'],
        PitstopActive: [run.serviceActive],
        dcPitSpeedLimiterToggle: [run.limiterOn],
        EngineWarnings: [
          run.limiterOn ? warnings | EngineWarnings.PitSpeedLimiter : warnings,
        ],
        PitSvFlags: [SERVICE_REQUEST],
        Gear: [gear],
        RPM: [rpmFor(speed, gear)],
      };
    },
  };
};

export interface DemoCarPitStopOptions {
  id: string;
  start: number;
  duration: number;
  nearestM: number;
  furthestM: number;
  boxOffsetM?: number;
  serviceSeconds?: number;
  flags?: number;
  reserved: Set<number>;
}

export const pickPitCar = (
  world: DemoWorld,
  nearestM: number,
  furthestM: number,
  reserved: ReadonlySet<number>
): number => {
  let picked = -1;
  let pickedDistance = Infinity;
  for (let carIdx = 0; carIdx < world.carLapDistPct.length; carIdx += 1) {
    const pct = world.carLapDistPct[carIdx];
    if (
      pct < 0 ||
      carIdx === world.playerCarIdx ||
      carIdx === world.paceCarIdx ||
      world.escorts.has(carIdx) ||
      reserved.has(carIdx) ||
      world.carOnPitRoad[carIdx] ||
      world.carTrackSurfaces[carIdx] !== TrackLocation.OnTrack
    ) {
      continue;
    }
    const distance =
      forwardMetres(pct, DEMO_PIT_ENTRY_PCT, world.trackLength) -
      DEMO_PIT_APPROACH_M;
    if (
      distance >= nearestM &&
      distance <= furthestM &&
      distance < pickedDistance
    ) {
      picked = carIdx;
      pickedDistance = distance;
    }
  }
  return picked;
};

export const createCarPitStopBeat = ({
  id,
  start,
  duration,
  nearestM,
  furthestM,
  boxOffsetM,
  serviceSeconds = 0,
  flags = 0,
  reserved,
}: DemoCarPitStopOptions): DemoBeat => {
  let run: DemoPitRun | undefined;
  const flagPatch = createDemoFlagPatch();
  const command: DemoCarCommand = { carIdx: -1 };
  const commands = [command];
  let loop = -1;
  let carIdx = -1;
  let holding = false;
  let flagged = false;
  const release = () => {
    if (holding) reserved.delete(carIdx);
    holding = false;
  };
  return {
    id,
    start,
    duration,
    cars: (world, context) => {
      run ??= new DemoPitRun({
        boxPct:
          boxOffsetM === undefined
            ? undefined
            : (DEMO_PIT_ENTRY_PCT + boxOffsetM / world.trackLength) % 1,
        leaveAt: (stalledAt) => stalledAt + serviceSeconds,
      });
      if (context.loop !== loop) {
        loop = context.loop;
        release();
        run.reset();
        carIdx = pickPitCar(world, nearestM, furthestM, reserved);
        if (carIdx >= 0) {
          reserved.add(carIdx);
          holding = true;
        }
      }
      if (carIdx < 0) return NO_DEMO_COMMANDS;
      run.step(
        world.carLapDistPct[carIdx],
        context.loopTime,
        world.trackLength,
        racingSpeedOf(world, carIdx) * FREE_CAR_TOP_PACE
      );
      flagged =
        flags !== 0 && run.phase !== 'rejoining' && run.phase !== 'done';
      if (run.phase === 'done') release();
      if (!run.active) return NO_DEMO_COMMANDS;
      command.carIdx = carIdx;
      command.speed = run.speed;
      command.surface = run.surface;
      command.onPitRoad = run.onPitRoad;
      return commands;
    },
    telemetry: (frame): DemoTelemetryPatch =>
      flagged && carIdx >= 0
        ? {
            CarIdxSessionFlags: flagPatch(
              frame.CarIdxSessionFlags?.value,
              carIdx,
              flags
            ),
          }
        : {},
  };
};
