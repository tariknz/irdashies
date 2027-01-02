import { describe, expect, it } from 'vitest';
import type { DetectedCorners } from '@irdashies/types';
import { deriveEvents } from '@irdashies/utils/lapTrace/pedalEvents';
import { compareCornerBrakePoint } from './cornerBrakePointDelta';
import { cornerRange } from './cornerComparison';
import { makeSyntheticLapTrace } from './syntheticLap';
import {
  DETECTED_BRAKE_LOOKBACK_M,
  NO_DETECTED_CORNERS,
  brakePointsWithin,
  cornerStretches,
  cornersFromLap,
  detectedSections,
  detectionLaps,
  isConfirmed,
  isLapJudged,
  judgeLap,
  rescaleCorners,
} from './detectedCorners';

const TRACK_M = 4000;
const MIN_PEAK = 0.05;

/** A clean lap that brakes for a corner at each of these distances. */
const lapWith = (
  apexesM: number[],
  options: { apexSpeedMs?: number; brakeScale?: number } = {}
) => {
  const { samples, trackLengthM } = makeSyntheticLapTrace({
    trackLengthM: TRACK_M,
    cornerApexesM: apexesM,
    apexSpeedsMs: [options.apexSpeedMs ?? 45],
    topSpeedMs: 60,
  });
  if (options.brakeScale !== undefined) {
    for (let i = 0; i < samples.length; i += 1) {
      samples.brake[i] *= options.brakeScale;
    }
  }
  return { samples, events: deriveEvents(samples), trackLengthM };
};

const judge = (
  laps: ReturnType<typeof lapWith>[],
  from: DetectedCorners = NO_DETECTED_CORNERS,
  minPeak = MIN_PEAK
) => laps.reduce((known, lap) => judgeLap(known, lap, minPeak), from);

const confirmedAt = (known: DetectedCorners) =>
  known.corners
    .filter(isConfirmed)
    .map(({ slowestM }) => Math.round(slowestM / 10) * 10);

