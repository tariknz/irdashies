import { describe, expect, it } from 'vitest';
import type {
  PitStopEstimateSnapshot,
  PitStopReport,
  Session,
  Telemetry,
} from '@irdashies/types';
import { lookbackOrder, RejoinEval, summariseRejoins } from './pitRejoinEval';

describe('pit rejoin comparisons', () => {
  it('interpolates cumulative player distance across the line and keeps rivals at entry', () => {
    const field = new Map([
      [0, 3.5],
      [1, 3.05],
      [2, 2.995],
      [3, 1.95],
    ]);
    const history = [
      { time: 10, distance: 2.99 },
      { time: 10.2, distance: 3.01 },
    ];
    expect(lookbackOrder(history, 10.1, 0, field)).toEqual({
      position: 2,
      ahead: 1,
      behind: 2,
    });
    expect(lookbackOrder(history, 10, 0, field)).toEqual({
      position: 3,
      ahead: 2,
      behind: 3,
    });
    expect(lookbackOrder(history, 9, 0, field)).toBeUndefined();
    expect(lookbackOrder(history, 11, 0, field)).toBeUndefined();
    expect(
      lookbackOrder([...history, { time: 14, distance: 3.04 }], 12, 0, field)
    ).toBeUndefined();
  });

  const session = {
    WeekendInfo: { SubSessionID: 1 },
    DriverInfo: {
      DriverCarIdx: 0,
      Drivers: [0, 1, 2].map((CarIdx) => ({
        CarIdx,
        CarClassID: CarIdx === 2 ? 20 : 10,
      })),
    },
  } as unknown as Session;
  const frame = (time: number, pit: boolean) =>
    ({
      SessionNum: { value: [1] },
      SessionTime: { value: [time] },
      CarIdxLapCompleted: { value: [2, 2, 2] },
      CarIdxLapDistPct: { value: [0.3 + time * 0.01, 0.305, 0.8] },
      CarIdxTrackSurface: { value: [3, 3, 3] },
      CarIdxOnPitRoad: { value: [pit, false, false] },
    }) as unknown as Telemetry;
  const traffic = (ahead: boolean) => ({
    position: { classAfter: ahead ? 2 : 1 },
    classTraffic: { ahead: ahead ? 1 : null, behind: ahead ? null : 1 },
  });
  const snap = (inStop: boolean, released = false) =>
    ({
      inStop,
      lossSeconds: 1,
      ...traffic(!inStop),
      fuelTraffic: inStop ? traffic(!released) : undefined,
    }) as PitStopEstimateSnapshot;
  const report = {
    taintReasons: [],
    lap: 3,
    validation: {
      layout: 'test',
      actualClassPosition: 1,
      actualClassTraffic: traffic(false).classTraffic,
    },
  } as unknown as PitStopReport;

  it('preserves entry across a hidden in-lane frame and scores the last forecast before exit', () => {
    const test = new RejoinEval();
    test.observe(session, frame(0, false), snap(false));
    test.observe(session, frame(1, false), snap(false));
    test.observe(session, frame(1.1, true), snap(true));
    test.observe(session, frame(1.2, true), {
      ...snap(false),
      state: 'hidden',
    });
    test.observe(session, frame(1.3, true), snap(true, true));
    test.observe(session, frame(1.4, false), snap(true, false));
    test.finish(report);
    expect(test.results[0]).toMatchObject({
      displayChanges: 1,
      liveChanges: 0,
      excluded: [],
    });
    const tainted = { ...test.results[0], excluded: ['reversed'] };
    expect(summariseRejoins([...test.results, tainted])).toMatchObject([
      { method: 'lookback', stops: 1, exact: 0, withinOne: 1, pairs: 0 },
      { method: 'entry', stops: 1, exact: 0, withinOne: 1, pairs: 0 },
      { method: 'displayed', stops: 1, exact: 1, withinOne: 1, pairs: 1 },
    ]);
  });

  it('discards pre-seek history and leaves missing predictions out of paired scores', () => {
    const test = new RejoinEval();
    test.observe(session, frame(0, false), snap(false));
    test.observe(session, frame(1, false), snap(false));
    test.observe(session, frame(0.5, true), snap(true));
    test.finish(report);
    expect(test.results[0].excluded).toContain('missing lookback');
    expect(summariseRejoins(test.results)[0]).toMatchObject({
      stops: 0,
      meanError: null,
    });
  });
});
