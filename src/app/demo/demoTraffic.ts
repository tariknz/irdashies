import { TrackLocation } from '@irdashies/types';
import type { DemoBeat, DemoCarCommand } from './timeline';

export const DEMO_RIVAL = 10;
export const DEMO_DIVER = 20;
export const DEMO_CHASER = 21;

export const DEMO_ESCORT_STATIONS: ReadonlyMap<number, number> = new Map([
  [DEMO_RIVAL, 15],
  [DEMO_DIVER, -26],
  [DEMO_CHASER, -70],
]);

const station = (carIdx: number): number =>
  DEMO_ESCORT_STATIONS.get(carIdx) ?? 0;

export const DEMO_CONTACT_AT = 13.5;
export const DEMO_DAMAGED_PACE = 0.93;

const DIVE_CLOSING: readonly DemoCarCommand[] = [
  { carIdx: DEMO_DIVER, offset: -8, side: 'left' },
];
const DIVE_ALONGSIDE: readonly DemoCarCommand[] = [
  { carIdx: DEMO_DIVER, offset: -2, side: 'left' },
];
const DIVE_CONTACT: readonly DemoCarCommand[] = [
  { carIdx: DEMO_DIVER, offset: 1, side: 'left' },
];
const DIVE_DROPPING_BACK: readonly DemoCarCommand[] = [
  {
    carIdx: DEMO_DIVER,
    offset: station(DEMO_DIVER),
    minPace: 0.75,
    maxPace: DEMO_DAMAGED_PACE,
    side: 'left',
  },
];

export const diveBeat: DemoBeat = {
  id: 'gt3-dive',
  start: 5,
  duration: 17,
  cars: (_world, { loopTime }) => {
    if (loopTime < 11) return DIVE_CLOSING;
    if (loopTime < DEMO_CONTACT_AT) return DIVE_ALONGSIDE;
    if (loopTime < 15) return DIVE_CONTACT;
    return DIVE_DROPPING_BACK;
  },
};

export const THREE_WIDE_AT = 30;
export const CHASER_SPINS_AT = 34;

const CHASER_CLOSING: DemoCarCommand = {
  carIdx: DEMO_CHASER,
  offset: -6,
  side: 'right',
};
const CHASER_ALONGSIDE: DemoCarCommand = {
  carIdx: DEMO_CHASER,
  offset: -1,
  side: 'right',
};
const CHASER_SPINNING: DemoCarCommand = {
  carIdx: DEMO_CHASER,
  pace: 0.03,
  surface: TrackLocation.OffTrack,
  side: 'right',
};
const CHASER_DROPPED: DemoCarCommand = {
  carIdx: DEMO_CHASER,
  offset: -250,
  minPace: 0.3,
  maxPace: 1,
  side: 'right',
};
const RIVAL_LEVEL: DemoCarCommand = {
  carIdx: DEMO_RIVAL,
  offset: 0,
  minPace: 0.8,
  side: 'left',
};
const RIVAL_BACKING_OFF: DemoCarCommand = {
  carIdx: DEMO_RIVAL,
  offset: -1,
  minPace: 0.8,
  side: 'left',
};
const RIVAL_TO_STATION: DemoCarCommand = {
  carIdx: DEMO_RIVAL,
  offset: station(DEMO_RIVAL),
  side: 'left',
};
const CHASER_ALONE: readonly DemoCarCommand[] = [CHASER_CLOSING];
const CHASER_AND_RIVAL: readonly DemoCarCommand[] = [
  CHASER_CLOSING,
  RIVAL_LEVEL,
];
const THREE_WIDE: readonly DemoCarCommand[] = [
  CHASER_ALONGSIDE,
  RIVAL_BACKING_OFF,
];
const CHASER_SPINS: readonly DemoCarCommand[] = [
  CHASER_SPINNING,
  RIVAL_TO_STATION,
];
const CHASER_DROPS_BACK: readonly DemoCarCommand[] = [
  CHASER_DROPPED,
  RIVAL_TO_STATION,
];

export const threeWideBeat: DemoBeat = {
  id: 'three-wide',
  start: 16,
  duration: 34,
  cars: (_world, { loopTime }) => {
    if (loopTime < THREE_WIDE_AT - 4) return CHASER_ALONE;
    if (loopTime < THREE_WIDE_AT) return CHASER_AND_RIVAL;
    if (loopTime < CHASER_SPINS_AT) return THREE_WIDE;
    if (loopTime < CHASER_SPINS_AT + 4) return CHASER_SPINS;
    return CHASER_DROPS_BACK;
  },
};

const REGROUP: readonly DemoCarCommand[] = [
  {
    carIdx: DEMO_DIVER,
    offset: station(DEMO_DIVER),
    minPace: 0.6,
    maxPace: DEMO_DAMAGED_PACE,
    side: 'right',
  },
  {
    carIdx: DEMO_RIVAL,
    offset: station(DEMO_RIVAL),
    minPace: 0.72,
    side: 'left',
  },
  {
    carIdx: DEMO_CHASER,
    offset: station(DEMO_CHASER),
    minPace: 0.5,
    maxPace: 1,
    side: 'right',
  },
];

export const regroupBeat: DemoBeat = {
  id: 'regroup',
  start: 80,
  duration: 40,
  cars: (): readonly DemoCarCommand[] => REGROUP,
};
