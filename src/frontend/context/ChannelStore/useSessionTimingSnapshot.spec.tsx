import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  EMPTY_SESSION_TIMING,
  type ChannelBridge,
  type SessionTimingSnapshot,
} from '@irdashies/types';
import {
  useSessionLapsTiming,
  useSessionTimeTiming,
} from './useSessionTimingSnapshot';

describe('session timing channel selections', () => {
  it('exposes timing defaults, shares delivery, and only republishes changed selections', () => {
    let publish: ((snapshot: SessionTimingSnapshot) => void) | undefined;
    const unsubscribe = vi.fn();
    const subscribe = vi.fn((_channel, callback) => {
      publish = callback;
      return unsubscribe;
    });
    const previous = window.channelBridge;
    window.channelBridge = { subscribe } satisfies ChannelBridge;
    try {
      const { result, unmount } = renderHook(() => ({
        laps: useSessionLapsTiming(),
        clock: useSessionTimeTiming(),
      }));
      expect(result.current.laps).toMatchObject({
        currentLap: 0,
        isFixedLapRace: true,
      });
      expect(result.current.clock).toMatchObject({ state: 0, time: 0 });
      expect(subscribe).toHaveBeenCalledOnce();
      const first = {
        ...EMPTY_SESSION_TIMING,
        sessionType: 'Race',
        currentLap: 3,
        totalLaps: 20,
        time: 123,
      };
      act(() => publish?.(first));
      const laps = result.current.laps;
      expect(laps).toMatchObject({ currentLap: 3, totalLaps: 20 });
      expect(result.current.clock).toMatchObject({
        sessionType: 'Race',
        time: 123,
      });
      act(() => publish?.({ ...first, time: 124 }));
      expect(result.current.laps).toBe(laps);
      expect(result.current.clock.time).toBe(124);
      unmount();
      expect(unsubscribe).toHaveBeenCalledOnce();
    } finally {
      window.channelBridge = previous;
    }
  });
});
