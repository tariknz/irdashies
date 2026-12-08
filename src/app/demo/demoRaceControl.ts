import { GlobalFlags, TrackLocation } from '@irdashies/types';
import { DEMO_DAMAGE_REPAIRED_AT } from './demoDamage';
import { createDemoFlagPatch } from './demoFlags';
import { DEMO_CONTACT_AT, DEMO_DIVER } from './demoTraffic';
import {
  demoTrackOffset,
  NO_DEMO_COMMANDS,
  type DemoBeat,
  type DemoCarCommand,
  type DemoTelemetryPatch,
  type DemoWorld,
} from './timeline';

const MEATBALL_AFTER_CONTACT_S = 1.5;

export const createDiverMeatballBeat = (): DemoBeat => {
  const flagPatch = createDemoFlagPatch();
  const start = DEMO_CONTACT_AT + MEATBALL_AFTER_CONTACT_S;
  return {
    id: 'diver-meatball',
    start,
    duration: DEMO_DAMAGE_REPAIRED_AT - start,
    telemetry: (frame) => ({
      CarIdxSessionFlags: flagPatch(
        frame.CarIdxSessionFlags?.value,
        DEMO_DIVER,
        GlobalFlags.Repair
      ),
    }),
  };
};

const LOCAL_YELLOW = GlobalFlags.Yellow | GlobalFlags.YellowWaving;

export const wreckYellowBeat: DemoBeat = {
  id: 'wreck-yellow',
  start: 45,
  duration: 14,
  telemetry: (frame) => ({
    SessionFlags: [(frame.SessionFlags?.value[0] ?? 0) | LOCAL_YELLOW],
  }),
};

const SLOWDOWN_NEAREST_M = 400;
const SLOWDOWN_FURTHEST_M = 2500;
const RUNS_WIDE_AT_S = 0.3;
const BACK_ON_TRACK_AT_S = 3;
const LIFT_S = 1.5;
const RECOVERY_S = 2;
const WIDE_PACE = 0.6;
const PENALISED_FROM_S = 5;
const PENALISED_FOR_S = 18;
const SERVING_PACE = 0.85;

export const pickSlowdownCar = (
  world: DemoWorld,
  reserved: ReadonlySet<number>
): number => {
  let picked = -1;
  let pickedOffset = Infinity;
  for (let carIdx = 0; carIdx < world.carLapDistPct.length; carIdx += 1) {
    if (
      world.carLapDistPct[carIdx] < 0 ||
      carIdx === world.playerCarIdx ||
      carIdx === world.paceCarIdx ||
      world.escorts.has(carIdx) ||
      reserved.has(carIdx) ||
      world.carOnPitRoad[carIdx] ||
      world.carTrackSurfaces[carIdx] !== TrackLocation.OnTrack
    ) {
      continue;
    }
    const offset = demoTrackOffset(world, carIdx);
    if (
      offset >= SLOWDOWN_NEAREST_M &&
      offset <= SLOWDOWN_FURTHEST_M &&
      offset < pickedOffset
    ) {
      picked = carIdx;
      pickedOffset = offset;
    }
  }
  return picked;
};

const slowdownPace = (beatTime: number): number => {
  if (beatTime < BACK_ON_TRACK_AT_S) {
    return 1 - (1 - WIDE_PACE) * Math.min(1, beatTime / LIFT_S);
  }
  if (beatTime < BACK_ON_TRACK_AT_S + RECOVERY_S) {
    return (
      WIDE_PACE +
      ((SERVING_PACE - WIDE_PACE) * (beatTime - BACK_ON_TRACK_AT_S)) /
        RECOVERY_S
    );
  }
  return SERVING_PACE;
};

export const createSlowdownBeat = (reserved: Set<number>): DemoBeat => {
  const flagPatch = createDemoFlagPatch();
  const command: DemoCarCommand = { carIdx: -1 };
  const commands = [command];
  let loop = -1;
  let carIdx = -1;
  const penalisedUntil = PENALISED_FROM_S + PENALISED_FOR_S;
  return {
    id: 'slowdown-penalty',
    start: 125,
    duration: penalisedUntil + 1,
    cars: (world, { loop: current, beatTime }) => {
      if (current !== loop) {
        loop = current;
        if (carIdx >= 0) reserved.delete(carIdx);
        carIdx = pickSlowdownCar(world, reserved);
        if (carIdx >= 0) reserved.add(carIdx);
      }
      if (carIdx < 0 || beatTime >= penalisedUntil) return NO_DEMO_COMMANDS;
      command.carIdx = carIdx;
      command.pace = slowdownPace(beatTime);
      command.surface =
        beatTime >= RUNS_WIDE_AT_S && beatTime < BACK_ON_TRACK_AT_S
          ? TrackLocation.OffTrack
          : TrackLocation.OnTrack;
      return commands;
    },
    telemetry: (frame, { beatTime }): DemoTelemetryPatch =>
      carIdx >= 0 && beatTime >= PENALISED_FROM_S && beatTime < penalisedUntil
        ? {
            CarIdxSessionFlags: flagPatch(
              frame.CarIdxSessionFlags?.value,
              carIdx,
              GlobalFlags.Furled
            ),
          }
        : {},
  };
};
