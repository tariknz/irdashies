import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  IncidentType,
  type Incident,
  type PitStopsSnapshot,
  type TyreHistoryUpdate,
} from '@irdashies/types';
import { createWidgetPreviewRuntime } from './widgetPreviewRuntime';
import fixture from '../irsdk/node/utils/mock-data/telemetry.json';

afterEach(() => vi.useRealTimers());

describe('widget preview runtime', () => {
  it('immediately shows repeat stops, changes and live compounds when switching the tyre preview', async () => {
    vi.useFakeTimers();
    const original = [...fixture.CarIdxTireCompound.value];
    const snapshots: TyreHistoryUpdate[] = [];
    const runtime = createWidgetPreviewRuntime(
      {
        id: 1,
        isDestroyed: () => false,
        isVisible: () => true,
        send: (_, channel, data) => {
          if (channel === 'tyre-history.snapshot')
            snapshots.push(data as TyreHistoryUpdate);
        },
      },
      { markStart: vi.fn(), markEnd: vi.fn() },
      vi.fn(),
      { demo: 'tyres' }
    );
    try {
      const { DriverCarIdx, DriverTires } = runtime.getSession().DriverInfo;
      runtime.subscribe('tyre-history.snapshot');
      expect(snapshots[0].countsAvailable).toBe(true);
      expect(snapshots[0].cars[DriverCarIdx]).toEqual({
        count: 2,
        all: [0, 0],
        changes: [0],
      });
      runtime.unsubscribe('tyre-history.snapshot');
      await vi.advanceTimersByTimeAsync(250);
      const telemetry = runtime.getTelemetry();
      if (!telemetry) throw new Error('Preview did not publish a frame');
      const current = telemetry.CarIdxTireCompound.value[DriverCarIdx];
      expect(DriverTires[current].TireCompoundType).toBe('Hard');
      expect(DriverTires[0].TireCompoundType).toBe('Medium');
      runtime.subscribe('tyre-history.snapshot');
      expect(snapshots).toEqual([snapshots[0], snapshots[0]]);
      expect(fixture.CarIdxTireCompound.value).toEqual(original);
    } finally {
      runtime.dispose();
    }
  });

  it('runs real demo channels in separate buses and stops all timers on disposal', async () => {
    vi.useFakeTimers();
    const originalFlags = [...fixture.SessionFlags.value];
    const firstSend = vi.fn();
    const secondSend = vi.fn();
    const target = (send: typeof firstSend) => ({
      id: 1,
      isDestroyed: () => false,
      isVisible: () => true,
      send,
    });
    const metrics = { markStart: vi.fn(), markEnd: vi.fn() };
    const errors = vi.fn();
    const first = createWidgetPreviewRuntime(
      target(firstSend),
      metrics,
      errors
    );
    const second = createWidgetPreviewRuntime(
      target(secondSend),
      metrics,
      errors
    );
    expect(first.getSession().DriverInfo.Drivers.length).toBeGreaterThan(0);
    first.subscribe('driver-controls.snapshot', 25);
    second.subscribe('track-state.snapshot', 5);
    await vi.advanceTimersByTimeAsync(300);
    expect(
      firstSend.mock.calls.some(
        (call) => call[1] === 'driver-controls.snapshot'
      )
    ).toBe(true);
    expect(
      firstSend.mock.calls.some((call) => call[1] === 'track-state.snapshot')
    ).toBe(false);
    expect(
      secondSend.mock.calls.some(
        (call) => call[1] === 'driver-controls.snapshot'
      )
    ).toBe(false);
    expect(errors).not.toHaveBeenCalled();
    expect(fixture.SessionFlags.value).toEqual(originalFlags);
    first.dispose();
    firstSend.mockClear();
    await vi.advanceTimersByTimeAsync(300);
    expect(firstSend).not.toHaveBeenCalled();
    second.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('publishes the pit stops and incidents of the demo world', async () => {
    vi.useFakeTimers();
    const delivered: { channel: unknown; payload: unknown }[] = [];
    const send = vi.fn((_event: unknown, channel: unknown, payload: unknown) =>
      delivered.push({ channel, payload: structuredClone(payload) })
    );
    const runtime = createWidgetPreviewRuntime(
      { id: 1, isDestroyed: () => false, isVisible: () => true, send },
      { markStart: vi.fn(), markEnd: vi.fn() },
      vi.fn()
    );
    runtime.subscribe('pit-stops.snapshot');
    runtime.subscribe('raceControl.incidents');
    await vi.advanceTimersByTimeAsync(20_000);
    const published = (channel: string) =>
      delivered
        .filter((delivery) => delivery.channel === channel)
        .map((delivery) => delivery.payload);
    expect(
      published('pit-stops.snapshot').some(
        (snapshot) => (snapshot as PitStopsSnapshot).stops.length > 0
      )
    ).toBe(true);
    expect(
      published('raceControl.incidents').some(
        (incident) => (incident as Incident).type === IncidentType.PitEntry
      )
    ).toBe(true);
    runtime.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });
});
