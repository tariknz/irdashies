import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ChannelBridge, LapTraceSampleSnapshot } from '@irdashies/types';
import { useCornerSpeeds } from './useCornerSpeeds';

vi.mock('@irdashies/context', async (original) => ({
  ...(await original<typeof import('@irdashies/context')>()),
  useTrackLength: () => 4000,
}));

const previousBridge = window.channelBridge;
afterEach(() => {
  cleanup();
  window.channelBridge = previousBridge;
});

it('renders only when a corner speed changes, and unsubscribes', () => {
  let receive: ((snapshot: LapTraceSampleSnapshot) => void) | undefined;
  const off = vi.fn();
  window.channelBridge = {
    subscribe: (_channel, callback) => {
      receive = callback as typeof receive;
      return off;
    },
  } as ChannelBridge;

  const rendered = vi.fn();
  const hook = renderHook(() => {
    rendered();
    return useCornerSpeeds();
  });
  let frame = 0;
  const drive = (speeds: number[]) =>
    speeds.forEach((speed) =>
      act(() => {
        frame++;
        receive?.({
          sessionTime: frame / 60,
          lapDistPct: frame / 4000,
          speed,
          onPitRoad: false,
          isOnTrack: true,
          sessionNum: 0,
        } as LapTraceSampleSnapshot);
      })
    );

  drive([50]);
  const initial = rendered.mock.calls.length;
  drive(Array.from({ length: 60 }, (_, i) => 50 + i / 6));
  expect(rendered).toHaveBeenCalledTimes(initial);

  drive([58, 50, 40]);
  expect(rendered).toHaveBeenCalledTimes(initial + 1);
  expect(hook.result.current.max.current).toBeCloseTo(50 + 59 / 6);

  drive([45, 50]);
  expect(rendered).toHaveBeenCalledTimes(initial + 2);
  expect(hook.result.current.min.current).toBe(40);

  hook.unmount();
  expect(off).toHaveBeenCalled();
});
