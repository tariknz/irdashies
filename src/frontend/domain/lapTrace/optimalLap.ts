/**
 * The pieces of a lap an optimal lap is assembled from.
 *
 * A lap is cut into segments, one per corner, with each cut midway along the
 * road between two corners. A segment therefore holds the approach, the
 * braking zone, the corner and its exit. Cutting at the corners' own ends
 * would be wrong twice over: a corner starts after its brake point, so the
 * braking would come from another lap and the brake countdown would cue the
 * wrong spot; and exit speed decides the time down the next straight, so a
 * corner taken slowly onto it could win while the straight came from a lap
 * that left the corner faster, giving a trace nobody could drive.
 *
 * The segment that spans the start/finish line is two segments, one each
 * side, since every lap begins at the line.
 */

import type { LapTraceSamples } from '@irdashies/types';
import {
  MIN_VALID_SPEED_MS,
  indexAtOrBefore,
  minOver,
  normalisePct,
  samplesCover,
  valueAtDistance,
} from '@irdashies/shared/lapTrace/lapSamples';

/** Cuts closer than this to each other, or to the line, are merged away. */
export const MIN_SEGMENT_M = 20;

export interface SegmentSpan {
  startM: number;
  endM: number;
}

/** Where a corner starts and ends, as fractions of the lap. */
export interface CornerExtent {
  start_pct: number;
  end_pct: number;
}

/**
 * The segments of a lap, in order, covering [0, trackLengthM] without gaps.
 * Empty when the track length or the corners are unknown.
 */
export function segmentSpans(
  corners: readonly CornerExtent[],
  trackLengthM: number
): SegmentSpan[] {
  if (!(trackLengthM > 0) || corners.length === 0) return [];
  const lengthM = trackLengthM;

  const cuts: number[] = [];
  for (let i = 0; i < corners.length; i += 1) {
    const endM = normalisePct(corners[i].end_pct) * lengthM;
    let nextStartM =
      normalisePct(corners[(i + 1) % corners.length].start_pct) * lengthM;
    while (nextStartM < endM) nextStartM += lengthM;
    cuts.push(((endM + nextStartM) / 2) % lengthM);
  }
  cuts.sort((a, b) => a - b);

  const kept: number[] = [];
  for (const cut of cuts) {
    if (cut < MIN_SEGMENT_M || cut > lengthM - MIN_SEGMENT_M) continue;
    const last = kept[kept.length - 1];
    if (last !== undefined && cut - last < MIN_SEGMENT_M) continue;
    kept.push(cut);
  }

  const points = [0, ...kept, lengthM];
  const spans: SegmentSpan[] = [];
  for (let i = 0; i + 1 < points.length; i += 1) {
    spans.push({ startM: points[i], endM: points[i + 1] });
  }
  return spans;
}

/** One row of a lap's samples. */
export interface SamplePoint {
  distanceM: number;
  timeSec: number;
  throttle: number;
  brake: number;
  speed: number;
  gear: number;
  absActive: number;
}

/** A segment's samples, timed from 0 at its start, and how long it took. */
export interface SegmentSlice {
  samples: LapTraceSamples;
  durationSec: number;
}

export interface MeasuredSegment extends SegmentSlice {
  /** The lap's own time at the segment's start. */
  startTimeSec: number;
}

const FIELDS = [
  'distanceM',
  'timeSec',
  'throttle',
  'brake',
  'speed',
  'gear',
  'absActive',
] as const;

const emptySamples = (length: number): LapTraceSamples => ({
  length,
  distanceM: new Float32Array(length),
  timeSec: new Float32Array(length),
  throttle: new Float32Array(length),
  brake: new Float32Array(length),
  speed: new Float32Array(length),
  gear: new Float32Array(length),
  absActive: new Float32Array(length),
});

const setRow = (
  target: LapTraceSamples,
  row: number,
  point: SamplePoint
): void => {
  for (const field of FIELDS) target[field][row] = point[field];
};

const rowOf = (samples: LapTraceSamples, i: number): SamplePoint => ({
  distanceM: samples.distanceM[i],
  timeSec: samples.timeSec[i],
  throttle: samples.throttle[i],
  brake: samples.brake[i],
  speed: samples.speed[i],
  gear: samples.gear[i],
  absActive: samples.absActive[i],
});

