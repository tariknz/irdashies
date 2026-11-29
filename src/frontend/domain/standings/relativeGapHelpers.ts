import type { ReferenceLap } from '@irdashies/types';
import type { Standings } from './createStandings';
import { interpolateAtPoint } from '@irdashies/utils/referenceLapInterpolation';

const FALLBACK_LAPTIME = 90;
export function getStats(estTime: number, driver: Standings | undefined) {
  return {
    estTime,
    classEstTime: driver?.carClass.estLapTime ?? FALLBACK_LAPTIME,
  };
}

export function calculateClassEstimatedGap(
  carAhead: { estTime: number; classEstTime: number },
  carBehind: { estTime: number; classEstTime: number }
): number {
  // 1. Normalize: Scale the 'Ahead' car's time into 'Behind' car's units
  // Ratio > 1.0 means Behind is Slower (GT3 chasing GTP) -> Gap gets larger
  // Ratio < 1.0 means Behind is Faster (GTP chasing GT3) -> Gap gets smaller
  const scalingRatio = carBehind.classEstTime / carAhead.classEstTime;
  const aheadTimeScaled = carAhead.estTime * scalingRatio;

  const referenceLapTime = carBehind.classEstTime;
  let delta = aheadTimeScaled - carBehind.estTime;

  if (delta < 0) {
    delta += referenceLapTime;
  }
  return delta;
}

/**
 * Calculates the signed time delta between an opponent and the player.
 *
 * The delta is the shortest time distance between the two cars. Will wrap around if distance between cars is more than or equal to half a lap.
 * A positive value indicates the opponent is ahead of the player.
 *
 * @param referenceLap - The performance profile used for interpolation (should be from the chasing car).
 * @param opponentTrackPct - The opponent's current track position (0.0 - 1.0).
 * @param playerTrackPct - The player's current track position (0.0 - 1.0).
 * @returns The time delta in seconds.
 */
export function calculateReferenceDelta(
  referenceLap: ReferenceLap,
  opponentTrackPct: number,
  playerTrackPct: number
): number {
  const timePlayer = interpolateAtPoint(referenceLap, playerTrackPct) ?? 0;
  const timeOpponent = interpolateAtPoint(referenceLap, opponentTrackPct) ?? 0;

  let calculatedDelta = timeOpponent - timePlayer;
  const lapTime = referenceLap.finishTime - referenceLap.startTime;
  const trackPctDiff = opponentTrackPct - playerTrackPct;

  if (trackPctDiff <= -0.5) {
    calculatedDelta += lapTime;
  } else if (trackPctDiff >= 0.5) {
    calculatedDelta -= lapTime;
  }

  return calculatedDelta;
}

/**
 * Calculates the forward time gap from the player to an opponent.
 *
 * This calculates the time it would take to reach the opponent's current position
 * based on the provided reference lap, always looking forward along the track.
 *
 * @param referenceLap - The performance profile used for interpolation (should be from the chasing car).
 * @param opponentTrackPct - The opponent's current normalized track position (0.0 - 1.0).
 * @param playerTrackPct - The player's current normalized track position (0.0 - 1.0).
 * @returns The forward time gap in seconds.
 */
export function calculateReferenceGap(
  referenceLap: ReferenceLap,
  opponentTrackPct: number,
  playerTrackPct: number
): number {
  const timePlayer = interpolateAtPoint(referenceLap, playerTrackPct) ?? 0;
  const timeOpponent = interpolateAtPoint(referenceLap, opponentTrackPct) ?? 0;

  let calculatedDelta = timeOpponent - timePlayer;
  const lapTime = referenceLap.finishTime - referenceLap.startTime;

  if (opponentTrackPct < playerTrackPct) {
    calculatedDelta += lapTime;
  }

  return calculatedDelta;
}
