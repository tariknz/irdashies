import { contactDamageBeat } from './demoDamage';
import { createCarPitStopBeat, createPackPitStopBeat } from './demoPitStop';
import { playerOffBeat } from './demoPlayerOff';
import {
  createDiverMeatballBeat,
  createSlowdownBeat,
  wreckYellowBeat,
} from './demoRaceControl';
import {
  DEMO_ESCORT_STATIONS,
  diveBeat,
  regroupBeat,
  threeWideBeat,
} from './demoTraffic';
import { rainShowerBeat, windShiftBeat } from './demoWeather';
import { createWreckBeat } from './demoWreck';
import { defineDemoTimeline, type DemoTimeline } from './timeline';
import { GlobalFlags } from '@irdashies/types';

export const DEMO_LOOP_SECONDS = 300;

export const createDemoTimeline = (): DemoTimeline => {
  const reserved = new Set<number>();
  return defineDemoTimeline(
    DEMO_LOOP_SECONDS,
    [
      windShiftBeat,
      createCarPitStopBeat({
        id: 'early-pit-stop',
        start: 2,
        duration: 98,
        nearestM: 100,
        furthestM: 1200,
        boxOffsetM: 60,
        serviceSeconds: 14,
        reserved,
      }),
      diveBeat,
      contactDamageBeat,
      createDiverMeatballBeat(),
      threeWideBeat,
      createWreckBeat(reserved),
      wreckYellowBeat,
      playerOffBeat,
      regroupBeat,
      rainShowerBeat,
      createSlowdownBeat(reserved),
      createCarPitStopBeat({
        id: 'black-flag',
        start: 140,
        duration: 75,
        nearestM: 600,
        furthestM: 1800,
        flags: GlobalFlags.Black,
        reserved,
      }),
      createPackPitStopBeat(),
    ],
    DEMO_ESCORT_STATIONS
  );
};