const scratch = new Float32Array(1);
const scratchBits = new Int32Array(scratch.buffer);

/** The Float32 next to `value`, towards +Infinity when `up`. */
const nextFloat32 = (value: number, up: boolean): number => {
  scratch[0] = value;
  if (scratch[0] === 0) return Math.fround(up ? 1e-45 : -1e-45);
  scratchBits[0] += up === scratch[0] > 0 ? 1 : -1;
  return scratch[0];
};

/**
 * `d` as the Float32 a window will hold, kept at or beyond `bound`.
 * Rounding to the nearest Float32 can put a stand-in row just inside the
 * stretch it reaches past: a stored lap's lead-out at a track length of
 * 5216.9 m is held as 5216.8999 m, and the last segment would no longer be
 * covered.
 */
const float32Reaching = (d: number, bound: number, up: boolean): number => {
  const held = Math.fround(d);
  return (up ? held < bound : held > bound) ? nextFloat32(held, up) : held;
};

/**
 * The samples around [startM, endM], from the one at or before its start to
 * the one at or after its end. `leadIn` and `leadOut` stand in where the lap
 * itself stops short: the last row of the lap before, and the first row of
 * the lap after, each placed in this lap's distance and time. Null when the
 * stretch is not reached at both ends.
 */
export const segmentWindow = (
  samples: LapTraceSamples,
  startM: number,
  endM: number,
  leadIn: SamplePoint | null,
  leadOut: SamplePoint | null
): LapTraceSamples | null => {
  const n = samples.length;
  const from = n > 0 ? indexAtOrBefore(samples, startM) : -1;
  const useLeadIn = from < 0;
  if (useLeadIn && !(leadIn && leadIn.distanceM <= startM)) return null;

  let to = n - 1;
  if (n > 0) {
    const atOrBefore = indexAtOrBefore(samples, endM);
    to =
      atOrBefore >= 0 && samples.distanceM[atOrBefore] >= endM
        ? atOrBefore
        : atOrBefore + 1;
  }
  const useLeadOut = n === 0 || to >= n;
  if (useLeadOut && !(leadOut && leadOut.distanceM >= endM)) return null;

  const first = Math.max(from, 0);
  const last = Math.min(to, n - 1);
  const own = n > 0 ? last - first + 1 : 0;
  const window = emptySamples(own + (useLeadIn ? 1 : 0) + (useLeadOut ? 1 : 0));
  let row = 0;
  if (useLeadIn && leadIn) {
    setRow(window, row++, {
      ...leadIn,
      distanceM: float32Reaching(leadIn.distanceM, startM, false),
    });
  }
  for (let i = first; i <= last && n > 0; i += 1) {
    setRow(window, row++, rowOf(samples, i));
  }
  if (useLeadOut && leadOut) {
    setRow(window, row, {
      ...leadOut,
      distanceM: float32Reaching(leadOut.distanceM, endM, true),
    });
  }
  return window;
};

/** A row at distance `d`: pedals, speed and time interpolated, gear held. */
const pointAt = (samples: LapTraceSamples, d: number): SamplePoint => {
  const held = Math.max(indexAtOrBefore(samples, d), 0);
  return {
    distanceM: d,
    timeSec: valueAtDistance(samples, samples.timeSec, d),
    throttle: valueAtDistance(samples, samples.throttle, d),
    brake: valueAtDistance(samples, samples.brake, d),
    speed: valueAtDistance(samples, samples.speed, d),
    gear: samples.gear[held],
    absActive: samples.absActive[held],
  };
};

/**
 * Measure one segment of a lap and copy it out, timed from 0 at its start.
 *
 * Null whenever the result would not be a time the car actually set: the lap
 * did not reach both ends, skipped part of the stretch, crawled through it,
 * or the numbers do not add up.
 */
