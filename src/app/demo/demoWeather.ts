import type { DemoBeat, DemoTelemetryPatch } from './timeline';

export const DEMO_WEATHER = {
  airTemp: 22,
  trackTemp: 31,
  windVelocity: 3.2,
  precipitation: 0,
  wetness: 1,
  humidity: 0.45,
} as const;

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

export const DEMO_RAIN_STARTS_AT = 135;
export const DEMO_RAIN_HEAVIEST_AT = 165;
export const DEMO_RAIN_EASES_AT = 190;
export const DEMO_RAIN_STOPS_AT = 212;
export const DEMO_TRACK_WETTER_AT = [155, 180] as const;
export const DEMO_TRACK_DRIER_AT = [235, 270] as const;
const COOLEST_AT = 200;
const WARM_AGAIN_AT = 290;

const HEAVIEST_RAIN = 0.22;
const COOLING = { airTemp: 2.5, trackTemp: 5 };
const WETTEST_HUMIDITY = 0.85;

const ramp = (time: number, from: number, to: number): number =>
  Math.min(1, Math.max(0, (time - from) / (to - from)));

const rainAt = (time: number): number =>
  time < DEMO_RAIN_EASES_AT
    ? ramp(time, DEMO_RAIN_STARTS_AT, DEMO_RAIN_HEAVIEST_AT)
    : 1 - ramp(time, DEMO_RAIN_EASES_AT, DEMO_RAIN_STOPS_AT);

const coolingAt = (time: number): number =>
  time < COOLEST_AT
    ? ramp(time, DEMO_RAIN_STARTS_AT, COOLEST_AT)
    : 1 - ramp(time, DEMO_RAIN_STOPS_AT, WARM_AGAIN_AT);

const wetnessAt = (time: number): number =>
  DEMO_WEATHER.wetness +
  DEMO_TRACK_WETTER_AT.filter((at) => time >= at).length -
  DEMO_TRACK_DRIER_AT.filter((at) => time >= at).length;

export const rainShowerBeat: DemoBeat = {
  id: 'rain-shower',
  start: 125,
  duration: 175,
  telemetry: (_frame, { loopTime }): DemoTelemetryPatch => {
    const rain = rainAt(loopTime);
    const cooling = coolingAt(loopTime);
    const trackTemp = DEMO_WEATHER.trackTemp - COOLING.trackTemp * cooling;
    return {
      Precipitation: [HEAVIEST_RAIN * rain],
      TrackWetness: [wetnessAt(loopTime)],
      AirTemp: [DEMO_WEATHER.airTemp - COOLING.airTemp * cooling],
      TrackTemp: [trackTemp],
      TrackTempCrew: [trackTemp],
      RelativeHumidity: [
        DEMO_WEATHER.humidity +
          (WETTEST_HUMIDITY - DEMO_WEATHER.humidity) * Math.max(rain, cooling),
      ],
    };
  },
};
