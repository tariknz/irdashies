export interface WeatherSample {
  /** iRacing TrackWetness: 1 dry .. 7 extremely wet, 0 unknown. */
  wetness: number;
  /** 0..1 */
  precipitation: number;
  /** Celsius, rounded. */
  trackTemp?: number;
  airTemp?: number;
  /** m/s */
  windSpeed?: number;
}

/** What the card reports; the `headline.` keys of the translation file. */
export type WeatherHeadline =
  | 'conditions'
  | 'update'
  | 'rainStarted'
  | 'rainStopped'
  | 'trackGettingWetter'
  | 'trackDrying'
  | 'trackTempRising'
  | 'trackTempFalling';

// Rain has to pass a higher bar to start than to stop, so precipitation
// hovering near one level cannot flip the popup back and forth.
const RAIN_START = 0.02;
export const RAIN_STOP = 0.005;
const TRACK_TEMP_STEP = 3;

/**
 * What changed since the conditions viewers last saw, as a headline, or
 * undefined when nothing worth a popup happened.
 */
export const describeWeatherChange = (
  seen: WeatherSample,
  now: WeatherSample
): WeatherHeadline | undefined => {
  if (seen.precipitation < RAIN_START && now.precipitation >= RAIN_START) {
    return 'rainStarted';
  }
  if (seen.precipitation > RAIN_STOP && now.precipitation <= RAIN_STOP) {
    return 'rainStopped';
  }
  if (seen.wetness && now.wetness > seen.wetness) return 'trackGettingWetter';
  if (now.wetness && now.wetness < seen.wetness) return 'trackDrying';
  if (seen.trackTemp !== undefined && now.trackTemp !== undefined) {
    const delta = now.trackTemp - seen.trackTemp;
    if (delta >= TRACK_TEMP_STEP) return 'trackTempRising';
    if (delta <= -TRACK_TEMP_STEP) return 'trackTempFalling';
  }
  return undefined;
};
