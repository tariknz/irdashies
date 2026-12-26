import * as fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createPitStopHistoryStore } from '../storage/pitStopHistory';
import { describe, expect, it, vi } from 'vitest';
import type { IrSdkSourceBridge, Session, Telemetry } from '@irdashies/types';
import { IncidentType } from '@irdashies/types';
import { SessionState, TrackLocation } from '../../types/irSdk/enums';
import type { ChannelBus } from '../bridge/channelBus';
import { ReplayRebuildRuntime } from './replayRebuildRuntime';

const session = () =>
  ({
    WeekendInfo: { SubSessionID: 123, TrackLength: '5.000 km' },
    SessionInfo: { Sessions: [{ SessionNum: 0, SessionType: 'Race' }] },
    DriverInfo: {
      Drivers: [
        {
          CarIdx: 0,
          UserName: 'Test',
          CarNumber: '99',
          TeamName: '',
          CarIsPaceCar: 0,
        },
      ],
    },
  }) as unknown as Session;

const frame = (
  replayFrame: number,
  sessionTime: number,
  onPitRoad = false,
  sessionState = SessionState.Racing,
  sessionNum = 0,
  trackSurface = TrackLocation.OnTrack,
  framesRemaining = replayFrame <= 200 ? 200 - replayFrame : 1000
): Telemetry =>
  ({
    ReplayFrameNum: { value: [replayFrame] },
    ReplayFrameNumEnd: { value: [framesRemaining] },
    ReplayPlaySpeed: { value: [16] },
    SessionTime: { value: [sessionTime] },
    SessionNum: { value: [sessionNum] },
    SessionState: { value: [sessionState] },
    CarIdxLapDistPct: { value: [0.5] },
    CarIdxLap: { value: [3] },
    CarIdxTrackSurface: { value: [trackSurface] },
    CarIdxSessionFlags: { value: [0] },
    CarIdxOnPitRoad: { value: [onPitRoad] },
  }) as unknown as Telemetry;

