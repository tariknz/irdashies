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
import {
  defineDemoTimeline,
  type DemoBeat,
  type DemoTimeline,
} from './timeline';
import { GlobalFlags } from '@irdashies/types';

export const DEMO_LOOP_SECONDS = 300;

/**
 * The demo's scripted loop. With `steadyPlayer`, the beats that slow the
 * player's car (the wreck it lifts for, its trip off track and its pit stop)
 * are left out, so the player laps at an even pace: a lap trace previewed
 * with them stood still for seconds at a time.
 */
export const createDemoTimeline = ({
  steadyPlayer = false,
}: { steadyPlayer?: boolean } = {}): DemoTimeline => {
  const reserved = new Set<number>();
  const beats = (all: DemoBeat[]) =>
    steadyPlayer ? all.filter((beat) => !beat.playerPace) : all;
  return defineDemoTimeline(
    DEMO_LOOP_SECONDS,
    beats([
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
    ]),
    DEMO_ESCORT_STATIONS
  );
};
