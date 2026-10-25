import {
  angleForBucket,
  projectEnvelopePoint,
  projectGPoint,
} from '@irdashies/domain/grip/gripMath';
import {
  trailIndex,
  type TrailBuffer,
} from '@irdashies/domain/grip/trailBuffer';

/** Side of the square SVG viewBox. The plot is drawn around its centre. */
export const VIEW_SIZE = 200;
/** Radius of the plot's outer rim, in viewBox units, leaving a small margin. */
export const PLOT_RADIUS = 94;

const fmt = (n: number): string => n.toFixed(1);

/**
 * Closed outline through every envelope bucket, as an SVG path `d` string,
 * centred on the origin.
 */
export const buildEnvelopePath = (
  maxByBucket: readonly number[],
  maxG: number,
  radius: number
): string => {
  let d = '';
  for (let i = 0; i < maxByBucket.length; i += 1) {
    const point = projectEnvelopePoint(
      maxByBucket[i],
      angleForBucket(i, maxByBucket.length),
      maxG,
      radius
    );
    d += `${i === 0 ? 'M' : 'L'}${fmt(point.x)} ${fmt(point.y)}`;
  }
  return `${d}Z`;
};

/**
 * One fade band of the trail: the slice of the trail's segments belonging to
 * `band` of `bandCount`, oldest band first. Neighbouring bands share their
 * boundary point so the trail reads as one continuous line. Empty when the
 * trail is too short to give this band a segment.
 */
export const buildTrailBandPath = (
  trail: TrailBuffer,
  band: number,
  bandCount: number,
  maxG: number,
  radius: number
): string => {
  if (trail.count < 2) return '';
  const segments = trail.count - 1;
  const from = Math.floor((band * segments) / bandCount);
  const to = Math.floor(((band + 1) * segments) / bandCount);
  if (to <= from) return '';

  let d = '';
  for (let n = from; n <= to; n += 1) {
    const slot = trailIndex(trail, n);
    const point = projectGPoint(trail.xs[slot], trail.ys[slot], maxG, radius);
    d += `${n === from ? 'M' : 'L'}${fmt(point.x)} ${fmt(point.y)}`;
  }
  return d;
};
