import { applyGridCommand, autoPlayback } from '@irdashies/shared/gridPlayback';
import {
  SessionState,
  type GridCommand,
  type GridPlayback,
  type SessionTimingSnapshot,
} from '@irdashies/types';
import type { ChannelBus, RendererTarget } from './channelBus';

export function validCommand(value: unknown): value is GridCommand {
  if (!value || typeof value !== 'object' || !('action' in value)) return false;
  switch (value.action) {
    case 'show':
    case 'hide':
    case 'pause':
    case 'resume':
    case 'restart':
    case 'auto':
      return true;
    case 'seek':
      return (
        'offset' in value &&
        typeof value.offset === 'number' &&
        Number.isFinite(value.offset) &&
        value.offset >= 0 &&
        value.offset <= 86400000
      );
    case 'class':
      return (
        'classKey' in value &&
        typeof value.classKey === 'string' &&
        value.classKey.length <= 256
      );
    default:
      return false;
  }
}

export function watchGrid(bus: ChannelBus) {
  let watching = false;
  let previous: SessionTimingSnapshot | undefined;
  const initial = (gridding = false) => autoPlayback(gridding, Date.now());
  let current = initial();
  function publish(next: GridPlayback) {
    current = next;
    if (watching) bus.publish('grid.playback', current);
  }
  function reset() {
    previous = undefined;
    publish(initial());
  }
  function timing(frame: SessionTimingSnapshot) {
    const grid =
      frame.sessionType === 'Race' &&
      frame.state >= SessionState.GetInCar &&
      frame.state <= SessionState.ParadeLaps;
    const green =
      frame.sessionType === 'Race' &&
      frame.state === SessionState.Racing &&
      previous?.state !== SessionState.Racing;
    if (!previous) {
      if (current.mode === 'auto') publish(initial(grid));
      else if (grid !== current.gridding)
        publish({ ...current, gridding: grid });
    } else if (
      previous.sessionNum !== frame.sessionNum ||
      previous.time > frame.time + 1 ||
      grid !== current.gridding ||
      green
    ) {
      publish(initial(grid));
    }
    previous = frame;
  }
  const target: RendererTarget = {
    id: Number.MIN_SAFE_INTEGER,
    isDestroyed: () => false,
    isVisible: () => true,
    send: (_, name, data) => {
      if (name === 'session.lifecycle') reset();
      else timing(data as SessionTimingSnapshot);
    },
  };
  const remove = bus.onSubscriberCountChanged((name, count) => {
    const active = count > 0;
    if (name !== 'grid.playback' || watching === active) return;
    watching = active;
    if (watching) {
      bus.subscribe(target, 'session.lifecycle');
      bus.subscribe(target, 'session-timing.snapshot', 5);
    } else {
      bus.removeRenderer(target.id);
      reset();
    }
  });
  function command(value: unknown) {
    if (!watching || !validCommand(value)) return;
    const next = applyGridCommand(current, value, Date.now());
    if (next !== current) publish(next);
  }
  return {
    command,
    reset() {
      // A profile switch clears presentation choices, but the race continues.
      publish(initial(current.gridding));
    },
    dispose() {
      remove();
      bus.removeRenderer(target.id);
    },
  };
}
