import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  DriverControlsSnapshot,
  FuelProjectionSnapshot,
  IrSdkSourceBridge,
  Session,
  Telemetry,
} from '@irdashies/types';
import {
  createPreviewChannelRuntime,
  createSitePreviewBridge,
} from './previewChannelRuntime';
import { render } from '@testing-library/react';
import { createElement } from 'react';
import { RunningStateProvider } from '../../../src/frontend/context/RunningStateContext/RunningStateContext';
import mockTelemetry from '../../../src/app/irsdk/node/utils/mock-data/telemetry.json';
import mockSession from '../../../src/app/irsdk/node/utils/mock-data/session.json';
import { GlobalFlags, SessionState } from '@irdashies/types';
import { generateMockData } from '../../../src/app/demo/generateMockData';

const DELIVERY_INTERVAL_MS = 60; // driver-controls.snapshot defaults to 25Hz

const flushDeliveries = () => vi.advanceTimersByTimeAsync(DELIVERY_INTERVAL_MS);

const setValue = (frame: Telemetry, key: string, value: number): void => {
  (frame as unknown as Record<string, { value: number[] }>)[key].value[0] =
    value;
};

const frameAt = (sessionTime: number, throttle: number): Telemetry => {
  const frame = structuredClone(mockTelemetry) as unknown as Telemetry;
  setValue(frame, 'SessionTime', sessionTime);
  setValue(frame, 'Throttle', throttle);
  return frame;
};

const createFakeSource = () => {
  const telemetryCallbacks = new Set<(value: Telemetry) => void>();
  const sessionCallbacks = new Set<(value: Session) => void>();

  const source: IrSdkSourceBridge = {
    onTelemetry: (callback) => {
      telemetryCallbacks.add(callback);
      return () => telemetryCallbacks.delete(callback);
    },
    onSessionData: (callback) => {
      sessionCallbacks.add(callback);
      return () => sessionCallbacks.delete(callback);
    },
    onRunningState: () => () => undefined,
    // Broadcast commands added for the Gantry's race-control features; the
    // preview never drives the replay, so they are inert here.
    changeCameraNumber: () => undefined,
    changeReplaySpeed: () => undefined,
    changeReplayPosition: () => undefined,
    triggerReplaySessionSearch: () => undefined,
    stop: () => undefined,
  };

  return {
    source,
    emitSession: (session: Session) =>
      sessionCallbacks.forEach((cb) => cb(session)),
    emitFrame: (frame: Telemetry) =>
      telemetryCallbacks.forEach((cb) => cb(frame)),
    telemetrySubscriberCount: () => telemetryCallbacks.size,
    sessionSubscriberCount: () => sessionCallbacks.size,
    /** Mirrors generateMockData's stop(), which drops every subscriber. */
    wipeAllSubscribers: () => {
      telemetryCallbacks.clear();
      sessionCallbacks.clear();
    },
  };
};