describe('ReplayRebuildRuntime', () => {
  it('rejects an empty session selection without changing replay state', async () => {
    const mergeIncidents = vi.fn().mockResolvedValue(undefined);
    const runtime = new ReplayRebuildRuntime(
      { publish: vi.fn() } as unknown as ChannelBus,
      () => undefined,
      mergeIncidents,
      vi.fn(),
      vi.fn(),
      vi.fn().mockResolvedValue(undefined),
      vi.fn()
    );

    runtime.onSession(session());
    await expect(runtime.start([])).rejects.toThrow(
      'No sessions selected for rebuild'
    );
    expect(runtime.getSnapshot().status.kind).toBe('idle');
    expect(mergeIncidents).not.toHaveBeenCalled();
  });

  it('streams a detected event before saving the completed rebuild', async () => {
    const publish = vi.fn();
    const mergeIncidents = vi.fn().mockResolvedValue(undefined);
    const bridge = {
      triggerReplaySessionSearch: vi.fn(),
      changeReplaySpeed: vi.fn(),
      changeReplayPosition: vi.fn(),
    } as unknown as IrSdkSourceBridge;
    const runtime = new ReplayRebuildRuntime(
      { publish } as unknown as ChannelBus,
      () => bridge,
      mergeIncidents,
      vi.fn(),
      vi.fn(),
      vi.fn().mockResolvedValue(undefined),
      vi.fn()
    );

    runtime.onSession(session());
    runtime.onFrame(frame(6000, 100));
    await runtime.start([0]);
    runtime.onFrame(frame(6001, 100));
    expect(
      publish.mock.calls.some(
        ([channel]) => channel === 'replay.rebuild.incident'
      )
    ).toBe(false);

    runtime.onFrame(frame(0, 0));
    runtime.onFrame(frame(24, 0.4, true));
    runtime.onFrame(frame(48, 0.8, true));
    runtime.onFrame(frame(72, 1.2, true));

    const streamed = publish.mock.calls
      .filter(([channel]) => channel === 'replay.rebuild.incident')
      .map(([, incident]) => incident);
    expect(streamed).toHaveLength(1);
    expect(streamed[0].type).toBe(IncidentType.PitEntry);
    expect(mergeIncidents).not.toHaveBeenCalled();

    runtime.onFrame(frame(199, 2, true));
    await vi.waitFor(() =>
      expect(
        publish.mock.calls.some(
          ([channel, payload]) =>
            channel === 'replay.rebuild' && payload.status.kind === 'done'
        )
      ).toBe(true)
    );
    expect(mergeIncidents).toHaveBeenCalledWith('123', streamed);
    expect(bridge.changeReplayPosition).toHaveBeenCalled();
  });

  it('saves discovered incidents while the sweep is still running', async () => {
    vi.useFakeTimers();
    try {
      const mergeIncidents = vi.fn().mockResolvedValue(undefined);
      const bridge = {
        triggerReplaySessionSearch: vi.fn(),
        changeReplaySpeed: vi.fn(),
        changeReplayPosition: vi.fn(),
      } as unknown as IrSdkSourceBridge;
      const runtime = new ReplayRebuildRuntime(
        { publish: vi.fn() } as unknown as ChannelBus,
        () => bridge,
        mergeIncidents,
        vi.fn(),
        vi.fn(),
        vi.fn().mockResolvedValue(undefined),
        vi.fn()
      );

      runtime.onSession(session());
      runtime.onFrame(frame(6000, 100));
      await runtime.start([0]);
      runtime.onFrame(frame(0, 0));
      runtime.onFrame(frame(24, 0.4, true));
      runtime.onFrame(frame(48, 0.8, true));
      runtime.onFrame(frame(72, 1.2, true));
      expect(mergeIncidents).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1000);

      expect(runtime.getSnapshot().status.kind).toBe('sweeping');
      expect(mergeIncidents).toHaveBeenCalledOnce();
      expect(mergeIncidents.mock.calls[0][0]).toBe('123');
      expect(mergeIncidents.mock.calls[0][1]).toMatchObject([
        { type: IncidentType.PitEntry },
      ]);
      await runtime.cancel();
    } finally {
      vi.useRealTimers();
    }
  });

  it('interrupts the scan if an incident checkpoint cannot be saved', async () => {
    vi.useFakeTimers();
    try {
      const runtime = new ReplayRebuildRuntime(
        { publish: vi.fn() } as unknown as ChannelBus,
        () =>
          ({
            triggerReplaySessionSearch: vi.fn(),
            changeReplaySpeed: vi.fn(),
            changeReplayPosition: vi.fn(),
          }) as unknown as IrSdkSourceBridge,
        vi.fn().mockRejectedValue(new Error('disk full')),
        vi.fn(),
        vi.fn(),
        vi.fn().mockResolvedValue(undefined),
        vi.fn()
      );

      runtime.onSession(session());
      runtime.onFrame(frame(6000, 100));
      await runtime.start([0]);
      runtime.onFrame(frame(0, 0));
      runtime.onFrame(frame(24, 0.4, true));
      runtime.onFrame(frame(48, 0.8, true));
      runtime.onFrame(frame(72, 1.2, true));

      await vi.advanceTimersByTimeAsync(1000);

      expect(runtime.getSnapshot().status.kind).toBe('interrupted');
    } finally {
      vi.useRealTimers();
    }
  });

  it('waits through CoolDown and advances on the next session frame', async () => {
    const complete = vi.fn().mockResolvedValue(undefined);
    const bridge = {
      triggerReplaySessionSearch: vi.fn(),
      changeReplaySpeed: vi.fn(),
      changeReplayPosition: vi.fn(),
    } as unknown as IrSdkSourceBridge;
    const runtime = new ReplayRebuildRuntime(
      { publish: vi.fn() } as unknown as ChannelBus,
      () => bridge,
      vi.fn().mockResolvedValue(undefined),
      vi.fn(),
      vi.fn(),
      complete,
      vi.fn()
    );

    runtime.onSession(session());
    runtime.onFrame(frame(6000, 100));
    await runtime.start([0, 1]);
    runtime.onFrame(frame(0, 0));
    runtime.onFrame(frame(24, 0.4, false, SessionState.Checkered));
    expect(complete).not.toHaveBeenCalled();
    runtime.onFrame(frame(48, 0.8, false, SessionState.CoolDown));

    expect(runtime.getSnapshot().status).toMatchObject({
      kind: 'sweeping',
      sessionNum: 0,
    });
    runtime.onFrame(
      frame(500, 0, false, SessionState.Racing, 1, TrackLocation.OnTrack, 2000)
    );
    expect(runtime.getSnapshot().status).toMatchObject({
      kind: 'sweeping',
      sessionNum: 1,
    });
    expect(bridge.triggerReplaySessionSearch).toHaveBeenCalledOnce();
    expect(complete).not.toHaveBeenCalled();
  });

  it('continues through practice, qualifying, warmup, and race at 16x', async () => {
    const complete = vi.fn().mockResolvedValue(undefined);
    const triggerReplaySessionSearch = vi.fn();
    const changeReplaySpeed = vi.fn();
    const bridge = {
      triggerReplaySessionSearch,
      changeReplaySpeed,
      changeReplayPosition: vi.fn(),
    } as unknown as IrSdkSourceBridge;
    const runtime = new ReplayRebuildRuntime(
      { publish: vi.fn() } as unknown as ChannelBus,
      () => bridge,
      vi.fn().mockResolvedValue(undefined),
      vi.fn(),
      vi.fn(),
      complete,
      vi.fn()
    );

    runtime.onSession(session());
    runtime.onFrame(frame(6000, 100));
    await runtime.start([0, 1, 2, 3]);
    runtime.onFrame(frame(0, 0));
    runtime.onFrame(frame(48, 0.8, false, SessionState.CoolDown));
    expect(runtime.getSnapshot().status).toMatchObject({
      kind: 'sweeping',
      sessionNum: 0,
      totalSessions: 4,
    });

    runtime.onFrame(frame(50, 0, false, SessionState.Racing, 1));
    runtime.onFrame(frame(98, 0.8, false, SessionState.CoolDown, 1));
    expect(runtime.getSnapshot().status).toMatchObject({
      kind: 'sweeping',
      sessionNum: 1,
      totalSessions: 4,
    });

    runtime.onFrame(frame(100, 0, false, SessionState.Racing, 2));
    runtime.onFrame(frame(148, 0.8, false, SessionState.CoolDown, 2));
    runtime.onFrame(frame(150, 0, false, SessionState.Racing, 3));
    runtime.onFrame(frame(199, 0.8, false, SessionState.CoolDown, 3));

    await vi.waitFor(() => expect(complete).toHaveBeenCalledOnce());
    expect(complete.mock.calls[0][0].sessionNums).toEqual([0, 1, 2, 3]);
    expect(complete.mock.calls[0][0].sweepSpeed).toBe(16);
    expect(triggerReplaySessionSearch.mock.calls).toEqual([[0, 0]]);
    expect(changeReplaySpeed.mock.calls.slice(0, 4)).toEqual([
      [16, false],
      [16, false],
      [16, false],
      [16, false],
    ]);
  });

  it('detects incidents during the sweep without seeking back', async () => {
    const publish = vi.fn();
    const changeReplaySpeed = vi.fn();
    const bridge = {
      triggerReplaySessionSearch: vi.fn(),
      changeReplaySpeed,
      changeReplayPosition: vi.fn(),
    } as unknown as IrSdkSourceBridge;
    const runtime = new ReplayRebuildRuntime(
      { publish } as unknown as ChannelBus,
      () => bridge,
      vi.fn().mockResolvedValue(undefined),
      vi.fn(),
      vi.fn(),
      vi.fn().mockResolvedValue(undefined),
      vi.fn()
    );

    runtime.onSession(session());
    runtime.onFrame(frame(6000, 100));
    await runtime.start([0]);
    runtime.onFrame(frame(0, 0));
    runtime.onFrame(
      frame(24, 0.4, false, SessionState.Racing, 0, TrackLocation.OffTrack)
    );
    runtime.onFrame(
      frame(48, 0.8, false, SessionState.Racing, 0, TrackLocation.OffTrack)
    );
    runtime.onFrame(frame(72, 1.2, false, SessionState.CoolDown));

    expect(runtime.getSnapshot().status.kind).toBe('sweeping');
    expect(changeReplaySpeed.mock.calls).toEqual([[16, false]]);
    expect(bridge.triggerReplaySessionSearch).toHaveBeenCalledOnce();
    expect(
      publish.mock.calls.some(
        ([channel, incident]) =>
          channel === 'replay.rebuild.incident' &&
          incident.type === IncidentType.OffTrack
      )
    ).toBe(true);
  });

  it('can finish the current scan without waiting for later replay sessions', async () => {
    const complete = vi.fn().mockResolvedValue(undefined);
    const runtime = new ReplayRebuildRuntime(
      { publish: vi.fn() } as unknown as ChannelBus,
      () =>
        ({
          triggerReplaySessionSearch: vi.fn(),
          changeReplaySpeed: vi.fn(),
          changeReplayPosition: vi.fn(),
        }) as unknown as IrSdkSourceBridge,
      vi.fn().mockResolvedValue(undefined),
      vi.fn(),
      vi.fn(),
      complete,
      vi.fn()
    );

    runtime.onSession(session());
    runtime.onFrame(frame(6000, 100));
    await runtime.start([0, 1]);
    runtime.onFrame(frame(0, 0));
    expect(runtime.getSnapshot().status).toMatchObject({
      kind: 'sweeping',
      canFinishScan: true,
    });
    runtime.finishScan();

    await vi.waitFor(() => expect(complete).toHaveBeenCalledOnce());
    expect(complete.mock.calls[0][0].sessionNums).toEqual([0]);
  });
});

