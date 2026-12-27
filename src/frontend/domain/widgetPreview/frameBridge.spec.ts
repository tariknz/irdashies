import { describe, expect, it, vi } from 'vitest';
import { createPreviewFrameBridge } from './frameBridge';

describe('preview frame bridge', () => {
  it('caps the driver preset at the car condition channel limit', () => {
    const send = vi.fn();
    const frame = createPreviewFrameBridge(send);
    frame.bridge.subscribe('car-condition.snapshot', vi.fn(), 25);
    expect(send).toHaveBeenCalledWith({
      type: 'preview:subscribe',
      channel: 'car-condition.snapshot',
      rate: 5,
    });
  });

  it('aggregates demand and isolates subscribers and snapshot caches between frames', () => {
    const send = vi.fn();
    const first = createPreviewFrameBridge(send);
    const second = createPreviewFrameBridge(vi.fn());
    const onFirst = vi.fn();
    const onSecond = vi.fn();
    second.bridge.subscribe('driver-controls.snapshot', onSecond);
    const stop = first.bridge.subscribe(
      'driver-controls.snapshot',
      onFirst,
      10
    );
    const stopFast = first.bridge.subscribe(
      'driver-controls.snapshot',
      vi.fn(),
      25
    );
    expect(send).toHaveBeenLastCalledWith({
      type: 'preview:subscribe',
      channel: 'driver-controls.snapshot',
      rate: 25,
    });
    first.receive('driver-controls.snapshot', {
      throttle: 0.7,
      brake: 0,
      gear: 4,
      brakeAbsActive: false,
      version: 1,
    });
    expect(onFirst).toHaveBeenCalledOnce();
    expect(onSecond).not.toHaveBeenCalled();
    stopFast();
    expect(send).toHaveBeenLastCalledWith({
      type: 'preview:subscribe',
      channel: 'driver-controls.snapshot',
      rate: 10,
    });
    stop();
    expect(send).toHaveBeenLastCalledWith({
      type: 'preview:unsubscribe',
      channel: 'driver-controls.snapshot',
    });
  });

  it('keeps a replacement listener active after a stale cleanup', () => {
    const send = vi.fn();
    const frame = createPreviewFrameBridge(send);
    const stopOld = frame.bridge.subscribe('driver-controls.snapshot', vi.fn());
    stopOld();
    const onFrame = vi.fn();
    frame.bridge.subscribe('driver-controls.snapshot', onFrame);
    send.mockClear();

    stopOld();
    frame.receive('driver-controls.snapshot', {
      throttle: 0.2,
      brake: 0,
      gear: 2,
      brakeAbsActive: false,
      version: 1,
    });
    expect(onFrame).toHaveBeenCalledOnce();
    expect(send).not.toHaveBeenCalled();
  });
});
