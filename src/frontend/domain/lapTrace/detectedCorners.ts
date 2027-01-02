/**
 * Corners found from the driver's own braking, for tracks whose corners are not
 * in the bundled track data.
 *
 * Every clean lap is judged once, after the line. A braking zone seen on
 * CONFIRM_LAPS clean laps in a row becomes a corner; a corner the driver no
 * longer brakes for is removed. The laps judged are the driver's own, never the
 * reference, which may be imported or change on any lap. Until there are enough
 * of them, the panel can list an imported lap's corners: see cornersFromLap.
 */

import type {
  DetectedCorner,
  DetectedCorners,
  LapTraceEvents,
  LapTraceSamples,
  LovelyTrackSection,
} from '@irdashies/types';
import {
  indexAtOrBefore,
  maxOver,
  valueAtDistance,
} from '@irdashies/shared/lapTrace/lapSamples';
import { MAX_DETECTED_CORNERS } from '@irdashies/shared/lapTrace/detectedCornersRecord';
import { PEDAL_ON_THRESHOLD } from '@irdashies/utils/lapTrace/pedalEvents';
import {
  BRAKE_CUE_ZONE_SEARCH_M,
  selectBrakeCuePoints,
} from './brakeCuePoints';
import { MIN_CORNER_LENGTH_M } from './cornerComparison';

/** Clean laps in a row a braking zone must show on to become a corner. */
export const CONFIRM_LAPS = 3;

/** Laps slower than this share of the best lap neither add nor remove corners. */
export const MAX_LAP_TIME_RATIO = 1.07;

/**
 * How far apart two laps can slow down and still mean the same corner. In a
 * long corner the slowest point moves further than this from lap to lap, so
 * laps whose braking overlaps match too.
 */
export const CORNER_MATCH_M = 50;

/**
 * Speed regained before braking again that makes it another corner, in m/s
 * (~15 km/h). Below it the driver eased off and braked again in the same one.
 * On recorded laps of Road America, Laguna Seca and four Garage 61 tracks the
 * car regained at most 9 km/h within a corner and at least 25 km/h before the
 * next. A chicane taken without speeding up between its halves is one corner.
 */
export const NEXT_CORNER_SPEED_GAIN_MS = 4.2;

/** Track counted as the corner before its brake point and after its slowest. */
export const CORNER_MARGIN_M = 100;

/**
 * Most of a lap that margin may take. On a quarter-mile oval 100 m either side
 * makes a corner over half the lap, which is never compared.
 */
const MAX_MARGIN_LAP_FRACTION = 0.1;

/**
 * Most of a lap a corner may cover. One over half the lap is never compared, so
 * a long braking zone on a short lap gets a smaller margin.
 */
const MAX_STRETCH_LAP_FRACTION = 0.45;

/**
 * Where a corner next to the start line begins. A lap's first sample lands up
 * to a few metres past the line, and a corner is only timed from its start. Its
 * last sample falls as far short of the line, so a corner that ends this close
 * to it ends on it, where the crossing completes the timing.
 */
const FIRST_SAMPLE_M = 5;

/**
 * Track kept before a corner's brake point when the corner before it was
 * confirmed with its slowest point further on than that. A driver who brakes
 * there a little earlier than usual still brakes inside the corner.
 */
const MIN_BRAKE_ROOM_M = 20;

/** Shortest stretch left to a corner by the next one: just over the minimum. */
const MIN_STRETCH_M = MIN_CORNER_LENGTH_M + 1;

/**
 * How far before a detected corner its brake point may sit. The corner already
 * includes the run-up to its braking; only the metres left out after the line
 * are missing from it.
 */
export const DETECTED_BRAKE_LOOKBACK_M = FIRST_SAMPLE_M;

export const NO_DETECTED_CORNERS: DetectedCorners = { corners: [], laps: 0 };

