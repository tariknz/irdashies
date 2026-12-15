import { describe, expect, it } from 'vitest';
import type { LapTraceSamples } from '@irdashies/types';
import {
  MIN_SEGMENT_M,
  measureSegment,
  segmentSpans,
  splitIntoSegments,
  stitchSegments,
} from './optimalLap';

const TRACK_M = 1000;

/** A lap driven at `speed(d)` m/s, one row every `stepM` metres from `fromM`. */
const lapAt = (
  speed: (d: number) => number,
  { fromM = 0, toM = TRACK_M, stepM = 1 } = {}
): LapTraceSamples => {
  const rows: number[][] = [];
  let t = 0;
  for (let d = fromM; d < toM; d += stepM) {
    rows.push([d, t, 1, 0, speed(d), 4, 0]);
    t += stepM / speed(d);
  }
  const column = (i: number) => Float32Array.from(rows.map((r) => r[i]));
  return {
    length: rows.length,
    distanceM: column(0),
    timeSec: column(1),
    throttle: column(2),
    brake: column(3),
    speed: column(4),
    gear: column(5),
    absActive: column(6),
  };
};

describe('segmentSpans', () => {
  it('cuts midway between corners and covers the lap without gaps', () => {
    const spans = segmentSpans(
      [
        { start_pct: 0.2, end_pct: 0.3 },
        { start_pct: 0.6, end_pct: 0.7 },
      ],
      TRACK_M
    );
    const ends = [450, 950, 1000];
    expect(spans).toHaveLength(3);
    spans.forEach((span, i) => {
      expect(span.startM).toBeCloseTo(i === 0 ? 0 : ends[i - 1], 6);
      expect(span.endM).toBeCloseTo(ends[i], 6);
    });
  });

  it('cuts across the line for a corner that wraps it', () => {
    const spans = segmentSpans(
      [
        { start_pct: 0.4, end_pct: 0.5 },
        { start_pct: 0.9, end_pct: 0.1 },
      ],
      TRACK_M
    );
    const ends = spans.map((s) => s.endM);
    expect(ends).toHaveLength(3);
    [250, 700, 1000].forEach((end, i) => expect(ends[i]).toBeCloseTo(end, 6));
  });

  it('drops cuts too close to the line or to each other', () => {
    const spans = segmentSpans(
      [
        { start_pct: 0.1, end_pct: 0.2 },
        { start_pct: 0.21, end_pct: 0.22 },
        { start_pct: 0.225, end_pct: 0.4 },
        { start_pct: 0.6, end_pct: 0.99 },
        { start_pct: 0.995, end_pct: 0.05 },
      ],
      TRACK_M
    );
    const ends = spans.map((s) => s.endM);
    expect(ends).toHaveLength(4);
    [75, 205, 500, TRACK_M].forEach((end, i) =>
      expect(ends[i]).toBeCloseTo(end, 6)
    );
    for (const span of spans) {
      expect(span.endM - span.startM).toBeGreaterThanOrEqual(MIN_SEGMENT_M);
    }
    expect(spans[0].startM).toBe(0);
  });

  it('has no segments without corners or a track length', () => {
    expect(segmentSpans([], TRACK_M)).toEqual([]);
    expect(segmentSpans([{ start_pct: 0.1, end_pct: 0.2 }], 0)).toEqual([]);
  });
});

describe('measureSegment', () => {
  it('times a segment and copies it from its start, timed from 0', () => {
    const lap = lapAt(() => 50, { stepM: 3 });
    const measured = measureSegment(lap, { startM: 100, endM: 400 });

    expect(measured?.durationSec).toBeCloseTo(300 / 50, 3);
    expect(measured?.startTimeSec).toBeCloseTo(100 / 50, 3);
    const slice = measured?.samples;
    expect(slice?.distanceM[0]).toBe(100);
    expect(slice?.timeSec[0]).toBe(0);
    expect(slice?.distanceM[(slice?.length ?? 1) - 1]).toBe(400);
    expect(slice?.timeSec[(slice?.length ?? 1) - 1]).toBeCloseTo(6, 3);
  });

  it('does not time a stretch the lap does not reach', () => {
    const lap = lapAt(() => 50, { fromM: 200 });
    expect(measureSegment(lap, { startM: 100, endM: 400 })).toBeNull();
    expect(measureSegment(lap, { startM: 900, endM: 1000 })).toBeNull();
  });

  it('measures to the line with the row past it, and from it with the row before', () => {
    const lap = lapAt(() => 50, { fromM: 0.5, stepM: 1 });
    const lastRow = lap.length - 1;
    const leadOut = {
      distanceM: 1000.5,
      timeSec: lap.timeSec[lastRow] + 1 / 50,
      throttle: 1,
      brake: 0,
      speed: 50,
      gear: 4,
      absActive: 0,
    };
    const toLine = measureSegment(
      lap,
      { startM: 900, endM: 1000 },
      null,
      leadOut
    );
    expect(toLine?.durationSec).toBeCloseTo(2, 3);

    const leadIn = { ...leadOut, distanceM: -0.5, timeSec: -1 / 50 };
    const fromLine = measureSegment(
      lap,
      { startM: 0, endM: 100 },
      leadIn,
      null
    );
    expect(fromLine?.durationSec).toBeCloseTo(2, 3);
  });

  it('does not time a crawl or a gap', () => {
    const crawl = lapAt((d) => (d > 150 && d < 160 ? 0.5 : 50));
    expect(measureSegment(crawl, { startM: 100, endM: 400 })).toBeNull();

    const gappy = lapAt(() => 50, { stepM: 80 });
    expect(measureSegment(gappy, { startM: 100, endM: 400 })).toBeNull();
  });
});