export function measureSegment(
  samples: LapTraceSamples,
  span: SegmentSpan,
  leadIn: SamplePoint | null = null,
  leadOut: SamplePoint | null = null
): MeasuredSegment | null {
  const { startM, endM } = span;
  const window = segmentWindow(samples, startM, endM, leadIn, leadOut);
  if (!window || !samplesCover(window, startM, endM)) return null;

  const start = pointAt(window, startM);
  const end = pointAt(window, endM);
  const durationSec = end.timeSec - start.timeSec;
  if (!Number.isFinite(durationSec) || durationSec <= 0) return null;
  if (!(minOver(window, window.speed, startM, endM) > MIN_VALID_SPEED_MS)) {
    return null;
  }

  let interior = 0;
  for (let i = 0; i < window.length; i += 1) {
    const d = window.distanceM[i];
    if (d > startM && d < endM) interior += 1;
  }
  const slice = emptySamples(interior + 2);
  let row = 0;
  setRow(slice, row++, { ...start, timeSec: 0 });
  for (let i = 0; i < window.length; i += 1) {
    const d = window.distanceM[i];
    if (!(d > startM && d < endM)) continue;
    const point = rowOf(window, i);
    setRow(slice, row++, { ...point, timeSec: point.timeSec - start.timeSec });
  }
  setRow(slice, row, { ...end, timeSec: durationSec });

  return { samples: slice, durationSec, startTimeSec: start.timeSec };
}

/**
 * Join segments, in lap order, into one lap's samples.
 *
 * Each segment contributes all but its last row: the next segment starts at
 * that same distance with a row of its own. The final row, at the line
 * itself, is left out so every distance stays inside [0, trackLengthM). Time
 * runs on from one segment to the next, so the lap ends at the sum of their
 * durations.
 */
export function stitchSegments(
  slices: readonly SegmentSlice[]
): LapTraceSamples {
  let capacity = 0;
  for (const slice of slices) capacity += Math.max(slice.samples.length - 1, 0);
  const out = emptySamples(capacity);

  let row = 0;
  let offsetSec = 0;
  let lastM = Number.NEGATIVE_INFINITY;
  for (const slice of slices) {
    const { samples } = slice;
    for (let i = 0; i < samples.length - 1; i += 1) {
      const d = samples.distanceM[i];
      if (!(d > lastM)) continue;
      const point = rowOf(samples, i);
      setRow(out, row++, { ...point, timeSec: point.timeSec + offsetSec });
      lastM = d;
    }
    offsetSec += slice.durationSec;
  }
  if (row === capacity) return out;
  return {
    length: row,
    distanceM: out.distanceM.slice(0, row),
    timeSec: out.timeSec.slice(0, row),
    throttle: out.throttle.slice(0, row),
    brake: out.brake.slice(0, row),
    speed: out.speed.slice(0, row),
    gear: out.gear.slice(0, row),
    absActive: out.absActive.slice(0, row),
  };
}

/** The first sample of a stored lap, one lap later, to bracket the finish. */
export function referenceLeadOut(
  samples: LapTraceSamples,
  lapTimeSec: number,
  trackLengthM: number
): SamplePoint | null {
  if (!samples.length || !(lapTimeSec > 0)) return null;
  const first = rowOf(samples, 0);
  return {
    ...first,
    distanceM: first.distanceM + trackLengthM,
    timeSec: first.timeSec + lapTimeSec,
  };
}

/**
 * Cut a whole lap, such as a stored optimal lap, back into segments.
 *
 * The lap is treated as one in a run of identical laps, so the segments at
 * the line measure across it to its own first and last rows. Null for a
 * segment the lap does not cover.
 */
export function splitIntoSegments(
  samples: LapTraceSamples,
  lapTimeSec: number,
  spans: readonly SegmentSpan[],
  trackLengthM: number
): (SegmentSlice | null)[] {
  const n = samples.length;
  const leadOut = referenceLeadOut(samples, lapTimeSec, trackLengthM);
  if (!leadOut) return spans.map(() => null);
  const lastRow = rowOf(samples, n - 1);
  const leadIn: SamplePoint = {
    ...lastRow,
    distanceM: lastRow.distanceM - trackLengthM,
    timeSec: lastRow.timeSec - lapTimeSec,
  };
  return spans.map((span) => {
    const measured = measureSegment(samples, span, leadIn, leadOut);
    return measured
      ? { samples: measured.samples, durationSec: measured.durationSec }
      : null;
  });
}
