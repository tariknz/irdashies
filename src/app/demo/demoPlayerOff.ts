import { TrackLocation } from '@irdashies/types';
import {
  DEMO_CHASER,
  DEMO_DAMAGED_PACE,
  DEMO_DIVER,
  DEMO_RIVAL,
} from './demoTraffic';
import type { DemoBeat, DemoCarCommand } from './timeline';

const SLOWEST_PACE = 0.05;
const BRAKING_S = 2;
const STOPPED_UNTIL_S = 8;
const RECOVERED_AT_S = 13;
const OFF_TRACK_FROM_S = 1;
const BACK_ON_TRACK_AT_S = 9;

export const playerOffPace = (beatTime: number): number => {
  if (beatTime < BRAKING_S) {
    return 1 - (1 - SLOWEST_PACE) * (beatTime / BRAKING_S);
  }
  if (beatTime < STOPPED_UNTIL_S) return SLOWEST_PACE;
  if (beatTime < RECOVERED_AT_S) {
    return (
      SLOWEST_PACE +
      ((1 - SLOWEST_PACE) * (beatTime - STOPPED_UNTIL_S)) /
        (RECOVERED_AT_S - STOPPED_UNTIL_S)
    );
  }
  return 1;
};

const PASSING: readonly DemoCarCommand[] = [
  { carIdx: DEMO_RIVAL, pace: 1, side: 'left' },
  { carIdx: DEMO_DIVER, pace: DEMO_DAMAGED_PACE, side: 'right' },
  { carIdx: DEMO_CHASER, offset: -45, maxPace: 1, side: 'right' },
];

let playerOff: { carIdx: number; commands: readonly DemoCarCommand[] } = {
  carIdx: -1,
  commands: PASSING,
};

const passingWithPlayerOff = (carIdx: number): readonly DemoCarCommand[] => {
  if (playerOff.carIdx !== carIdx) {
    playerOff = {
      carIdx,
      commands: [...PASSING, { carIdx, surface: TrackLocation.OffTrack }],
    };
  }
  return playerOff.commands;
};

export const playerOffBeat: DemoBeat = {
  id: 'player-off',
  start: 66,
  duration: 14,
  playerPace: ({ beatTime }) => playerOffPace(beatTime),
  cars: (world, { beatTime }) =>
    beatTime >= OFF_TRACK_FROM_S && beatTime < BACK_ON_TRACK_AT_S
      ? passingWithPlayerOff(world.playerCarIdx)
      : PASSING,
};
