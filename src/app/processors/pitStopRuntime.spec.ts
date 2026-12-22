import { describe, expect, it, vi } from 'vitest';
import type {
  DashboardLayout,
  PitStopRecord,
  PitStopArchive,
  Session,
  Telemetry,
} from '@irdashies/types';
import { TrackLocation } from '@irdashies/types';
import { ChannelBus } from '../bridge/channelBridge';
import { createSessionLifecycle } from '../sessionLifecycle';
import {
  shouldRecordPitStops,
  PitStopRuntime,
  type PitStopPersistence,
} from './pitStopRuntime';

const session = (subSessionId: number): Session =>
  ({
    WeekendInfo: { SubSessionID: subSessionId },
    DriverInfo: { Drivers: [{ CarIdx: 0, UserID: 11, UserName: 'A' }] },
  }) as unknown as Session;

const frame = (sessionTime: number): Telemetry =>
  ({
    SessionTime: { value: [sessionTime] },
    SessionNum: { value: [0] },
    CarIdxTrackSurface: { value: [TrackLocation.OnTrack] },
    CarIdxOnPitRoad: { value: [false] },
  }) as unknown as Telemetry;

const savedStop: PitStopRecord = {
  id: 1,
  carIdx: 0,
  kind: 'pit',
  lap: 4,
  entryTime: 50,
  exitTime: 90,
  stallTime: 60,
  stallSeconds: 25,
  stallEnteredAt: null,
  driverIdIn: 11,
  driverNameIn: 'A',
  driverIdOut: 11,
  driverNameOut: 'A',
  classPositionIn: 1,
  classPositionOut: 1,
  compoundIn: 0,
  compoundOut: 0,
  fastRepairs: 0,
};

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const setup = () => {
  const loads = new Map<number, (archive: PitStopArchive | null) => void>();
  const persistence = {
    load: vi.fn<PitStopPersistence['load']>(
      (key) => new Promise((resolve) => loads.set(key.subSessionId, resolve))
    ),
    save: vi.fn<PitStopPersistence['save']>(),
  };
  const bus = new ChannelBus();
  const publish = vi.spyOn(bus, 'publish');
  const runtime = new PitStopRuntime(
    bus,
    createSessionLifecycle(),
    { markStart: vi.fn(), markEnd: vi.fn() },
    persistence
  );
  const published = () =>
    publish.mock.calls.at(-1)?.[1] as { stops: PitStopRecord[] } | undefined;
  return { runtime, persistence, loads, published, bus, publish };
};