export interface JudgedLap {
  samples: LapTraceSamples;
  events: LapTraceEvents;
  trackLengthM: number;
}

/** Whether a lap is quick enough to judge, against the best lap before it. */
export const isLapJudged = (lapTimeSec: number, bestLapTimeSec: number) =>
  lapTimeSec > 0 && !(lapTimeSec > bestLapTimeSec * MAX_LAP_TIME_RATIO);

export const isConfirmed = (corner: DetectedCorner) =>
  corner.laps >= CONFIRM_LAPS;

interface BrakingZone {
  brakeM: number;
  slowestM: number;
}

/** Where the car is slowest over [fromM, toM]. */
export const slowestPointM = (
  samples: LapTraceSamples,
  fromM: number,
  toM: number
): number => {
  let slowestM = fromM;
  let slowest = valueAtDistance(samples, samples.speed, fromM);
  for (
    let i = indexAtOrBefore(samples, fromM) + 1;
    i < samples.length && samples.distanceM[i] <= toM;
    i += 1
  ) {
    if (samples.speed[i] < slowest) {
      slowest = samples.speed[i];
      slowestM = samples.distanceM[i];
    }
  }
  // Still slowing down at the end, which can lie between two samples.
  return valueAtDistance(samples, samples.speed, toM) < slowest
    ? toM
    : slowestM;
};

/**
 * The lap's braking zones, in order, one per corner however often the driver
 * brakes in it. One that crosses the line is left out.
 */
const brakingZones = (lap: JudgedLap, minPeak: number): BrakingZone[] => {
  const { samples, events } = lap;
  const brakeOnM = selectBrakeCuePoints(lap, { minPeak });
  const lastReleaseM = events.brakeOffM[events.brakeOffM.length - 1] ?? -1;
  const speedAt = (distanceM: number) =>
    valueAtDistance(samples, samples.speed, distanceM);
  const zones: BrakingZone[] = [];
  brakeOnM.forEach((brakeM, i) => {
    if (brakeM >= lastReleaseM) return;
    const toM = Math.min(
      brakeM + BRAKE_CUE_ZONE_SEARCH_M,
      brakeOnM[i + 1] ?? lap.trackLengthM
    );
    const slowestM = slowestPointM(samples, brakeM, toM);
    const previous = zones[zones.length - 1];
    if (previous) {
      const slowest = speedAt(previous.slowestM);
      const regained =
        maxOver(samples, samples.speed, previous.slowestM, brakeM) - slowest;
      if (regained < NEXT_CORNER_SPEED_GAIN_MS) {
        if (speedAt(slowestM) < slowest) previous.slowestM = slowestM;
        return;
      }
    }
    zones.push({ brakeM, slowestM });
  });
  return zones;
};

/** The zone each corner matches, nearest pairs first, each used once. */
const matchZones = (
  corners: readonly DetectedCorner[],
  zones: readonly BrakingZone[]
): Map<number, number> => {
  const pairs = corners
    .flatMap((corner, c) =>
      zones.map((zone, z) => ({
        c,
        z,
        apartM: Math.abs(corner.slowestM - zone.slowestM),
        overlaps:
          corner.brakeM < zone.slowestM && zone.brakeM < corner.slowestM,
      }))
    )
    .filter(({ apartM, overlaps }) => overlaps || apartM <= CORNER_MATCH_M)
    .sort((a, b) => a.apartM - b.apartM);
  const matches = new Map<number, number>();
  const taken = new Set<number>();
  for (const { c, z } of pairs) {
    if (matches.has(c) || taken.has(z)) continue;
    matches.set(c, z);
    taken.add(z);
  }
  return matches;
};

export interface CornerStretch {
  startM: number;
  endM: number;
}

/**
 * Where two corners that overlap meet: midway between the first one's slowest
 * point and the next one's brake point. A confirmed corner keeps its position,
 * so a next one learnt from later laps can brake before that slowest point.
 * They then meet ahead of its braking, which must stay inside it.
 */