describe('stitchSegments and splitIntoSegments', () => {
  const spans = [
    { startM: 0, endM: 450 },
    { startM: 450, endM: 950 },
    { startM: 950, endM: 1000 },
  ];
  const slowLap = lapAt(() => 40);
  const fastLap = lapAt(() => 50);
  const lead = (lap: LapTraceSamples, lapTimeSec: number) => ({
    distanceM: 1000,
    timeSec: lapTimeSec,
    throttle: 1,
    brake: 0,
    speed: lap.speed[0],
    gear: 4,
    absActive: 0,
  });

  it('joins segments from different laps into one continuous lap', () => {
    const a = measureSegment(fastLap, spans[0]);
    const b = measureSegment(slowLap, spans[1]);
    const c = measureSegment(fastLap, spans[2], null, lead(fastLap, 20));
    if (!a || !b || !c) throw new Error('expected every segment');

    const lap = stitchSegments([a, b, c]);

    expect(lap.distanceM[0]).toBe(0);
    for (let i = 1; i < lap.length; i += 1) {
      expect(lap.distanceM[i]).toBeGreaterThan(lap.distanceM[i - 1]);
      expect(lap.timeSec[i]).toBeGreaterThanOrEqual(lap.timeSec[i - 1]);
    }
    expect(lap.distanceM[lap.length - 1]).toBeLessThan(TRACK_M);
    const at450 = Array.from(lap.distanceM).indexOf(450);
    expect(lap.timeSec[at450]).toBeCloseTo(450 / 50, 2);
    expect(lap.speed[at450]).toBe(40);
  });

  it('sizes every array to the rows kept when a repeated distance is skipped', () => {
    const slice = (distances: number[]) => ({
      durationSec: 1,
      samples: {
        length: distances.length,
        distanceM: Float32Array.from(distances),
        timeSec: Float32Array.from(distances.map((_, i) => i * 0.5)),
        throttle: new Float32Array(distances.length),
        brake: new Float32Array(distances.length),
        speed: new Float32Array(distances.length).fill(40),
        gear: new Float32Array(distances.length).fill(3),
        absActive: new Float32Array(distances.length),
      },
    });

    const lap = stitchSegments([slice([0, 5, 10, 15]), slice([10, 20, 30])]);

    expect(lap.length).toBe(4);
    expect(Array.from(lap.distanceM)).toEqual([0, 5, 10, 20]);
    for (const field of [
      'distanceM',
      'timeSec',
      'throttle',
      'brake',
      'speed',
      'gear',
      'absActive',
    ] as const) {
      expect(lap[field]).toHaveLength(lap.length);
    }
  });

  it('cuts a stitched lap back into the same segments', () => {
    const slices = spans.map((span, i) =>
      measureSegment(
        i === 1 ? slowLap : fastLap,
        span,
        null,
        i === 2 ? lead(fastLap, 20) : null
      )
    );
    if (slices.some((s) => !s)) throw new Error('expected every segment');
    const total = slices.reduce((sum, s) => sum + (s?.durationSec ?? 0), 0);
    const lap = stitchSegments(slices as NonNullable<(typeof slices)[0]>[]);

    const again = splitIntoSegments(lap, total, spans, TRACK_M);

    again.forEach((slice, i) => {
      expect(slice?.durationSec).toBeCloseTo(slices[i]?.durationSec ?? 0, 3);
    });
  });

  it('has nothing to cut from an empty or untimed lap', () => {
    expect(splitIntoSegments(fastLap, -1, spans, TRACK_M)).toEqual([
      null,
      null,
      null,
    ]);
  });
});
