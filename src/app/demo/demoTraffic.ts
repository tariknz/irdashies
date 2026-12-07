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

export const diveBeat: DemoBeat = {
  id: 'gt3-dive',
  start: 5,
  duration: 17,
  cars: (_world, { loopTime }): DemoCarCommand[] => {
    if (loopTime < 11)
      return [{ carIdx: DEMO_DIVER, offset: -8, side: 'left' }];
    if (loopTime < DEMO_CONTACT_AT) {
      return [{ carIdx: DEMO_DIVER, offset: -2, side: 'left' }];
    }
    if (loopTime < 15) {
      return [{ carIdx: DEMO_DIVER, offset: 1, side: 'left' }];
    }
    return [
      {
        carIdx: DEMO_DIVER,
        offset: station(DEMO_DIVER),
        minPace: 0.75,
        maxPace: DEMO_DAMAGED_PACE,
        side: 'left',
      },
    ];
  },
};

export const THREE_WIDE_AT = 30;
export const CHASER_SPINS_AT = 34;

export const threeWideBeat: DemoBeat = {
  id: 'three-wide',
  start: 16,
  duration: 34,
  cars: (_world, { loopTime }): DemoCarCommand[] => {
    const chaser: DemoCarCommand =
      loopTime < THREE_WIDE_AT
        ? { carIdx: DEMO_CHASER, offset: -6, side: 'right' }
        : loopTime < CHASER_SPINS_AT
          ? { carIdx: DEMO_CHASER, offset: -1, side: 'right' }
          : loopTime < CHASER_SPINS_AT + 4
            ? {
                carIdx: DEMO_CHASER,
                pace: 0.03,
                surface: TrackLocation.OffTrack,
                side: 'right',
              }
            : {
                carIdx: DEMO_CHASER,
                offset: -250,
                minPace: 0.3,
                maxPace: 1,
                side: 'right',
              };
    if (loopTime < THREE_WIDE_AT - 4) return [chaser];
    const rival: DemoCarCommand =
      loopTime < CHASER_SPINS_AT
        ? {
            carIdx: DEMO_RIVAL,
            offset: loopTime < THREE_WIDE_AT ? 0 : -1,
            minPace: 0.8,
            side: 'left',
          }
        : { carIdx: DEMO_RIVAL, offset: station(DEMO_RIVAL), side: 'left' };
    return [chaser, rival];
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