const meetingPointM = (first: DetectedCorner, next: DetectedCorner): number => {
  const brakesApartM = next.brakeM - first.brakeM;
  return next.brakeM < first.slowestM && brakesApartM > 0
    ? next.brakeM - Math.min(MIN_BRAKE_ROOM_M, brakesApartM / 2)
    : (first.slowestM + next.brakeM) / 2;
};

/**
 * The stretch of road each corner covers. Where two would overlap they meet
 * between them: see meetingPointM.
 * One too long to compare even without a margin keeps its end, where the car
 * is slowest.
 */
export const cornerStretches = (
  corners: readonly DetectedCorner[],
  trackLengthM: number
): CornerStretch[] => {
  const maxLengthM = trackLengthM * MAX_STRETCH_LAP_FRACTION;
  const stretches = corners.map(({ brakeM, slowestM }) => {
    const spareM = Math.max(0, maxLengthM - (slowestM - brakeM));
    const marginM = Math.min(
      CORNER_MARGIN_M,
      trackLengthM * MAX_MARGIN_LAP_FRACTION,
      spareM / 2
    );
    const endM = slowestM + marginM;
    return {
      startM: Math.max(FIRST_SAMPLE_M, brakeM - marginM, slowestM - maxLengthM),
      endM: endM > trackLengthM - FIRST_SAMPLE_M ? trackLengthM : endM,
    };
  });
  for (let i = 1; i < stretches.length; i += 1) {
    if (stretches[i].startM >= stretches[i - 1].endM) continue;
    // On a short lap either may start well after its own brake point: the first
    // one then keeps the track up to the next, and never less than a corner.
    const firstStartM = stretches[i - 1].startM;
    let meetM = Math.max(
      meetingPointM(corners[i - 1], corners[i]),
      stretches[i].startM
    );
    if (meetM - firstStartM < MIN_CORNER_LENGTH_M) {
      meetM = firstStartM + MIN_STRETCH_M;
    }
    stretches[i - 1].endM = Math.min(stretches[i - 1].endM, meetM);
    stretches[i].startM = Math.max(stretches[i].startM, meetM);
  }
  return stretches;
};

const brakedWithin = (
  { samples }: JudgedLap,
  { startM, endM }: CornerStretch,
  minPeak: number
): boolean => {
  const peak = maxOver(
    samples,
    samples.brake,
    Math.max(startM, samples.distanceM[0]),
    Math.min(endM, samples.distanceM[samples.length - 1])
  );
  // At a setting of 0 a foot off the pedal is still no braking. An unknown
  // peak removes nothing.
  return !(peak < Math.max(minPeak, PEDAL_ON_THRESHOLD));
};

/**
 * The corners after one more clean lap. `minPeak` is the Minimum Brake Pressure
 * setting, so a corner is what the rest of the widget calls a braking zone.
 * `mayRemove` is false when the lap cannot be measured against the driver's
 * best: it may be a slow one, so it does not remove a confirmed corner.
 */
