import { describe, expect, it } from 'vitest';
import { classReferenceLap } from './lapPace';
import {
  gapToClassLeader,
  raceTrace,
  traceAnchor,
  traceOrigin,
} from './lapSeries';
import type { LapCrossing } from './types';

const crossing = (lap: number, sessionTime: number): LapCrossing => ({
  lap,
  sessionTime,
  classPosition: 0,
  inPit: false,
  offTrack: false,
  lapped: false,
});

describe('Gantry opening laps', () => {
  const rolling = [
    crossing(0, 62.2),
    crossing(0, 97.2667),
    crossing(1, 117.9167),
    crossing(2, 138.9167),
  ];

  it('never compares a pacing crossing to the green start', () => {
    expect(gapToClassLeader(rolling, rolling)).toEqual([
      { lap: 1, value: 0 },
      { lap: 2, value: 0 },
    ]);
    // The other car may still be pacing or have joined after the pace lap.
    expect(gapToClassLeader([crossing(0, 65)], rolling.slice(0, 2))).toEqual(
      []
    );
    const partial = [crossing(0, 100), crossing(1, 119.9167)];
    expect(gapToClassLeader(partial, rolling)).toEqual([{ lap: 1, value: 2 }]);
    expect(gapToClassLeader(rolling, partial)).toEqual([{ lap: 1, value: -2 }]);
  });

  it('anchors every trace on the first completed lap after pacing', () => {
    const anchor = traceAnchor(rolling, 21);
    expect(anchor?.fromLap).toBe(1);
    expect(traceOrigin(rolling, 21)).toBe(anchor?.originSeconds);
    expect(
      raceTrace(rolling, 21, anchor?.originSeconds, anchor?.fromLap)
    ).toEqual([
      { lap: 1, value: 0 },
      { lap: 2, value: expect.closeTo(0, 10) },
    ]);
    const behind = [crossing(0, 100), crossing(1, 119.9167)];
    expect(
      raceTrace(behind, 21, anchor?.originSeconds, anchor?.fromLap)
    ).toEqual([{ lap: 1, value: -2 }]);
    // Pace still uses the actual green crossing at the end of pacing.
    expect(classReferenceLap(rolling)?.seconds).toBeCloseTo(20.65, 10);
  });

  it('waits for a racing lap when all crossings are repeated lap zero', () => {
    const pacing = [crossing(0, 10), ...rolling.slice(0, 2)];
    expect(gapToClassLeader(pacing, pacing)).toEqual([]);
    expect(traceAnchor(pacing, 21)).toBeUndefined();
    expect(raceTrace(pacing, 21)).toEqual([]);
  });

  it('keeps an unambiguous standing start gap and excludes the start from the trace', () => {
    const leader = [crossing(0, 60), crossing(1, 85)];
    expect(gapToClassLeader([crossing(0, 61)], leader)).toEqual([
      { lap: 0, value: 1 },
    ]);
    expect(traceAnchor(leader, 20)).toEqual({ fromLap: 1, originSeconds: 65 });
  });

  it('keeps the first retained lap and ignores repeated or backwards laps after a reset', () => {
    const leader = [
      crossing(7, 200),
      crossing(6, 210),
      crossing(7, 230),
      crossing(8, 250),
    ];
    const anchor = traceAnchor(leader, 20);
    expect(anchor).toEqual({ fromLap: 7, originSeconds: 60 });
    expect(
      raceTrace(leader, 20, anchor?.originSeconds, anchor?.fromLap)
    ).toEqual([
      { lap: 7, value: 0 },
      { lap: 8, value: -30 },
    ]);
    const car = [crossing(7, 203), crossing(7, 240), crossing(8, 252)];
    expect(gapToClassLeader(car, leader)).toEqual([
      { lap: 7, value: 3 },
      { lap: 8, value: 2 },
    ]);
  });
});
