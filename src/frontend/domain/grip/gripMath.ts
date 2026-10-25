/**
 * Pure geometry for the Grip widget's friction circle (G-G diagram): lateral
 * (x) against longitudinal (y) acceleration, plus the bucketed envelope of
 * the biggest magnitude recorded at each angle around the circle.
 *
 * Angle convention throughout: 0 rad points straight ahead (pure
 * acceleration) and increases clockwise through pure braking at +/-pi — the
 * same way a driver reads the circle (forward = up, right = right).
 */

/** Standard gravity, m/s^2 per g. LatAccel/LongAccel are reported in m/s^2. */
export const METERS_PER_SECOND_SQUARED_PER_G = 9.80665;

/** Converts a raw telemetry acceleration (m/s^2) to g. */
export const msToG = (accelMs2: number): number =>
  accelMs2 / METERS_PER_SECOND_SQUARED_PER_G;

/**
 * Buckets the envelope is tracked in, fixed and never resized. Together with
 * one float per bucket this is the store's entire memory footprint (R3.2):
 * GRIP_ENVELOPE_BUCKET_COUNT numbers, however long a session runs. 5 degrees
 * per bucket is smooth enough for a friction-circle outline at overlay size.
 */
export const GRIP_ENVELOPE_BUCKET_COUNT = 72;

/**
 * Converts a raw LatAccel (m/s^2) to g on the plot's lateral axis. iRacing
 * reports lateral acceleration positive to the left; the plot reads like the
 * driver does, with a right-hand corner pushing the dot right, so the sign is
 * flipped here. This is the one place that convention lives.
 */
export const latAccelToG = (latAccelMs2: number): number => -msToG(latAccelMs2);

const TWO_PI = Math.PI * 2;

/** Angle of a lat/long g-force pair, radians; 0 = forward, clockwise positive. */
export const gForceAngle = (latG: number, longG: number): number =>
  Math.atan2(latG, longG);

/** Magnitude of a lat/long g-force pair, in g. */
export const gForceMagnitude = (latG: number, longG: number): number =>
  Math.hypot(latG, longG);

/** Which envelope bucket an angle (any real number of radians) falls into. */
export const bucketForAngle = (
  angleRad: number,
  bucketCount = GRIP_ENVELOPE_BUCKET_COUNT
): number => {
  const normalized = ((angleRad % TWO_PI) + TWO_PI) % TWO_PI;
  const bucket = Math.floor((normalized / TWO_PI) * bucketCount);
  // Only reachable if floating-point error pushes normalized to ~TWO_PI.
  return bucket >= bucketCount ? bucketCount - 1 : bucket;
};

/** Angle, radians, of the centre of one envelope bucket. */
export const angleForBucket = (
  bucket: number,
  bucketCount = GRIP_ENVELOPE_BUCKET_COUNT
): number => ((bucket + 0.5) / bucketCount) * TWO_PI;

export interface ScreenPoint {
  x: number;
  y: number;
}

/**
 * Projects a lat/long g-force pair onto a circle of `pixelRadius` centred on
 * the origin, clamped to `maxG` so a crash spike sits on the rim rather than
 * stretching the plot. Lateral is screen-right; longitudinal is screen-up
 * (forward), so y is inverted for SVG's y-down coordinate space.
 */
export const projectGPoint = (
  latG: number,
  longG: number,
  maxG: number,
  pixelRadius: number
): ScreenPoint => {
  if (maxG <= 0) return { x: 0, y: 0 };
  const scale = pixelRadius / maxG;
  const magnitude = gForceMagnitude(latG, longG);
  if (magnitude <= maxG || magnitude === 0) {
    return { x: latG * scale, y: -longG * scale };
  }
  const clamp = maxG / magnitude;
  return { x: latG * clamp * scale, y: -longG * clamp * scale };
};

/**
 * Projects one envelope bucket (an angle and its recorded magnitude) the same
 * way as `projectGPoint`, for drawing the envelope polygon.
 */
export const projectEnvelopePoint = (
  magnitudeG: number,
  angleRad: number,
  maxG: number,
  pixelRadius: number
): ScreenPoint => {
  if (maxG <= 0) return { x: 0, y: 0 };
  const clamped = Math.min(magnitudeG, maxG);
  const scale = pixelRadius / maxG;
  return {
    x: Math.sin(angleRad) * clamped * scale,
    y: -Math.cos(angleRad) * clamped * scale,
  };
};
