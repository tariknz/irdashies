import { TrackLocation } from '@irdashies/types';
import {
  demoTrackOffset,
  NO_DEMO_COMMANDS,
  type DemoBeat,
  type DemoCarCommand,
  type DemoWorld,
} from './timeline';

const NEAREST_M = 150;
const FURTHEST_M = 700;
const FALLBACK_NEAREST_M = 60;
const CRASH_S = 1.5;
const PULLS_OFF_AT_M = 70;
const PASSED_AT_M = -30;
const CRAWL_PACE = 0.08;
const BACK_ON_TRACK_S = 2;
const RECOVERY_PER_S = 0.25;
const LIFT_FROM_M = 300;
const LIFT_FULL_AT_M = 100;
const LIFT_PACE = 0.6;
const LIFT_RECOVERY_S = 4;

const NO_RESERVED: ReadonlySet<number> = new Set();

export const pickWreckCar = (
  world: DemoWorld,
  reserved: ReadonlySet<number> = NO_RESERVED
): number => {
  let picked = -1;
  let pickedOffset = Infinity;
  let fallback = -1;
  let fallbackOffset = Infinity;
  for (let carIdx = 0; carIdx < world.carLapDistPct.length; carIdx += 1) {
    if (
      carIdx === world.playerCarIdx ||
      carIdx === world.paceCarIdx ||
      world.escorts.has(carIdx) ||
      reserved.has(carIdx) ||
      world.carOnPitRoad[carIdx] ||
      world.carLapDistPct[carIdx] < 0
    ) {
      continue;
    }
    const offset = demoTrackOffset(world, carIdx);
    if (offset >= NEAREST_M && offset <= FURTHEST_M && offset < pickedOffset) {
      picked = carIdx;
      pickedOffset = offset;
    }
    if (offset >= FALLBACK_NEAREST_M && offset < fallbackOffset) {
      fallback = carIdx;
      fallbackOffset = offset;
    }
  }
  return picked >= 0 ? picked : fallback;
};

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

export const createWreckBeat = (
  reserved: ReadonlySet<number> = NO_RESERVED
): DemoBeat => {
  let loop = -1;
  let carIdx = -1;
  let passedAt = -1;
  let lastOffset = Infinity;
  let lastBeatTime = 0;
  const command: DemoCarCommand = { carIdx: -1 };
  const commands: readonly DemoCarCommand[] = [command];
  return {
    id: 'wreck-ahead',
    start: 42,
    duration: 22,
    playerPace: () => {
      if (carIdx < 0 || loop < 0) return 1;
      if (passedAt >= 0) {
        return (
          LIFT_PACE +
          (1 - LIFT_PACE) * clamp01((lastBeatTime - passedAt) / LIFT_RECOVERY_S)
        );
      }
      return (
        LIFT_PACE +
        (1 - LIFT_PACE) *
          clamp01(
            (lastOffset - LIFT_FULL_AT_M) / (LIFT_FROM_M - LIFT_FULL_AT_M)
          )
      );
    },
    cars: (world, context) => {
      if (context.loop !== loop) {
        loop = context.loop;
        carIdx = pickWreckCar(world, reserved);
        passedAt = -1;
      }
      if (carIdx < 0) return NO_DEMO_COMMANDS;
      const { beatTime } = context;
      lastBeatTime = beatTime;
      lastOffset = demoTrackOffset(world, carIdx);
      if (passedAt < 0 && lastOffset < PASSED_AT_M) passedAt = beatTime;
      command.carIdx = carIdx;
      if (passedAt >= 0) {
        const since = beatTime - passedAt;
        command.pace = Math.min(1, CRAWL_PACE + since * RECOVERY_PER_S);
        command.surface =
          since < BACK_ON_TRACK_S
            ? TrackLocation.OffTrack
            : TrackLocation.OnTrack;
      } else if (lastOffset <= PULLS_OFF_AT_M) {
        command.pace = CRAWL_PACE;
        command.surface = TrackLocation.OffTrack;
      } else {
        command.pace = Math.max(0, 1 - beatTime / CRASH_S);
        command.surface = undefined;
      }
      return commands;
    },
  };
};
