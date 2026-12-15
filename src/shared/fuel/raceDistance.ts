import { SessionState } from '../../types/irSdk/enums';

const UNLIMITED_TIME = 604800;

export const hasTimeLimit = (seconds: number): boolean =>
  seconds > 0 && seconds < UNLIMITED_TIME;

export const isPreGreen = (state: number): boolean =>
  state >= SessionState.GetInCar && state < SessionState.Racing;

// Until the first crossing, project whole laps. The grid countdown is
// unrelated to race duration and the clock can still read -1 at green.
export const raceStartTimeRemaining = (
  sessionType: string | undefined,
  state: number,
  lap: number,
  timeRemaining: number,
  timeTotal: number
): number | undefined => {
  if (sessionType !== 'Race') return undefined;
  if (isPreGreen(state)) {
    // In fixed-lap LMU races the total can be the formation end clock.
    return timeRemaining === UNLIMITED_TIME ? UNLIMITED_TIME : timeTotal;
  }
  if (state === SessionState.Racing && lap === 0) {
    return timeRemaining === -1 ? timeTotal : timeRemaining;
  }
};
