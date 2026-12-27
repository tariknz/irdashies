import type { LmuRawTelemetry } from './native';

/**
 * How far the player's clock may sit from scoring's within one session. They
 * stay within 0.4 s, or 2.4 s across a hitch.
 */
const MAX_CLOCK_GAP_SECONDS = 5;

/**
 * The clock published as SessionTime and SessionTick.
 *
 * mElapsedTime is absent with no player car (spectating, garage), hence the
 * fallback to scoring's clock. It also lags a session change: while the race
 * loads it still reads the end of qualifying, and a race that opened there
 * would have everything up to that time ignored as already seen.
 */
export function lmuSessionClock(
  raw: Pick<LmuRawTelemetry, 'elapsedTime' | 'currentET'>
): number {
  return typeof raw.elapsedTime === 'number' &&
    raw.elapsedTime >= 0 &&
    !(Math.abs(raw.elapsedTime - raw.currentET) > MAX_CLOCK_GAP_SECONDS)
    ? raw.elapsedTime
    : raw.currentET;
}