describe('judgeLap', () => {
  const lap = lapWith([1000, 2500]);

  it('confirms a corner on the third clean lap in a row', () => {
    const two = judge([lap, lap]);
    expect(confirmedAt(two)).toEqual([]);
    expect(detectionLaps(two)).toBe(2);
    expect(confirmedAt(judge([lap], two))).toEqual([1000, 2500]);
  });

  it('takes laps that brake a little apart as the same corner', () => {
    const known = judge([lapWith([985]), lapWith([1000]), lapWith([1015])]);
    expect(confirmedAt(known)).toEqual([1000]);
  });

  it('starts over when a lap does not brake for it', () => {
    const known = judge([lap, lap, lapWith([1000]), lap, lap]);
    expect(confirmedAt(known)).toEqual([1000]);
    expect(confirmedAt(judge([lap], known))).toEqual([1000, 2500]);
  });

  it('removes a confirmed corner once a lap has no braking there', () => {
    const known = judge([lap, lap, lap]);
    const without = judge([lapWith([1000])], known);
    expect(confirmedAt(without)).toEqual([1000]);
    // It returns after three laps, like any other.
    expect(confirmedAt(judge([lap, lap], without))).toEqual([1000]);
    expect(confirmedAt(judge([lap, lap, lap], without))).toEqual([1000, 2500]);
  });

  it('counts a brush below the Minimum Brake Pressure as no braking', () => {
    const known = judge([lap, lap, lap], undefined, 0.15);
    const brushed = lapWith([1000, 2500], { brakeScale: 0.1 });
    expect(confirmedAt(judge([brushed], known, 0.15))).toEqual([]);
    expect(confirmedAt(judge([brushed], known, 0.05))).toEqual([1000, 2500]);
  });

  it('still removes a flat-out corner with the pressure set to 0', () => {
    const known = judge([lap, lap, lap], undefined, 0);
    expect(confirmedAt(judge([lapWith([1000])], known, 0))).toEqual([1000]);
  });

  it('keeps both halves of a chicane braked for only once', () => {
    const chicane = lapWith([1000, 1090]);
    const known = judge([chicane, chicane, chicane]);
    expect(known.corners.filter(isConfirmed)).toHaveLength(2);

    // One long braking zone that covers both: neither was taken flat.
    const { samples, trackLengthM } = lapWith([1000, 1090]);
    for (let i = 0; i < samples.length; i += 1) {
      const d = samples.distanceM[i];
      if (d > 940 && d < 1090) samples.brake[i] = 0.5;
    }
    const once = { samples, events: deriveEvents(samples), trackLengthM };
    expect(judge([once], known).corners.filter(isConfirmed)).toHaveLength(2);
  });

  /** A lap of 60 m/s but for the given [distance, speed, brake] points. */
  const lapThrough = (points: [number, number, number][]) => {
    const { samples, trackLengthM } = lapWith([]);
    for (let i = 0; i < samples.length; i += 1) {
      const d = samples.distanceM[i];
      const next = points.findIndex(([atM]) => atM > d);
      samples.speed[i] = 60;
      samples.brake[i] = 0;
      if (next <= 0) continue;
      const [fromM, fromSpeed, brake] = points[next - 1];
      const [toM, toSpeed] = points[next];
      samples.speed[i] =
        fromSpeed + ((toSpeed - fromSpeed) * (d - fromM)) / (toM - fromM);
      samples.brake[i] = brake;
    }
    return { samples, events: deriveEvents(samples), trackLengthM };
  };

  it('counts braking again in the same corner as one corner', () => {
    const once = lapThrough([
      [900, 60, 0.8],
      [1000, 40, 0],
      [1200, 60, 0],
    ]);
    // Eases off, gains 2 m/s, and brakes again before the slowest point.
    const twice = lapThrough([
      [900, 60, 0.8],
      [970, 45, 0],
      [985, 47, 0.5],
      [1030, 40, 0],
      [1200, 60, 0],
    ]);
    const known = judge([once, twice, once]);
    expect(known.corners).toHaveLength(1);
    expect(confirmedAt(known)).toEqual([1010]);
    expect(judge([twice, twice, twice]).corners).toHaveLength(1);
  });

  it('counts braking after speeding up as the next corner', () => {
    const two = lapThrough([
      [900, 60, 0.8],
      [970, 45, 0],
      [1020, 51, 0.5],
      [1070, 40, 0],
      [1300, 60, 0],
    ]);
    expect(confirmedAt(judge([two, two, two]))).toEqual([970, 1070]);
  });

  it('adds a second corner close after a confirmed one, once it is braked for', () => {
    const one = judge(Array.from({ length: 3 }, () => lapWith([1000])));
    const both = lapWith([1000, 1080], { apexSpeedMs: 40 });
    expect(cornersFromLap(both, MIN_PEAK)).toHaveLength(2);

    expect(confirmedAt(judge([both, both], one))).toEqual([1000]);
    const known = judge([both, both, both], one);
    expect(confirmedAt(known)).toEqual([1000, 1080]);
    expect(confirmedAt(judge([lapWith([1000])], known))).toEqual([1000]);
  });

  it('adds nothing for braking near a confirmed corner that is not braked for', () => {
    const one = judge(Array.from({ length: 3 }, () => lapWith([1000])));
    const later = lapWith([1080], { apexSpeedMs: 40 });
    expect(judge([later, later, later], one).corners).toEqual(one.corners);
  });

  it('removes no confirmed corner on a lap that cannot be measured', () => {
    const known = judge([lap, lap, lap]);
    const next = judgeLap(known, lapWith([1000]), MIN_PEAK, false);
    expect(confirmedAt(next)).toEqual([1000, 2500]);
  });

  it('matches a long corner whose slowest point moves with each lap', () => {
    const longCorner = (slowestM: number) =>
      lapThrough([
        [500, 60, 0.6],
        [slowestM, 40, 0],
        [900, 60, 0],
      ]);
    const known = judge([longCorner(590), longCorner(690), longCorner(650)]);
    expect(known.corners).toHaveLength(1);
    expect(confirmedAt(known)).toEqual([640]);
  });

  it('leaves out a corner whose braking crosses the start line', () => {
    const across = lapWith([20, 2000]);
    expect(confirmedAt(judge([across, across, across]))).toEqual([2000]);
  });

  it('finds nothing on a track driven flat out', () => {
    const flat = lapWith([]);
    const known = judge([flat, flat, flat, flat]);
    expect(known.corners).toEqual([]);
    expect(detectionLaps(known)).toBe(3);
  });
});