describe('createPreviewChannelRuntime', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('releases the previous widget demo on switch and stops on disconnect', async () => {
    const bridge = createSitePreviewBridge(document.createElement('div'));
    const before = vi.getTimerCount();
    await bridge.connect('full');
    const first = vi.fn();
    bridge.subscribe('driver-controls.snapshot', first);
    await flushDeliveries();
    expect(first).toHaveBeenCalled();
    const count = first.mock.calls.length;

    await bridge.connect('steadyPlayer');
    const next = vi.fn();
    bridge.subscribe('driver-controls.snapshot', next);
    await flushDeliveries();
    expect(first).toHaveBeenCalledTimes(count);
    expect(next).toHaveBeenCalled();
    await bridge.disconnect();
    expect(await bridge.getTelemetry()).toBeNull();
    expect(vi.getTimerCount()).toBe(before);
  });

  it('feeds an active race to fuel calculations instead of the fixture checkered state', async () => {
    const source = generateMockData();
    const runtime = createPreviewChannelRuntime(source);
    const snapshots: FuelProjectionSnapshot[] = [];
    runtime.bridge.subscribe('fuel.projection', (snapshot) =>
      snapshots.push(snapshot)
    );
    await vi.advanceTimersByTimeAsync(250);
    expect(snapshots.at(-1)?.sessionState).toBe(SessionState.Racing);
    expect(snapshots.at(-1)?.sessionFlags).toBe(GlobalFlags.Green);
    expect(snapshots.at(-1)?.sessionLapsRemain).toBe(12);
    runtime.dispose();
    source.stop();
  });

  it('runs the real processors in-page and delivers derived snapshots', async () => {
    const fake = createFakeSource();
    const runtime = createPreviewChannelRuntime(fake.source);
    const throttles: (number | undefined)[] = [];

    const unsubscribe = runtime.bridge.subscribe(
      'driver-controls.snapshot',
      (payload: DriverControlsSnapshot) => throttles.push(payload.throttle)
    );

    fake.emitSession(mockSession as unknown as Session);
    fake.emitFrame(frameAt(100, 0.25));
    await flushDeliveries();

    expect(throttles).toContain(0.25);

    unsubscribe();
    runtime.dispose();
  });

  it('can deliver a channel after rejecting an invalid subscription rate', async () => {
    const fake = createFakeSource();
    const runtime = createPreviewChannelRuntime(fake.source);
    const rejected = vi.fn();
    runtime.bridge.subscribe('driver-controls.snapshot', rejected, NaN);
    const received = vi.fn();
    runtime.bridge.subscribe('driver-controls.snapshot', received, 25);

    fake.emitSession(mockSession as unknown as Session);
    fake.emitFrame(frameAt(100, 0.33));
    await flushDeliveries();

    expect(received).toHaveBeenCalledWith(
      expect.objectContaining({ throttle: 0.33 })
    );
    expect(rejected).not.toHaveBeenCalled();
    runtime.dispose();
  });

  it('keeps delivering as telemetry changes, so the preview animates', async () => {
    const fake = createFakeSource();
    const runtime = createPreviewChannelRuntime(fake.source);
    const throttles: (number | undefined)[] = [];

    const unsubscribe = runtime.bridge.subscribe(
      'driver-controls.snapshot',
      (payload: DriverControlsSnapshot) => throttles.push(payload.throttle)
    );

    fake.emitSession(mockSession as unknown as Session);
    // Session time has to advance past the processor's tick interval for the
    // frame to count as due, and wall-clock time has to advance past the
    // channel's delivery interval for each snapshot to reach the consumer.
    fake.emitFrame(frameAt(100, 0.2));
    await flushDeliveries();
    fake.emitFrame(frameAt(101, 0.6));
    await flushDeliveries();
    fake.emitFrame(frameAt(102, 1));
    await flushDeliveries();

    expect(throttles).toContain(0.2);
    expect(throttles).toContain(0.6);
    expect(throttles).toContain(1);

    unsubscribe();
    runtime.dispose();
  });

  it('stops delivering once the last consumer unsubscribes', async () => {
    const fake = createFakeSource();
    const runtime = createPreviewChannelRuntime(fake.source);
    const throttles: (number | undefined)[] = [];

    const unsubscribe = runtime.bridge.subscribe(
      'driver-controls.snapshot',
      (payload: DriverControlsSnapshot) => throttles.push(payload.throttle)
    );
    fake.emitSession(mockSession as unknown as Session);
    fake.emitFrame(frameAt(100, 0.25));
    await flushDeliveries();
    const deliveredWhileSubscribed = throttles.length;

    unsubscribe();
    fake.emitFrame(frameAt(101, 0.75));
    await flushDeliveries();

    expect(deliveredWhileSubscribed).toBeGreaterThan(0);
    expect(throttles).not.toContain(0.75);
    expect(throttles.length).toBe(deliveredWhileSubscribed);

    runtime.dispose();
  });

  it('delivers even while the document reports hidden', async () => {
    // Regression: gating the renderer target on `document.visibilityState`
    // meant a subscription created while hidden never fired
    // notifySubscriberCount, so ProcessorHost never activated the processor
    // and the preview stayed empty forever. Documents can report hidden while
    // still painting (occluded tab, automation), so delivery must not depend
    // on it.
    const visibility = vi
      .spyOn(document, 'visibilityState', 'get')
      .mockReturnValue('hidden');

    try {
      const fake = createFakeSource();
      const runtime = createPreviewChannelRuntime(fake.source);
      const throttles: (number | undefined)[] = [];

      const unsubscribe = runtime.bridge.subscribe(
        'driver-controls.snapshot',
        (payload: DriverControlsSnapshot) => throttles.push(payload.throttle)
      );

      fake.emitSession(mockSession as unknown as Session);
      fake.emitFrame(frameAt(100, 0.42));
      await flushDeliveries();

      expect(throttles).toContain(0.42);

      unsubscribe();
      runtime.dispose();
    } finally {
      visibility.mockRestore();
    }
  });

  it('delivers each snapshot as a fresh object, never the live processor state', async () => {
    // Regression: processors publish `this.latest` — one object mutated in
    // place each tick. In the real app Electron IPC structured-clones every
    // delivery, and the frontend's change detection (Object.is in channel
    // selections, useSyncExternalStore, useMemo deps on snapshot arrays)
    // depends on that fresh identity. Delivering the live object instead made
    // every delivery reference-equal to the first, so widgets mounted at page
    // load froze on the processor's empty initial snapshot until remounted.
    const fake = createFakeSource();
    const runtime = createPreviewChannelRuntime(fake.source);
    const payloads: DriverControlsSnapshot[] = [];

    const unsubscribe = runtime.bridge.subscribe(
      'driver-controls.snapshot',
      (payload: DriverControlsSnapshot) => payloads.push(payload)
    );

    fake.emitSession(mockSession as unknown as Session);
    fake.emitFrame(frameAt(100, 0.2));
    await flushDeliveries();
    fake.emitFrame(frameAt(101, 0.6));
    await flushDeliveries();

    expect(payloads.length).toBeGreaterThanOrEqual(2);
    // Distinct identity per delivery — the property all change detection needs.
    expect(payloads[0]).not.toBe(payloads[1]);
    // Earlier snapshots must not be retroactively mutated by later processor
    // ticks. Without the clone every entry here is the same live object, so
    // at assert time they would all read the final throttle and no payload
    // holding the earlier value could exist.
    expect(payloads.some((p) => p.throttle === 0.2)).toBe(true);
    expect(payloads.some((p) => p.throttle === 0.6)).toBe(true);

    unsubscribe();
    runtime.dispose();
  });

  it('keeps the shared source running when a provider unmounts', async () => {
    const fake = createFakeSource();
    let stopCalls = 0;
    const destructiveSource: IrSdkSourceBridge = {
      ...fake.source,
      stop: () => {
        stopCalls += 1;
        fake.wipeAllSubscribers();
      },
    };

    const runtime = createPreviewChannelRuntime(destructiveSource);
    const throttles: (number | undefined)[] = [];
    const unsubscribe = runtime.bridge.subscribe(
      'driver-controls.snapshot',
      (payload: DriverControlsSnapshot) => throttles.push(payload.throttle)
    );

    const provider = render(
      createElement(RunningStateProvider, {
        bridge: destructiveSource,
        children: null,
      })
    );
    provider.unmount();

    fake.emitSession(mockSession as unknown as Session);
    fake.emitFrame(frameAt(100, 0.33));
    await flushDeliveries();

    expect(stopCalls).toBe(0);
    expect(fake.telemetrySubscriberCount()).toBe(1);
    expect(throttles).toContain(0.33);

    unsubscribe();
    runtime.dispose();
  });

  it('releases its telemetry and session subscriptions on dispose', () => {
    const fake = createFakeSource();
    const runtime = createPreviewChannelRuntime(fake.source);

    expect(fake.telemetrySubscriberCount()).toBe(1);
    expect(fake.sessionSubscriberCount()).toBe(1);

    runtime.dispose();

    expect(fake.telemetrySubscriberCount()).toBe(0);
    expect(fake.sessionSubscriberCount()).toBe(0);
  });
});