it.each(['event', 'source'])(
  'discards scan progress on a %s change and pins pending incidents to the original archive',
  async (change) => {
    const merge = vi.fn().mockResolvedValue(undefined);
    const complete = vi.fn();
    const runtime = new ReplayRebuildRuntime(
      { publish: vi.fn() } as unknown as ChannelBus,
      () => undefined,
      merge,
      vi.fn(),
      vi.fn(),
      complete,
      vi.fn()
    );
    runtime.onSession(session());
    await runtime.start([0]);
    runtime.onFrame(frame(0, 0));
    runtime.onFrame(frame(24, 0.4, true));
    runtime.onFrame(frame(48, 0.8, true));
    runtime.onFrame(frame(72, 1.2, true));
    if (change === 'source') runtime.onSourceChanged();
    else {
      const next = session();
      next.WeekendInfo.SubSessionID = 456;
      runtime.onSession(next);
    }
    await runtime.resume();
    runtime.finishScan();
    await runtime.flushOnShutdown();
    expect(runtime.getSnapshot().status.kind).toBe('idle');
    expect(merge).toHaveBeenCalledExactlyOnceWith(
      '123',
      expect.arrayContaining([
        expect.objectContaining({ type: IncidentType.PitEntry }),
      ])
    );
    expect(complete).not.toHaveBeenCalled();
  }
);

