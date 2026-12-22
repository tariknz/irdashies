import { it, expect, vi, afterEach } from 'vitest';
import { ChannelBus } from './channelBus';
import { watchGrid, validCommand } from './gridPlayback';
import {
  EMPTY_SESSION_TIMING,
  SessionState,
  type GridPlayback,
} from '@irdashies/types';
afterEach(() => vi.useRealTimers());
it('rejects invalid commands', () => {
  for (const value of [
    null,
    {},
    { action: 'seek', offset: NaN },
    { action: 'seek', offset: -1 },
    { action: 'class', classKey: 5 },
    { action: 'delete' },
  ])
    expect(validCommand(value)).toBe(false);
});
it('shares playback across renderers, releases demand and resets at green, rewind and disconnect', () => {
  vi.useFakeTimers();
  const bus = new ChannelBus({ now: () => Date.now() });
  const grid = watchGrid(bus);
  const seen: GridPlayback[] = [];
  const target = {
    id: 22,
    isDestroyed: () => false,
    isVisible: () => true,
    send: (_: string, _name: string, value: unknown) =>
      seen.push(value as GridPlayback),
  };
  expect(bus.subscriberCount('session-timing.snapshot')).toBe(0);
  bus.subscribe(target, 'grid.playback');
  const step = () => vi.advanceTimersByTime(300);
  const frame = (state: SessionState, time: number) => {
    bus.publish('session-timing.snapshot', {
      ...EMPTY_SESSION_TIMING,
      state,
      time,
      sessionType: 'Race',
      sessionNum: 1,
    });
    step();
  };
  frame(SessionState.ParadeLaps, 80);
  expect(seen.at(-1)?.gridding).toBe(true);
  const count = seen.length;
  frame(SessionState.ParadeLaps, 81);
  expect(seen).toHaveLength(count);
  grid.command({ action: 'class', classKey: 'pro' });
  step();
  grid.command({ action: 'pause' });
  step();
  expect(seen.at(-1)).toMatchObject({
    paused: true,
    offset: 300,
    classKey: 'pro',
  });
  const second = vi.fn();
  bus.subscribe({ ...target, id: 23, send: second }, 'grid.playback');
  expect(second.mock.calls[0][2]).toEqual(seen.at(-1));
  frame(SessionState.Racing, 84);
  expect(seen.at(-1)).toMatchObject({
    mode: 'auto',
    gridding: false,
    paused: false,
  });
  grid.command({ action: 'show' });
  step();
  frame(SessionState.Racing, 89);
  expect(seen.at(-1)?.mode).toBe('manual');
  frame(SessionState.Racing, 65);
  expect(seen.at(-1)?.mode).toBe('auto');
  grid.command({ action: 'show' });
  step();
  bus.publish('session.lifecycle', { type: 'disconnect' });
  step();
  expect(seen.at(-1)?.mode).toBe('auto');
  bus.removeRenderer(22);
  bus.removeRenderer(23);
  expect(bus.subscriberCount('session-timing.snapshot')).toBe(0);
  grid.dispose();
  bus.dispose();
});