it('takes every corner of an imported lap at once', () => {
  const lap = lapWith([1000, 2500]);
  const corners = cornersFromLap(lap, MIN_PEAK);
  expect(corners.every(isConfirmed)).toBe(true);
  expect(corners).toEqual(
    judge([lap, lap, lap]).corners.map((corner) => ({ ...corner, laps: 3 }))
  );
  expect(cornersFromLap(lapWith([]), MIN_PEAK)).toEqual([]);
});

describe('isLapJudged', () => {
  it('leaves out laps over 107% of the best', () => {
    expect(isLapJudged(107, 100)).toBe(true);
    expect(isLapJudged(107.1, 100)).toBe(false);
    expect(isLapJudged(100, Number.POSITIVE_INFINITY)).toBe(true);
    expect(isLapJudged(-1, 100)).toBe(false);
  });
});

describe('cornerStretches', () => {
  const corner = (brakeM: number, slowestM: number) => ({
    brakeM,
    slowestM,
    laps: 3,
  });

  it('covers 100 m before the braking to 100 m after the slowest point', () => {
    expect(cornerStretches([corner(900, 1000)], TRACK_M)).toEqual([
      { startM: 800, endM: 1100 },
    ]);
  });

  it('meets midway where two would overlap', () => {
    expect(
      cornerStretches([corner(900, 1000), corner(1040, 1080)], TRACK_M)
    ).toEqual([
      { startM: 800, endM: 1020 },
      { startM: 1020, endM: 1180 },
    ]);
  });

  it('starts a corner ahead of its braking when the one before was slowest further on', () => {
    // The first was confirmed at 1000; later laps are slowest at 930 and brake
    // again at 949.
    const corners = [corner(899, 1000), corner(949, 1080)];
    expect(cornerStretches(corners, TRACK_M)).toEqual([
      { startM: 799, endM: 929 },
      { startM: 929, endM: 1180 },
    ]);
    // Brake points close together share the track between them.
    expect(
      cornerStretches([corner(899, 1000), corner(919, 1080)], TRACK_M)[1].startM
    ).toBe(909);

    const sections = detectedSections(corners, TRACK_M);
    const references = brakePointsWithin(
      sections,
      Float32Array.of(859, 949),
      TRACK_M
    );
    expect(references).toEqual([859, 949]);
    // The driver brakes for the second one 12 m earlier than the reference.
    const deltas = sections.map(({ start_pct, end_pct }, i) =>
      compareCornerBrakePoint({
        referenceBrakeM: references[i] ?? Number.NaN,
        trackLengthM: TRACK_M,
        driverBrakeOnM: Float32Array.of(864, 937),
        driverBrakeOnCount: 2,
        cornerStartM: start_pct * TRACK_M,
        cornerEndM: end_pct * TRACK_M,
        lookbackM: DETECTED_BRAKE_LOOKBACK_M,
      })
    );
    expect(deltas).toEqual([5, -12]);
  });

  it('leaves the first of two overlapping corners a stretch that can be timed', () => {
    // On 400 m both are cut to 180 m, the first to start at 120, well past its
    // braking and past where the two would meet.
    expect(cornerStretches([corner(9, 300), corner(135.7, 350)], 400)).toEqual([
      { startM: 120, endM: 170 },
      { startM: 170, endM: 350 },
    ]);
    // Here the next one could start before the first, which keeps 11 m.
    expect(cornerStretches([corner(9, 300), corner(125, 301)], 400)).toEqual([
      { startM: 120, endM: 131 },
      { startM: 131, endM: 303 },
    ]);
  });

  it('keeps corners 10 m apart comparable to the last one', () => {
    const trackLengthM = 400;
    const corners = Array.from({ length: 33 }, (_, i) =>
      corner(50 + 10 * i, 54 + 10 * i)
    );
    const sections = detectedSections(corners, trackLengthM);
    {
      const { start_pct, end_pct } = sections[32];
      expect(cornerRange(start_pct, end_pct, trackLengthM)).toEqual({
        startM: 367,
        endM: 400,
      });
    }
  });

  it('stays inside the lap', () => {
    expect(
      cornerStretches([corner(60, 90), corner(3900, 3960)], TRACK_M)
    ).toEqual([
      { startM: 5, endM: 190 },
      { startM: 3800, endM: TRACK_M },
    ]);
  });

  it('ends on the line when it would stop just before it', () => {
    const endOf = (slowestM: number) =>
      cornerStretches([corner(3800, slowestM)], TRACK_M)[0].endM;
    expect(endOf(3899)).toBe(TRACK_M);
    expect(endOf(3890)).toBe(3990);
  });

  // On 800 m, 100 m either side of the first makes it over half the lap. The
  // last two are too long to compare whole.
  it.each([
    [[corner(209, 455)]],
    [[corner(300, 640)]],
    [[corner(200, 600)]],
    [[corner(120, 180), corner(200, 600)]],
  ])('keeps a long corner on a short lap comparable: %j', (corners) => {
    const trackLengthM = 800;
    const stretches = cornerStretches(corners, trackLengthM);
    stretches.forEach(({ startM, endM }, i) => {
      expect(
        cornerRange(startM / trackLengthM, endM / trackLengthM, trackLengthM)
      ).not.toBeNull();
      expect(endM).toBeGreaterThanOrEqual(corners[i].slowestM);
      if (i > 0) expect(startM).toBeGreaterThanOrEqual(stretches[i - 1].endM);
    });
  });
});