it('waits for history persistence on shutdown and never reports completion after a failed write', async () => {
  const complete = vi.fn();
  const pending = Promise.withResolvers<undefined>();
  const mergeLaps = vi.fn(() => pending.promise);
  const runtime = new ReplayRebuildRuntime(
    { publish: vi.fn() } as unknown as ChannelBus,
    () => undefined,
    vi.fn(),
    mergeLaps,
    vi.fn(),
    complete,
    vi.fn()
  );
  runtime.onSession(session());
  await runtime.start([0]);
  runtime.onFrame(frame(0, 0));
  runtime.finishScan();
  const shutdown = runtime.flushOnShutdown();
  await vi.waitFor(() => expect(mergeLaps).toHaveBeenCalled());
  expect(complete).not.toHaveBeenCalled();
  pending.reject(new Error('write failed'));
  await shutdown;
  expect(complete).not.toHaveBeenCalled();
  expect(runtime.getSnapshot().status).toMatchObject({
    kind: 'interrupted',
    retry: 'finish',
  });
  mergeLaps.mockResolvedValue(undefined);
  await runtime.resume();
  expect(complete).toHaveBeenCalledOnce();
});

it('retains all three completed stops on disk after Finish scan at the first stop', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'rebuild-pits-'));
  try {
    const file = path.join(dir, 'pits.json');
    const key = { subSessionId: 123, sessionNum: 0 };
    const scan = async (visits: number) => {
      const store = createPitStopHistoryStore(file);
      const complete = vi.fn();
      const runtime = new ReplayRebuildRuntime(
        { publish: vi.fn() } as unknown as ChannelBus,
        () => undefined,
        vi.fn(),
        vi.fn(),
        store.merge,
        complete,
        vi.fn()
      );
      runtime.onSession(session());
      await runtime.start([0]);
      runtime.onFrame(frame(0, 0));
      for (let i = 0; i < visits; i++) {
        runtime.onFrame(frame(i * 50 + 10, i * 100 + 10, true));
        runtime.onFrame(frame(i * 50 + 30, i * 100 + 40, false));
      }
      runtime.finishScan();
      await runtime.flushOnShutdown();
      expect(complete).toHaveBeenCalledOnce();
      const reopened = createPitStopHistoryStore(file);
      await reopened.load();
      return reopened.get(key)?.stops;
    };
    const before = await scan(3);
    expect(before).toHaveLength(3);
    expect(await scan(1)).toEqual(before);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

function scanHarness(merge = vi.fn().mockResolvedValue(undefined)) {
  const complete = vi.fn();
  const bridge = {
    triggerReplaySessionSearch: vi.fn(),
    changeReplaySpeed: vi.fn(),
    changeReplayPosition: vi.fn(),
  };
  const bus = { publish: vi.fn(), onSubscriberCountChanged: vi.fn() };
  const refresh = vi.fn();
  const runtime = new ReplayRebuildRuntime(
    bus as unknown as ChannelBus,
    () => bridge as unknown as IrSdkSourceBridge,
    merge,
    vi.fn(),
    vi.fn(),
    complete,
    refresh
  );
  runtime.onSession(session());
  return { runtime, complete, bridge, bus, refresh };
}

it('restores absolute position and paused or slow playback on interruption and after Resume', async () => {
  const { runtime, bridge } = scanHarness();
  const paused = frame(610, 10);
  paused.ReplayPlaySpeed.value[0] = 0;
  runtime.onFrame(paused);
  await runtime.start([0]);
  runtime.onFrame(frame(0, 0));
  runtime.onFrame(frame(500, 8));
  expect(bridge.changeReplayPosition).toHaveBeenLastCalledWith(0, 610);
  expect(bridge.changeReplaySpeed).toHaveBeenLastCalledWith(0, false);
  const slow = frame(900, 15);
  runtime.onFrame({
    ...slow,
    ReplayPlaySlowMotion: { value: [true] },
  } as Telemetry);
  await runtime.resume();
  await runtime.cancel();
  expect(bridge.changeReplayPosition).toHaveBeenLastCalledWith(0, 900);
  expect(bridge.changeReplaySpeed).toHaveBeenLastCalledWith(16, true);
});

it('skips missing sessions in a race-only clip and republishes completion after archive lookup', async () => {
  const { runtime, complete, refresh, bus } = scanHarness();
  runtime.watchSubscribers();
  const listener = bus.onSubscriberCountChanged.mock.calls[0][0];
  const lookup = Promise.withResolvers<undefined>();
  refresh.mockReturnValue(lookup.promise);
  runtime.onFrame(frame(800, 20));
  await runtime.start([0, 1, 2]);
  runtime.onFrame(frame(0, 10, false, SessionState.Racing, 2));
  runtime.onFrame(frame(100, 12, false, SessionState.Racing, 2));
  runtime.onFrame(frame(199, 13, false, SessionState.Racing, 2));
  await vi.waitFor(() => expect(refresh).toHaveBeenCalledOnce());
  expect(runtime.getSnapshot().status.kind).toBe('writing');
  expect(complete.mock.calls[0][0].sessionNums).toEqual([2]);
  lookup.resolve(undefined);
  await runtime.flushOnShutdown();
  bus.publish.mockClear();
  listener('replay.rebuild', 1);
  expect(bus.publish).toHaveBeenCalledWith(
    'replay.rebuild',
    expect.objectContaining({
      status: expect.objectContaining({ kind: 'done' }),
    })
  );
});

it.each(['cancel', 'finish'])(
  'retains failed %s checkpoints and blocks a replacement scan until retry',
  async (operation) => {
    const write = Promise.withResolvers<undefined>();
    const merge = vi
      .fn()
      .mockReturnValueOnce(write.promise)
      .mockResolvedValue(undefined);
    const { runtime, complete } = scanHarness(merge);
    await runtime.start([0]);
    runtime.onFrame(frame(0, 0));
    runtime.onFrame(frame(20, 0.4, true));
    runtime.onFrame(frame(40, 0.8, true));
    runtime.onFrame(frame(60, 1.2, true));
    const saving =
      operation === 'cancel' ? runtime.cancel() : runtime.finishScan();
    runtime.onFrame(frame(199, 3));
    await vi.waitFor(() => expect(merge).toHaveBeenCalledOnce());
    write.reject(new Error('disk full'));
    await saving;
    await vi.waitFor(() =>
      expect(runtime.getSnapshot().status).toMatchObject({
        kind: 'interrupted',
        retry: operation,
      })
    );
    expect(complete).not.toHaveBeenCalled();
    await expect(runtime.start([0])).rejects.toThrow();
    await runtime.resume();
    expect(merge.mock.calls[1]).toEqual(merge.mock.calls[0]);
    expect(complete).toHaveBeenCalledTimes(operation === 'cancel' ? 0 : 1);
  }
);

it('continues past halfway and completes when the remaining-frame counter reaches zero', async () => {
  const { runtime, complete } = scanHarness();
  await runtime.start([0, 1]);
  for (let i = 0; i <= 1200; i += 100) {
    runtime.onFrame(
      frame(
        i,
        i / 60,
        false,
        SessionState.Racing,
        i < 800 ? 0 : 1,
        TrackLocation.OnTrack,
        1200 - i
      )
    );
    if (i < 1200) expect(runtime.getSnapshot().status.kind).toBe('sweeping');
  }
  await runtime.flushOnShutdown();
  expect(complete.mock.calls[0][0].sessionNums).toEqual([0, 1]);
});

it('restores the paused bookmark once on shutdown during a sweep', async () => {
  const { runtime, bridge } = scanHarness();
  const paused = frame(610, 10);
  paused.ReplayPlaySpeed.value[0] = 0;
  runtime.onFrame(paused);
  await runtime.start([0]);
  runtime.onFrame(frame(0, 0));
  await runtime.flushOnShutdown();
  await runtime.flushOnShutdown();
  expect(bridge.changeReplayPosition).toHaveBeenCalledExactlyOnceWith(0, 610);
  expect(bridge.changeReplaySpeed).toHaveBeenLastCalledWith(0, false);
});

it('interrupts a backwards session seek and preserves the bookmark on immediate resume', async () => {
  const { runtime, bridge, complete } = scanHarness();
  const paused = frame(750, 10);
  paused.ReplayPlaySpeed.value[0] = 0;
  runtime.onFrame(paused);
  await runtime.start([0, 1]);
  runtime.onFrame(frame(0, 0));
  runtime.onFrame(frame(60, 0, false, SessionState.Racing, 1));
  runtime.onFrame(frame(20, 0.3));
  expect(runtime.getSnapshot().status.kind).toBe('interrupted');
  await runtime.resume();
  await runtime.cancel();
  expect(complete).not.toHaveBeenCalled();
  expect(bridge.changeReplayPosition).toHaveBeenLastCalledWith(0, 750);
  expect(bridge.changeReplaySpeed).toHaveBeenLastCalledWith(0, false);
});

it.each(['buffered', 'writing'])(
  'does not recreate cleared incidents from a %s scan',
  async (phase) => {
    const pending = Promise.withResolvers<undefined>();
    const merge = vi.fn().mockReturnValue(pending.promise);
    const { runtime, complete } = scanHarness(merge);
    await runtime.start([0]);
    runtime.onFrame(frame(0, 0));
    runtime.onFrame(frame(20, 0.4, true));
    runtime.onFrame(frame(40, 0.8, true));
    runtime.onFrame(frame(60, 1.2, true));
    runtime.onArchiveRemoval('456');
    expect(runtime.getSnapshot().status.kind).toBe('sweeping');
    if (phase === 'writing') {
      runtime.finishScan();
      await vi.waitFor(() => expect(merge).toHaveBeenCalledOnce());
    }
    runtime.onArchiveRemoval('123');
    pending.resolve(undefined);
    await runtime.flushOnShutdown();
    await runtime.resume();
    expect(merge).toHaveBeenCalledTimes(phase === 'writing' ? 1 : 0);
    expect(complete).not.toHaveBeenCalled();
    expect(runtime.getSnapshot().status.kind).toBe('idle');
  }
);