export const judgeLap = (
  known: DetectedCorners,
  lap: JudgedLap,
  minPeak: number,
  mayRemove = true
): DetectedCorners => {
  if (lap.samples.length < 2) return known;
  const zones = brakingZones(lap, minPeak);
  const matches = matchZones(known.corners, zones);
  const matchedZones = new Set(matches.values());

  const confirmed = known.corners.filter(isConfirmed);
  const stretches = cornerStretches(confirmed, lap.trackLengthM);
  // More braking around a confirmed corner is that corner's, unless the lap
  // braked for it as well: then it is another corner, close to it.
  const unmatchedStretches = stretches.filter(
    (_, i) => !matches.has(known.corners.indexOf(confirmed[i]))
  );

  const kept = known.corners.flatMap((corner, c): DetectedCorner[] => {
    const z = matches.get(c);
    if (isConfirmed(corner)) {
      const stretch = stretches[confirmed.indexOf(corner)];
      return !mayRemove ||
        z !== undefined ||
        brakedWithin(lap, stretch, minPeak)
        ? [corner]
        : [];
    }
    if (z === undefined) return [];
    const laps = corner.laps + 1;
    const average = (mean: number, value: number) =>
      mean + (value - mean) / laps;
    return [
      {
        brakeM: average(corner.brakeM, zones[z].brakeM),
        slowestM: average(corner.slowestM, zones[z].slowestM),
        laps,
      },
    ];
  });

  const added = zones
    .filter(
      (zone, z) =>
        !matchedZones.has(z) &&
        !unmatchedStretches.some(
          ({ startM, endM }) => zone.slowestM >= startM && zone.slowestM < endM
        )
    )
    .map((zone) => ({ ...zone, laps: 1 }));

  return {
    corners: [...kept, ...added]
      .sort((a, b) => a.slowestM - b.slowestM)
      .slice(0, MAX_DETECTED_CORNERS),
    laps: Math.min(CONFIRM_LAPS, known.laps + 1),
  };
};

/**
 * The corners one lap brakes for, taken as they are. For an imported lap, which
 * is a whole lap someone chose to compare against.
 */
export const cornersFromLap = (
  lap: JudgedLap,
  minPeak: number
): DetectedCorner[] =>
  lap.samples.length < 2
    ? []
    : brakingZones(lap, minPeak)
        .slice(0, MAX_DETECTED_CORNERS)
        .map((zone) => ({ ...zone, laps: CONFIRM_LAPS }));

/**
 * How far detection is before the first corner is confirmed: clean laps so far,
 * or CONFIRM_LAPS once enough were driven and there is no braking to go on.
 */
export const detectionLaps = ({ corners, laps }: DetectedCorners): number =>
  corners.length > 0
    ? Math.max(...corners.map((corner) => corner.laps))
    : Math.min(CONFIRM_LAPS, laps);

/** The list placed on a track length that differs slightly between sessions. */
export const rescaleCorners = (
  known: DetectedCorners,
  ratio: number
): DetectedCorners =>
  ratio === 1
    ? known
    : {
        ...known,
        corners: known.corners.map((corner) => ({
          ...corner,
          brakeM: corner.brakeM * ratio,
          slowestM: corner.slowestM * ratio,
        })),
      };

/** Confirmed corners in the shape the bundled track data has. */
export const detectedSections = (
  confirmed: readonly DetectedCorner[],
  trackLengthM: number
): LovelyTrackSection[] => {
  if (!(trackLengthM > 0)) return [];
  return cornerStretches(confirmed, trackLengthM).map(
    ({ startM, endM }, i) => ({
      section_id: `detected-${i + 1}`,
      name: `T${i + 1}`,
      type: 'corner',
      start_pct: startM / trackLengthM,
      end_pct: endM / trackLengthM,
      length_pct: (endM - startM) / trackLengthM,
    })
  );
};

/**
 * The reference lap's brake point for each corner: the first inside its stretch,
 * or up to DETECTED_BRAKE_LOOKBACK_M before it. Where the next corner starts at
 * its end, a point that close to it is the next one's alone.
 */
export const brakePointsWithin = (
  sections: readonly LovelyTrackSection[],
  brakePointsM: Float32Array,
  trackLengthM: number
): (number | null)[] =>
  sections.map(({ start_pct, end_pct }, i) => {
    const fromM = start_pct * trackLengthM - DETECTED_BRAKE_LOOKBACK_M;
    const next = sections[i + 1];
    const endM = end_pct * trackLengthM;
    const toM = next
      ? Math.min(
          endM,
          next.start_pct * trackLengthM - DETECTED_BRAKE_LOOKBACK_M
        )
      : endM;
    return (
      brakePointsM.find((pointM) => pointM >= fromM && pointM < toM) ?? null
    );
  });
