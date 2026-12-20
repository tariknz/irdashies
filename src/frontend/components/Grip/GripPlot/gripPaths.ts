import { curveBasis, curveBasisClosed, line } from 'd3-shape';
import {
  angleForBucket,
  projectEnvelopePoint,
  projectGPoint,
  type ScreenPoint,
} from '@irdashies/domain/grip/gripMath';
import {
  trailIndex,
  type TrailBuffer,
} from '@irdashies/domain/grip/trailBuffer';

/** Side of the square SVG viewBox. The plot is drawn around its centre. */
export const VIEW_SIZE = 200;
/** Radius of the plot's outer rim, in viewBox units, leaving a small margin. */
export const PLOT_RADIUS = 94;

const trailLine = line<ScreenPoint>()
  .x((p) => p.x)
  .y((p) => p.y)
  .digits(1)
  .curve(curveBasis);

const envelopeLine = line<ScreenPoint>()
  .x((p) => p.x)
  .y((p) => p.y)
  .digits(1)
  .curve(curveBasisClosed);

/**
 * Points of the envelope outline, one per bucket that has recorded anything.
 * Empty buckets are left out rather than drawn at the centre, so the outline
 * bridges a gap between its neighbours instead of dipping to the origin.
 */
export const envelopePoints = (
  maxByBucket: readonly number[],
  maxG: number,
  radius: number
): ScreenPoint[] => {
  const points: ScreenPoint[] = [];
  for (let i = 0; i < maxByBucket.length; i += 1) {
    if (!(maxByBucket[i] > 0)) continue;
    points.push(
      projectEnvelopePoint(
        maxByBucket[i],
        angleForBucket(i, maxByBucket.length),
        maxG,
        radius
      )
    );
  }
  return points;
};

/**
 * Points of one fade band of the trail: the slice of the trail's segments
 * belonging to `band` of `bandCount`, oldest band first. Neighbouring bands
 * share their boundary point so the trail reads as one continuous line. Empty
 * when the trail is too short to give this band a segment.
 */
export const trailBandPoints = (
  trail: TrailBuffer,
  band: number,
  bandCount: number,
  maxG: number,
  radius: number
): ScreenPoint[] => {
  if (trail.count < 2) return [];
  const segments = trail.count - 1;
  const from = Math.floor((band * segments) / bandCount);
  const to = Math.floor(((band + 1) * segments) / bandCount);
  if (to <= from) return [];

  const points: ScreenPoint[] = [];
  for (let n = from; n <= to; n += 1) {
    const slot = trailIndex(trail, n);
    points.push(projectGPoint(trail.xs[slot], trail.ys[slot], maxG, radius));
  }
  return points;
};

/** Closed, rounded SVG path through the envelope's recorded buckets. */
export const buildEnvelopePath = (
  maxByBucket: readonly number[],
  maxG: number,
  radius: number
): string => envelopeLine(envelopePoints(maxByBucket, maxG, radius)) ?? '';

/** Rounded SVG path for one fade band of the trail; empty when it has none. */
export const buildTrailBandPath = (
  trail: TrailBuffer,
  band: number,
  bandCount: number,
  maxG: number,
  radius: number
): string =>
  trailLine(trailBandPoints(trail, band, bandCount, maxG, radius)) ?? '';
