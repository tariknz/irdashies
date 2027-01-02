import { describe, expect, it } from 'vitest';
import {
  CarLeftRight,
  TrackLocation,
  type RelativeGapsSnapshot,
} from '@irdashies/types';
import { findOpening, getRejoinGap, type RejoinTraffic } from './rejoinGap';

const settings = { careGap: 2, stopGap: 1 };

describe('findOpening', () => {
  it('chains the entire pack in arrival order until the first usable gap', () => {
    expect(findOpening([4.5, 0.5, 2, 6.5, 3.5, 7], settings)).toEqual({
      status: 'stop',
      cars: 4,
      seconds: 4.5,
    });
  });

  it('uses full precision at both thresholds and between cars', () => {
    expect(findOpening([1, 2.999], settings)).toEqual({
      status: 'caution',
      cars: 2,
      seconds: 2.999,
    });
    expect(findOpening([1.999, 4], settings)).toEqual({
      status: 'caution',
      cars: 1,
      seconds: 1.999,
    });
    expect(findOpening([2, 2.1], settings)).toEqual({
      status: 'clear',
      seconds: 2,
    });
  });

  it('uses the configured opening for both the current gap and the next break', () => {
    expect(findOpening([2.5, 5, 8], { careGap: 3, stopGap: 2.6 })).toEqual({
      status: 'stop',
      cars: 2,
      seconds: 5,
    });
  });
});

describe('getRejoinGap', () => {
  const gaps: RelativeGapsSnapshot = {
    focusCarIdx: 0,
    sessionNum: 1,
    version: 1,
    relativePcts: [0, -0.01, -0.02, -0.03, -0.04, 0.01, -0.05],
    deltas: [0, -0.1, -0.2, -0.3, -0.4, 0.1, -1.5],
  };
  const traffic: RejoinTraffic = {
    sessionNum: 1,
    carLeftRight: CarLeftRight.Clear,
    privateQualifying: false,
    carIdxTrackSurface: [
      TrackLocation.OnTrack,
      TrackLocation.OnTrack,
      TrackLocation.ApproachingPits,
      TrackLocation.InPitStall,
      TrackLocation.NotInWorld,
      TrackLocation.OnTrack,
      TrackLocation.OnTrack,
    ],
    carIdxOnPitRoad: [false, false, true, false, false, false, false],
  };
  const read = (
    changes: Partial<RelativeGapsSnapshot> = {},
    track: Partial<RejoinTraffic> = {}
  ) =>
    getRejoinGap(
      { ...gaps, ...changes },
      { ...traffic, ...track },
      0,
      1,
      settings
    );

  it('looks beyond pace, pit, absent and ahead cars', () => {
    expect(read()).toEqual({ status: 'caution', cars: 1, seconds: 1.5 });
  });

  it('says nothing in a private qualifying, where no other car has a gap', () => {
    const alone = {
      relativePcts: [0, null, null, null, null, null, null],
      deltas: [0, null, null, null, null, null, null],
    };
    expect(read(alone)).toEqual({ status: 'unknown' });
    expect(read(alone, { privateQualifying: true })).toBeNull();
  });

  it('ignores missing positions only for cars excluded from the league field', () => {
    const positions = {
      ...gaps,
      relativePcts: [0, null, null, null, null, null, -0.05],
    };
    expect(read(positions)).toEqual({ status: 'unknown' });
    expect(
      getRejoinGap(positions, traffic, 0, 1, settings, new Set([5]))
    ).toEqual({
      status: 'caution',
      cars: 1,
      seconds: 1.5,
    });
  });

  it('holds while the last two cars overlap, even with nobody behind', () => {
    expect(
      read(
        { relativePcts: [0, null, null, null, null, 0.001, 0.002] },
        { carLeftRight: CarLeftRight.Cars2Left }
      )
    ).toEqual({
      status: 'stop',
      cars: 2,
      seconds: 0,
    });
  });

  it('includes cars level with the player', () => {
    expect(
      read({ relativePcts: [0, null, null, null, null, 0, -0.05] })
    ).toEqual({
      status: 'stop',
      cars: 2,
      seconds: 1.5,
    });
  });

  it('withholds clear when a car behind is missing its time', () => {
    expect(read({ deltas: [0, null, null, null, null, 1, null] })).toEqual({
      status: 'unknown',
    });
  });

  it('distinguishes a passed field from an empty grid or mismatched snapshots', () => {
    expect(
      read({ relativePcts: [0, null, null, null, null, 0.01, 0.02] })
    ).toEqual({
      status: 'clear',
      seconds: null,
    });
    expect(read({ relativePcts: [0] })).toBeNull();
    expect(read({ relativePcts: [] })).toBeNull();
    expect(read({ focusCarIdx: 6 })).toBeNull();
    expect(read({ sessionNum: 2 })).toBeNull();
  });
});
