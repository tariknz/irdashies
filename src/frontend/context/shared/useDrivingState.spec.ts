import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TrackStateSnapshot } from '@irdashies/types';
import { trackStateStorySnapshot } from '../../../../.storybook/trackStateSnapshot';
import { useDrivingState } from './useDrivingState';

describe('useDrivingState', () => {
  afterEach(() => vi.unstubAllGlobals());

  const cases: [string, Partial<TrackStateSnapshot>, boolean][] = [
    ['on track', { isOnTrack: true }, true],
    ['in the pit stall', { playerCarInPitStall: true }, true],
    [
      'the focused car is on pit road',
      { focusCarIdx: 1, carIdxOnPitRoad: [false, true] },
      true,
    ],
    [
      'another car is on pit road',
      { focusCarIdx: 0, carIdxOnPitRoad: [false, true] },
      false,
    ],
    ['no focused car', { carIdxOnPitRoad: [true] }, false],
    ['in the garage', { isOnTrack: true, isInGarage: true }, false],
    [
      'the garage is visible',
      { playerCarInPitStall: true, isGarageVisible: true },
      false,
    ],
    ['replay is playing', { isOnTrack: true, isReplayPlaying: true }, false],
    [
      'stale pit road data',
      { focusCarIdx: 0, carIdxOnPitRoad: [true], dataStale: true },
      false,
    ],
    ['stale track data', { isOnTrack: true, dataStale: true }, false],
    [
      'stale pit stall data',
      { playerCarInPitStall: true, dataStale: true },
      false,
    ],
    [
      'at the monitor with the car in its pit stall',
      { playerCarInPitStall: true, outOfCar: true },
      false,
    ],
    [
      'at the monitor with the car on pit road',
      { focusCarIdx: 0, carIdxOnPitRoad: [true], outOfCar: true },
      false,
    ],
    ['outside all driving locations', {}, false],
  ];

  it.each(cases)('%s', (_name, overrides, expected) => {
    const snapshot: TrackStateSnapshot = {
      ...trackStateStorySnapshot,
      isOnTrack: false,
      ...overrides,
    };
    vi.stubGlobal('channelBridge', {
      subscribe(
        channel: string,
        receive: (snapshot: TrackStateSnapshot) => void
      ) {
        if (channel === 'track-state.snapshot') receive(snapshot);
        return () => undefined;
      },
    });
    expect(renderHook(useDrivingState).result.current.isDriving).toBe(expected);
  });

  it('waits for a track snapshot before reporting driving', () => {
    vi.stubGlobal('channelBridge', { subscribe: () => () => undefined });
    expect(renderHook(useDrivingState).result.current.isDriving).toBe(false);
  });
});
