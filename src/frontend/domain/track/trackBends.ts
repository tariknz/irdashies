/**
 * The bends of a track, read from the shape of its map, for tracks whose
 * corners are not in the bundled track data.
 *
 * Against the 70 iRacing and 29 LMU layouts that do have corner data, 91% and
 * 87% of the known corners have a bend within 30 m, and 93% and 97% of the
 * bends lie in a known corner.
 */

import type { LovelyTrackSection } from '@irdashies/types';
import {
  buildTrackGeometry,
  type TrackGeometry,
  type TrackPathData,
} from './trackGeometry';

/** Metres between points, and how far the hand-traced drawing is smoothed. */
const SHAPE = { sampleSpacing: 4, smoothing: 24 };

/** The heading change is measured over this many metres before and after. */
const HEADING_SPAN_M = 15;

/** A wider curve than this is driven as a straight. */
const MAX_RADIUS_M = 400;

/** A bend turns at least this much in total: 15 degrees. */
const MIN_TURN_RAD = (15 * Math.PI) / 180;

/** Two bends the same way with no more than this between them are one. */
const MERGE_GAP_M = 40;

/** Road added before and after a bend, for the corner's entry and exit. */
const MARGIN_M = 30;

/**
 * Where a corner next to the start line begins. A lap's first sample lands up
 * to a few metres past the line, and a corner is only timed from its start. Its
 * last sample falls as far short of the line, so a corner that ends this close
 * to it ends on it, where the crossing completes the timing.
 */
const FIRST_SAMPLE_M = 5;

/** Shorter than this, what is left of a bend cut at the line is no corner. */
const MIN_LENGTH_M = 20;

/** A corner of half a lap cannot be compared; a longer bend is split. */
const MAX_LAP_FRACTION = 0.45;

export interface TrackBend {
  startM: number;
  endM: number;
}

const wrapAngle = (angle: number) =>
  Math.atan2(Math.sin(angle), Math.cos(angle));

/** Signed curvature (1/m) at every sample of the geometry. */
const curvatures = ({
  xs,
  ys,
  count,
  trackLength,
}: TrackGeometry): Float64Array => {
  const spacingM = trackLength / count;
  const span = Math.max(1, Math.round(HEADING_SPAN_M / spacingM));
  const heading = (from: number) => {
    const to = (from + span) % count;
    return Math.atan2(ys[to] - ys[from], xs[to] - xs[from]);
  };
  const result = new Float64Array(count);
  for (let i = 0; i < count; i += 1) {
    const turned = wrapAngle(heading(i) - heading((i - span + count) % count));
    result[i] = turned / (span * spacingM);
  }
  return result;
};

/**
 * Bends as they are on the road, in metres from `originM`: the straightest
 * point, so that no bend is cut where the search starts.
 */
const findBends = (
  geometry: TrackGeometry
): { originM: number; bends: TrackBend[] } => {
  const curvature = curvatures(geometry);
  const { count } = geometry;
  const spacingM = geometry.trackLength / count;
  let origin = 0;
  for (let i = 1; i < count; i += 1) {
    if (Math.abs(curvature[i]) < Math.abs(curvature[origin])) origin = i;
  }

  const found: { from: number; to: number; side: number; turn: number }[] = [];
  for (let i = 0; i < count; i += 1) {
    const value = curvature[(origin + i) % count];
    if (Math.abs(value) <= 1 / MAX_RADIUS_M) continue;
    const side = Math.sign(value);
    const turn = Math.abs(value) * spacingM;
    const last = found[found.length - 1];
    if (last?.side === side && (i - last.to) * spacingM <= MERGE_GAP_M) {
      last.to = i;
      last.turn += turn;
    } else {
      found.push({ from: i, to: i, side, turn });
    }
  }
  return {
    originM: origin * spacingM,
    bends: found
      .filter(({ turn }) => turn >= MIN_TURN_RAD)
      .map(({ from, to }) => ({
        startM: from * spacingM,
        endM: to * spacingM,
      })),
  };
};

/**
 * A bend placed in one lap. One that crosses the start line is cut there and
 * its longer part kept, because a corner cannot be timed across two laps. Both
 * parts are kept of a bend too long to be one corner: on a short oval the whole
 * lap can be one bend, and the shorter part is then a whole end of the track.
 */
const cutAtLine = (
  { startM, endM }: TrackBend,
  trackLengthM: number
): TrackBend[] => {
  if (startM >= trackLengthM) {
    return [{ startM: startM - trackLengthM, endM: endM - trackLengthM }];
  }
  if (endM <= trackLengthM) return [{ startM, endM }];
  const before = { startM, endM: trackLengthM };
  const after = { startM: 0, endM: endM - trackLengthM };
  if (endM - startM > trackLengthM * MAX_LAP_FRACTION) return [before, after];
  return [after.endM > trackLengthM - startM ? after : before];
};

/**
 * The corners of a track in lap order, from its map; none overlap, and none
 * crosses the start line.
 */
export const trackBends = (
  path: TrackPathData,
  trackLengthM: number
): TrackBend[] => {
  const geometry = buildTrackGeometry(path, trackLengthM, SHAPE);
  if (!geometry) return [];
  const { originM, bends } = findBends(geometry);

  // With the margins on. Where two would overlap they meet midway.
  const withMargins = bends.map(({ startM, endM }, i) => {
    const beforeM =
      i > 0 ? startM - bends[i - 1].endM : Number.POSITIVE_INFINITY;
    const afterM =
      i + 1 < bends.length
        ? bends[i + 1].startM - endM
        : Number.POSITIVE_INFINITY;
    return {
      startM: originM + Math.max(0, startM - Math.min(MARGIN_M, beforeM / 2)),
      endM:
        originM + Math.min(trackLengthM, endM + Math.min(MARGIN_M, afterM / 2)),
    };
  });

  return withMargins
    .flatMap((bend) => cutAtLine(bend, trackLengthM))
    .map(({ startM, endM }) => ({
      startM: Math.max(FIRST_SAMPLE_M, startM),
      endM: endM > trackLengthM - FIRST_SAMPLE_M ? trackLengthM : endM,
    }))
    .filter(({ startM, endM }) => endM - startM >= MIN_LENGTH_M)
    .flatMap(({ startM, endM }) => {
      const parts = Math.ceil(
        (endM - startM) / (trackLengthM * MAX_LAP_FRACTION)
      );
      const partM = (endM - startM) / parts;
      return Array.from({ length: parts }, (_, i) => ({
        startM: startM + i * partM,
        // Adding the parts up can miss the end by a rounding error, and a
        // corner that ends at the line is only timed when it ends exactly there.
        endM: i === parts - 1 ? endM : startM + (i + 1) * partM,
      }));
    })
    .sort((a, b) => a.startM - b.startM);
};

/** The bends in the shape the bundled track data has, numbered in lap order. */
export const bendSections = (
  bends: readonly TrackBend[],
  trackLengthM: number
): LovelyTrackSection[] =>
  bends.map(({ startM, endM }, i) => ({
    section_id: `map-${i + 1}`,
    name: `T${i + 1}`,
    type: 'corner',
    start_pct: startM / trackLengthM,
    end_pct: endM / trackLengthM,
    length_pct: (endM - startM) / trackLengthM,
  }));
