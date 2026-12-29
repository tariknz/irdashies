/**
 * How fast a lap arrived at a corner: the highest speed just before it braked.
 */

import {
  MAX_SAMPLE_GAP_M,
  indexAtOrBefore,
  maxOver,
  samplesCover,
} from '@irdashies/shared/lapTrace/lapSamples';
import type { LapTraceSamples } from '@irdashies/types';
import type { CornerRange } from './cornerComparison';
import { slowestPointM } from './detectedCorners';

/**
 * How far before the brake point the top speed is looked for. The car is
 * normally fastest at the brake point itself. This also catches a driver who
 * lifts first, or who eases off and brakes again, which would otherwise read
 * the speed halfway through the braking.
 */
export const TOP_SPEED_WINDOW_M = 100;

/**
 * Each lap is measured before its own brake point, so a driver who brakes later
 * and is still accelerating there shows a higher speed.
 *
 * `previousCorner` keeps the approach to the corner before out of it: through
 * esses that lies less than TOP_SPEED_WINDOW_M back, so only the track after
 * its slowest point counts.
 *
 * Null when the lap has no samples for the whole stretch, as after a tow. Only
 * the start line may cut it short: no lap holds the track before it.
 */
export const topBrakingSpeedMs = (
  samples: LapTraceSamples,
  brakePointM: number,
  previousCorner: CornerRange | null
): number | null => {
  if (samples.length < 2 || indexAtOrBefore(samples, brakePointM) < 0) {
    return null;
  }
  const firstM = samples.distanceM[0];
  let fromM = Math.max(0, brakePointM - TOP_SPEED_WINDOW_M);
  if (previousCorner && previousCorner.startM < brakePointM) {
    const slowestM = slowestPointM(
      samples,
      Math.max(firstM, previousCorner.startM),
      Math.min(previousCorner.endM, brakePointM)
    );
    // A lap that starts inside that corner may have been slowest before it.
    if (slowestM > firstM) fromM = Math.max(fromM, slowestM);
  }
  if (fromM < firstM) {
    if (firstM > MAX_SAMPLE_GAP_M) return null;
    fromM = firstM;
  }
  if (!samplesCover(samples, fromM, brakePointM)) return null;
  const topMs = maxOver(samples, samples.speed, fromM, brakePointM);
  return Number.isFinite(topMs) ? topMs : null;
};

/** Positive means the driver arrived faster. Null when either value is missing. */
export const compareTopBrakingSpeed = ({
  driverSamples,
  referenceSamples,
  driverBrakeM,
  referenceBrakeM,
  previousCorner,
}: {
  driverSamples: LapTraceSamples;
  referenceSamples: LapTraceSamples;
  /** Null when the driver did not brake for the corner. */
  driverBrakeM: number | null;
  referenceBrakeM: number;
  previousCorner: CornerRange | null;
}): number | null => {
  if (driverBrakeM === null) return null;
  const driverMs = topBrakingSpeedMs(
    driverSamples,
    driverBrakeM,
    previousCorner
  );
  const referenceMs = topBrakingSpeedMs(
    referenceSamples,
    referenceBrakeM,
    previousCorner
  );
  return driverMs === null || referenceMs === null
    ? null
    : driverMs - referenceMs;
};
