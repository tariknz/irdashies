import { contactDamageBeat } from './demoDamage';
import { playerOffBeat } from './demoPlayerOff';
import {
  DEMO_ESCORT_STATIONS,
  diveBeat,
  regroupBeat,
  threeWideBeat,
} from './demoTraffic';
import { createWreckBeat } from './demoWreck';
import {
  defineDemoTimeline,
  type DemoBeat,
  type DemoTimeline,
} from './timeline';

export const DEMO_LOOP_SECONDS = 240;

const FULL_TURN = Math.PI * 2;
const WIND_VEER = Math.PI / 2;
const WIND_GUST = 0.5;

export const windShiftBeat: DemoBeat = {
  id: 'wind-shift',
  start: 0,
  duration: 60,
  telemetry: (frame, { progress }) => {
    const direction = frame.WindDir?.value[0] ?? 0;
    const velocity = frame.WindVel?.value[0] ?? 0;
    const swing = Math.sin(progress * FULL_TURN);
    const veered = direction + swing * WIND_VEER;
    return {
      WindDir: [((veered % FULL_TURN) + FULL_TURN) % FULL_TURN],
      WindVel: [velocity * (1 + WIND_GUST * Math.sin(progress * Math.PI))],
    };
  },
};

export const createDemoTimeline = (): DemoTimeline =>
  defineDemoTimeline(
    DEMO_LOOP_SECONDS,
    [
      windShiftBeat,
      diveBeat,
      contactDamageBeat,
      threeWideBeat,
      createWreckBeat(),
      playerOffBeat,
      regroupBeat,
    ],
    DEMO_ESCORT_STATIONS
  );