describe('PitStopRuntime', () => {
  it('records for history and count readers, including duplicate widgets', () => {
    const layout = (
      history?: string,
      showPitCount = false,
      enabled = true
    ): DashboardLayout => ({
      widgets: [
        {
          id: 'relative-2',
          type: 'relative',
          layout: { x: 0, y: 0, width: 480, height: 200 },
          enabled,
          config: { compound: { enabled: true, history, showPitCount } },
        },
      ],
    });
    expect(shouldRecordPitStops(layout())).toBe(false);
    expect(shouldRecordPitStops(layout('current'))).toBe(false);
    expect(shouldRecordPitStops(layout('current', true))).toBe(true);
    expect(shouldRecordPitStops(layout('changes'))).toBe(true);
    expect(shouldRecordPitStops(layout('all', false, false))).toBe(false);
  });

  it('does not start capture for a browser source on its own', () => {
    const { runtime, bus, persistence, publish } = setup();
    runtime.updateEnabled(false);
    runtime.onSession(session(1001));
    const target = {
      id: 1,
      isVisible: () => true,
      isDestroyed: () => false,
      send: vi.fn(),
    };
    bus.subscribe(target, 'tyre-history.snapshot');
    bus.subscribe(target, 'pit-stops.snapshot');
    runtime.onFrame(frame(6));
    expect(persistence.load).not.toHaveBeenCalled();
    expect(persistence.save).not.toHaveBeenCalled();
    expect(publish).toHaveBeenCalledWith('tyre-history.snapshot', null);
    runtime.updateEnabled(true);
    runtime.onFrame(frame(7));
    expect(persistence.load).toHaveBeenCalledOnce();
    runtime.dispose();
    bus.dispose();
  });

  it('reports unavailable counts during restore and publishes zero when no stops were observed', async () => {
    const { runtime, bus, loads, publish } = setup();
    const target = {
      id: 1,
      isVisible: () => true,
      isDestroyed: () => false,
      send: vi.fn(),
    };
    bus.subscribe(target, 'tyre-history.snapshot');
    runtime.onSession(session(1001));
    runtime.onFrame(frame(6));
    expect(publish).toHaveBeenCalledWith('tyre-history.snapshot', null);
    loads.get(1001)?.(null);
    await settle();
    expect(publish).toHaveBeenLastCalledWith('tyre-history.snapshot', {});
    runtime.dispose();
    bus.dispose();
  });

  it('seeds the tyre channel on demand and skips unrelated frames and replay seeks', async () => {
    const { runtime, bus, publish, loads } = setup();
    runtime.onSession(session(1001));
    runtime.onFrame(frame(100));
    loads.get(1001)?.({ stops: [savedStop] });
    await settle();
    const histories = () =>
      publish.mock.calls.filter((call) => call[0] === 'tyre-history.snapshot');
    expect(histories()).toHaveLength(0);
    bus.subscribe(
      { id: 1, isVisible: () => true, isDestroyed: () => false, send: vi.fn() },
      'tyre-history.snapshot'
    );
    expect(histories()).toEqual([
      ['tyre-history.snapshot', { 0: { count: 1, all: [0], changes: [] } }],
    ]);
    runtime.onFrame(frame(110));
    runtime.updateReplayPaused(true);
    runtime.onFrame(frame(10));
    runtime.updateReplayPaused(false);
    runtime.onFrame(frame(120));
    expect(histories()).toHaveLength(1);
    runtime.onSession(session(2002));
    expect(histories().at(-1)?.[1]).toBeNull();
    runtime.dispose();
    bus.dispose();
  });

  it('preserves the existing archive when the initial read fails', async () => {
    const { runtime, persistence, published } = setup();
    persistence.load.mockRejectedValueOnce(new Error('File unavailable'));
    runtime.onSession(session(1001));
    runtime.onFrame(frame(5));
    await settle();
    const withSurface = (
      time: number,
      surface: TrackLocation,
      onPitRoad: boolean
    ) =>
      ({
        ...frame(time),
        CarIdxTrackSurface: { value: [surface] },
        CarIdxOnPitRoad: { value: [onPitRoad] },
      }) as Telemetry;
    runtime.onFrame(withSurface(6, TrackLocation.ApproachingPits, true));
    runtime.onFrame(withSurface(10, TrackLocation.InPitStall, true));
    runtime.onFrame(frame(20));
    expect(published()?.stops[0].exitTime).toBe(20);
    expect(persistence.save).not.toHaveBeenCalled();
    runtime.dispose();
  });

  it('restores the saved stops of the current session', async () => {
    const { runtime, loads, published } = setup();
    runtime.onSession(session(1001));
    runtime.onFrame(frame(100));
    loads.get(1001)?.({ stops: [savedStop] });
    await settle();
    expect(published()?.stops).toEqual([savedStop]);
  });

  it('drops a restore that finishes after the event has changed', async () => {
    const { runtime, persistence, loads, published } = setup();
    runtime.onSession(session(1001));
    runtime.onFrame(frame(100));
    runtime.onSession(session(2002));
    loads.get(1001)?.({ stops: [savedStop] });
    await settle();

    expect(published()?.stops ?? []).toEqual([]);
    expect(persistence.save).not.toHaveBeenCalled();

    runtime.onFrame(frame(10));
    expect(persistence.load).toHaveBeenLastCalledWith({
      subSessionId: 2002,
      sessionNum: 0,
    });
  });
});