it('gives every corner of a quarter-mile oval a stretch that can be timed', () => {
  const trackLengthM = 402;
  const { samples } = makeSyntheticLapTrace({
    trackLengthM,
    cornerApexesM: [120, 320],
    apexSpeedsMs: [20],
    topSpeedMs: 32,
  });
  const lap = { samples, events: deriveEvents(samples), trackLengthM };
  const { corners } = judge([lap, lap, lap]);
  const sections = detectedSections(corners.filter(isConfirmed), trackLengthM);
  expect(sections).toHaveLength(2);
  for (const { start_pct, end_pct } of sections) {
    expect(cornerRange(start_pct, end_pct, trackLengthM)).not.toBeNull();
  }
});

describe('detectedSections', () => {
  const corners = [
    { brakeM: 900, slowestM: 1000, laps: 3 },
    { brakeM: 2400, slowestM: 2500, laps: 3 },
  ];

  it('numbers the corners from the start line', () => {
    const sections = detectedSections(corners, TRACK_M);
    expect(sections.map(({ name }) => name)).toEqual(['T1', 'T2']);
    expect(sections[1]).toMatchObject({ start_pct: 0.575, end_pct: 0.65 });
    expect(
      detectedSections(corners.slice(1), TRACK_M).map(({ name }) => name)
    ).toEqual(['T1']);
  });

  it('finds braking that starts right after the line', () => {
    const sections = detectedSections(
      [{ brakeM: 20, slowestM: 90, laps: 3 }],
      TRACK_M
    );
    const [referenceBrakeM] = brakePointsWithin(
      sections,
      Float32Array.of(3),
      TRACK_M
    );
    expect(referenceBrakeM).toBe(3);
    expect(
      compareCornerBrakePoint({
        referenceBrakeM: 20,
        trackLengthM: TRACK_M,
        driverBrakeOnM: Float32Array.of(2),
        driverBrakeOnCount: 1,
        cornerStartM: sections[0].start_pct * TRACK_M,
        cornerEndM: sections[0].end_pct * TRACK_M,
        lookbackM: DETECTED_BRAKE_LOOKBACK_M,
      })
    ).toBe(-18);
  });

  it('gives a brake point just before a shared boundary to one corner only', () => {
    // The reference took the first flat and braked early for the second.
    const sections = detectedSections(
      [
        { brakeM: 900, slowestM: 1000, laps: 3 },
        { brakeM: 1080, slowestM: 1120, laps: 3 },
      ],
      TRACK_M
    );
    expect(sections.map(({ end_pct }) => end_pct * TRACK_M)).toEqual([
      1040, 1220,
    ]);
    const within = (...pointsM: number[]) =>
      brakePointsWithin(sections, Float32Array.from(pointsM), TRACK_M);
    expect(within(1038)).toEqual([null, 1038]);
    expect(within(905, 1038)).toEqual([905, 1038]);
    expect(within(1030)).toEqual([1030, null]);
  });

  it('gives each corner the first brake point inside it', () => {
    const sections = detectedSections(corners, TRACK_M);
    expect(
      brakePointsWithin(sections, Float32Array.of(700, 910, 990), TRACK_M)
    ).toEqual([910, null]);
  });
});

it('moves the corners with a slightly different track length', () => {
  const known = { corners: [{ brakeM: 100, slowestM: 200, laps: 2 }], laps: 2 };
  expect(rescaleCorners(known, 1.01).corners[0]).toEqual({
    brakeM: 101,
    slowestM: 202,
    laps: 2,
  });
});
