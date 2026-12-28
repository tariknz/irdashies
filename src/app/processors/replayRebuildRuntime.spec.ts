import * as fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createPitStopHistoryStore } from '../storage/pitStopHistory';
import { describe, expect, it, vi } from 'vitest';
import type {
  Incident,
  IrSdkSourceBridge,
  Session,
  Telemetry,
} from '@irdashies/types';
import { IncidentType, isSameIncident } from '@irdashies/types';
import { SessionState, TrackLocation } from '../../types/irSdk/enums';
import type { ChannelBus } from '../bridge/channelBus';
import { defaultIncidentThresholds } from './IncidentProcessor';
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
    const replaceIncidents = vi.fn().mockResolvedValue(undefined);
    const runtime = new ReplayRebuildRuntime(
      { publish: vi.fn() } as unknown as ChannelBus,
      () => 'iracing',
      () => undefined,
      replaceIncidents,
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
    expect(replaceIncidents).not.toHaveBeenCalled();
  });

  it('streams a detected event before saving the completed rebuild', async () => {
    const publish = vi.fn();
    const replaceIncidents = vi.fn().mockResolvedValue(undefined);
    const bridge = {
      triggerReplaySessionSearch: vi.fn(),
      changeReplaySpeed: vi.fn(),
      changeReplayPosition: vi.fn(),
    } as unknown as IrSdkSourceBridge;
    const runtime = new ReplayRebuildRuntime(
      { publish } as unknown as ChannelBus,
      () => 'iracing',
      () => bridge,
      replaceIncidents,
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
    expect(replaceIncidents).not.toHaveBeenCalled();

    runtime.onFrame(frame(199, 2, true));
    await vi.waitFor(() =>
      expect(
        publish.mock.calls.some(
          ([channel, payload]) =>
            channel === 'replay.rebuild' && payload.status.kind === 'done'
        )
      ).toBe(true)
    );
    expect(replaceIncidents).toHaveBeenCalledWith(
      '123',
      streamed,
      expect.anything()
    );
    expect(bridge.changeReplayPosition).toHaveBeenCalled();
  });

  it('discards an unfinished scan and restarts at time zero with no old incidents', async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    const { runtime, bridge } = scanHarness(save);
    await runtime.start([0]);
    runtime.onFrame(frame(0, 0));
    runtime.onFrame(frame(20, 0.4, true));
    runtime.onFrame(frame(60, 1.2, true));
    await runtime.cancel();
    expect(save).not.toHaveBeenCalled();
    await runtime.start([0]);
    expect(bridge.triggerReplaySessionSearch).toHaveBeenLastCalledWith(0, 0);
    runtime.onFrame(frame(0, 0));
    runtime.finishScan();
    await runtime.flushOnShutdown();
    expect(save).toHaveBeenCalledExactlyOnceWith('123', [], expect.anything());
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
      () => 'iracing',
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
      () => 'iracing',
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
      () => 'iracing',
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
      () => 'iracing',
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
  'discards scan progress on a %s change without writing a partial capture',
  async (change) => {
    const replace = vi.fn().mockResolvedValue(undefined);
    const complete = vi.fn();
    const runtime = new ReplayRebuildRuntime(
      { publish: vi.fn() } as unknown as ChannelBus,
      () => 'iracing',
      () => undefined,
      replace,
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
    expect(replace).not.toHaveBeenCalled();
    expect(complete).not.toHaveBeenCalled();
  }
);

it('waits for history persistence on shutdown and never reports completion after a failed write', async () => {
  const complete = vi.fn();
  const pending = Promise.withResolvers<undefined>();
  const replaceLaps = vi.fn(() => pending.promise);
  const runtime = new ReplayRebuildRuntime(
    { publish: vi.fn() } as unknown as ChannelBus,
    () => 'iracing',
    () => undefined,
    vi.fn(),
    replaceLaps,
    vi.fn(),
    complete,
    vi.fn()
  );
  runtime.onSession(session());
  await runtime.start([0]);
  runtime.onFrame(frame(0, 0));
  runtime.finishScan();
  const shutdown = runtime.flushOnShutdown();
  await vi.waitFor(() => expect(replaceLaps).toHaveBeenCalled());
  expect(complete).not.toHaveBeenCalled();
  pending.reject(new Error('write failed'));
  await expect(shutdown).rejects.toThrow('write failed');
  expect(complete).not.toHaveBeenCalled();
  expect(runtime.getSnapshot().status).toMatchObject({
    kind: 'interrupted',
    retry: 'finish',
  });
  replaceLaps.mockResolvedValue(undefined);
  await runtime.resume();
  await runtime.flushOnShutdown();
  expect(complete).toHaveBeenCalledOnce();
});

it('protects existing stops from an early finish', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'rebuild-pits-'));
  try {
    const file = path.join(dir, 'pits.json');
    const key = { subSessionId: 123, sessionNum: 0 };
    const scan = async (visits: number) => {
      const store = createPitStopHistoryStore(file);
      const complete = vi.fn();
      const runtime = new ReplayRebuildRuntime(
        { publish: vi.fn() } as unknown as ChannelBus,
        () => 'iracing',
        () => undefined,
        vi.fn(),
        vi.fn(),
        store.replaceEvent,
        complete,
        vi.fn(),
        undefined,
        () => visits === 3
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
      expect(complete).toHaveBeenCalledTimes(visits === 3 ? 1 : 0);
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

function scanHarness(
  replace = vi.fn().mockResolvedValue(undefined),
  thresholds = defaultIncidentThresholds,
  getSimulator: () => 'iracing' | 'lmu' | undefined = () => 'iracing'
) {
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
    getSimulator,
    () => bridge as unknown as IrSdkSourceBridge,
    replace,
    vi.fn(),
    vi.fn(),
    complete,
    refresh,
    () => thresholds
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
  expect(bridge.changeReplaySpeed).toHaveBeenLastCalledWith(16, false);
  expect(runtime.ownsPlayback()).toBe(true);
  runtime.onFrame(frame(0, 0));
  expect(runtime.ownsPlayback()).toBe(true);
  runtime.onFrame(paused);
  expect(bridge.changeReplaySpeed).toHaveBeenLastCalledWith(0, false);
  expect(runtime.ownsPlayback()).toBe(false);
  const slow = frame(900, 15);
  runtime.onFrame({
    ...slow,
    ReplayPlaySlowMotion: { value: [true] },
  } as Telemetry);
  await runtime.resume();
  await runtime.cancel();
  expect(bridge.changeReplayPosition).toHaveBeenLastCalledWith(0, 900);
  runtime.onFrame(slow);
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

it('resumes a paused cross-session seek at the observed start despite a stale clock', async () => {
  const { runtime, bridge } = scanHarness();
  const paused = frame(571, 128);
  paused.ReplayPlaySpeed.value[0] = 0;
  runtime.onFrame(paused);
  await runtime.start([0, 2]);
  runtime.onFrame(frame(0, 119));
  runtime.onFrame(frame(34416, 0.27, false, SessionState.Racing, 2));
  runtime.onFrame(frame(45000, 176, false, SessionState.Racing, 2));
  expect(runtime.getSnapshot().status.kind).toBe('interrupted');
  runtime.onFrame(paused);
  runtime.onFrame(paused);
  await runtime.resume();
  bridge.changeReplaySpeed.mockClear();
  const landed = frame(34410, 491, false, SessionState.Racing, 2);
  landed.ReplayPlaySpeed.value[0] = 0;
  runtime.onFrame({
    ...landed,
    ReplayFrameNum: { value: [41000] },
  } as Telemetry);
  expect(bridge.changeReplaySpeed).not.toHaveBeenCalled();
  runtime.onFrame(landed);
  expect(bridge.changeReplaySpeed).toHaveBeenCalledWith(16, false);
  runtime.onFrame(landed);
  expect(runtime.getSnapshot().status).toMatchObject({ canFinishScan: false });
  runtime.onFrame(frame(34426, 0.45, false, SessionState.Racing, 2));
  expect(runtime.getSnapshot().status).toMatchObject({ canFinishScan: true });
  await runtime.cancel();
  expect(bridge.changeReplayPosition).toHaveBeenLastCalledWith(0, 571);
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
  runtime.onFrame(paused);
  expect(bridge.changeReplaySpeed).toHaveBeenLastCalledWith(0, false);
});

it.each([123, 456])(
  'finishes the old save without selecting Rebuilt on the next replay (%i)',
  async (id) => {
    const pending = Promise.withResolvers<undefined>();
    const replace = vi.fn().mockReturnValue(pending.promise);
    const { runtime, complete, refresh, bridge } = scanHarness(replace);
    await runtime.start([0]);
    runtime.onFrame(frame(0, 0));
    runtime.finishScan();
    await vi.waitFor(() => expect(replace).toHaveBeenCalledOnce());
    if (id === 123) runtime.onSourceChanged();
    const next = session();
    next.WeekendInfo.SubSessionID = id;
    runtime.onSession(next);
    pending.resolve(undefined);
    await runtime.flushOnShutdown();
    expect(complete.mock.calls[0][0].subSessionId).toBe('123');
    expect(refresh).not.toHaveBeenCalled();
    expect(bridge.changeReplayPosition).not.toHaveBeenCalled();
    expect(runtime.getSnapshot().status.kind).toBe('idle');
  }
);

it.each(['buffered', 'writing'])(
  'does not recreate cleared incidents from a %s scan',
  async (phase) => {
    const pending = Promise.withResolvers<undefined>();
    const replace = vi.fn().mockReturnValue(pending.promise);
    const { runtime, complete } = scanHarness(replace);
    await runtime.start([0]);
    runtime.onFrame(frame(0, 0));
    runtime.onFrame(frame(20, 0.4, true));
    runtime.onFrame(frame(40, 0.8, true));
    runtime.onFrame(frame(60, 1.2, true));
    runtime.onArchiveRemoval('456');
    expect(runtime.getSnapshot().status.kind).toBe('sweeping');
    if (phase === 'writing') {
      runtime.finishScan();
      await vi.waitFor(() => expect(replace).toHaveBeenCalledOnce());
    }
    runtime.onArchiveRemoval('123');
    pending.resolve(undefined);
    await runtime.flushOnShutdown();
    await runtime.resume();
    expect(replace).toHaveBeenCalledTimes(phase === 'writing' ? 1 : 0);
    expect(complete).not.toHaveBeenCalled();
    expect(runtime.getSnapshot().status.kind).toBe('idle');
  }
);

it('uses configured pit thresholds and replaces the prior incident when thresholds change', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'rebuild-identity-'));
  const { replaceIncidents, loadIncidents } =
    await import('../storage/incidentStorage');
  try {
    for (const delay of [2, 0.6]) {
      const replace = vi.fn((id, events) => replaceIncidents(id, events, dir));
      const { runtime, bus } = scanHarness(replace, {
        ...defaultIncidentThresholds,
        pitEntryDurationSeconds: delay,
      });
      await runtime.start([0]);
      runtime.onFrame(frame(0, 0));
      runtime.onFrame(frame(10, 10, true));
      runtime.onFrame(frame(20, 10.8, true));
      if (delay === 2)
        expect(
          bus.publish.mock.calls.some(
            ([channel]) => channel === 'replay.rebuild.incident'
          )
        ).toBe(false);
      runtime.onFrame(frame(40, 12, true));
      runtime.finishScan();
      await runtime.flushOnShutdown();
      expect(replace.mock.calls[0][1][0]).toMatchObject({
        startedAt: 10,
        sessionTime: delay === 2 ? 12 : 10.8,
      });
    }
    const archived = await loadIncidents('123', dir);
    expect(archived).toHaveLength(1);
    expect(archived[0].sessionTime).toBe(10.8);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

it.each([
  [0, 3],
  [1, 3],
  [0, 30],
  [1, 30],
])(
  'ignores the paused last frame of session %i at %i seconds until the seek lands',
  async (num, time) => {
    const { runtime, complete } = scanHarness();
    const last = frame(200, time, false, SessionState.Racing, num);
    last.ReplayPlaySpeed.value[0] = 0;
    runtime.onFrame(last);
    await runtime.start([0, 1]);
    runtime.onFrame(last);
    expect(runtime.getSnapshot().status).toMatchObject({
      kind: 'sweeping',
      sessionNum: 0,
      canFinishScan: false,
    });
    expect(complete).not.toHaveBeenCalled();
    runtime.onFrame(frame(0, 0));
    expect(runtime.getSnapshot().status).toMatchObject({ canFinishScan: true });
    await runtime.cancel();
  }
);

it.each([0, 1, 2])(
  'waits through a short jump to the end in session %i',
  async (num) => {
    const { runtime, complete } = scanHarness();
    runtime.onFrame(frame(190, 29));
    await runtime.start([0, 1]);
    runtime.onFrame(frame(200, 30, false, SessionState.Racing, num));
    expect(runtime.getSnapshot().status).toMatchObject({
      kind: 'sweeping',
      canFinishScan: false,
    });
    runtime.onFrame(frame(0, 0));
    expect(runtime.getSnapshot().status).toMatchObject({ canFinishScan: true });
    await runtime.cancel();
    expect(complete).not.toHaveBeenCalled();
  }
);

it.each([
  { parked: frame(200, 30, false, SessionState.Racing, 1), sessions: [0, 1] },
  { parked: frame(10, 1), sessions: [1] },
])(
  'interrupts a stalled seek for $sessions without another SDK frame',
  async ({ parked, sessions }) => {
    vi.useFakeTimers();
    try {
      const { runtime, complete } = scanHarness();
      runtime.onFrame(parked);
      await runtime.start(sessions);
      runtime.onFrame(parked);
      expect(runtime.getSnapshot().status.kind).toBe('sweeping');
      vi.advanceTimersByTime(5000);
      expect(runtime.getSnapshot().status.kind).toBe('interrupted');
      expect(complete).not.toHaveBeenCalled();
      await runtime.resume();
      runtime.onFrame(frame(0, 0, false, SessionState.Racing, sessions[0]));
      vi.advanceTimersByTime(6000);
      expect(runtime.getSnapshot().status).toMatchObject({
        canFinishScan: true,
      });
      await runtime.cancel();
    } finally {
      vi.useRealTimers();
    }
  }
);

it.each([
  [0, 0],
  [0, 1],
  [90, 1],
])(
  'accepts a clipped start from frame %i in session %i',
  async (fromFrame, num) => {
    const { runtime, complete } = scanHarness();
    const clip = (position: number) =>
      frame(
        position,
        30 + position / 60,
        false,
        SessionState.Racing,
        num,
        TrackLocation.OnTrack,
        100 - position
      );
    runtime.onFrame(clip(fromFrame));
    await runtime.start([0, 1]);
    runtime.onFrame(clip(0));
    expect(runtime.getSnapshot().status).toMatchObject({
      sessionNum: num,
      canFinishScan: true,
    });
    runtime.onFrame(clip(100));
    await runtime.flushOnShutdown();
    expect(complete).toHaveBeenCalledOnce();
    expect(complete.mock.calls[0][0].sessionNums).toEqual([num]);
  }
);

it.each(['lmu', undefined] as const)(
  'rejects replay rebuilds on %s even with a session and replay methods',
  async (simulator) => {
    const { runtime, bridge, complete } = scanHarness(
      undefined,
      undefined,
      () => simulator
    );
    await expect(runtime.start([0])).rejects.toThrow('requires iRacing');
    await expect(runtime.resume()).rejects.toThrow('requires iRacing');
    expect(runtime.getSnapshot().status.kind).toBe('idle');
    expect(bridge.triggerReplaySessionSearch).not.toHaveBeenCalled();
    expect(bridge.changeReplaySpeed).not.toHaveBeenCalled();
    expect(complete).not.toHaveBeenCalled();
  }
);

it('waits for the seek when an early frame repeats before frame zero', async (): Promise<void> => {
  const { runtime, bridge } = scanHarness();
  const early = frame(60, 1);
  runtime.onFrame(early);
  await runtime.start([0]);
  runtime.onFrame(early);
  expect(bridge.changeReplaySpeed).not.toHaveBeenCalled();
  expect(runtime.getSnapshot().status).toMatchObject({ canFinishScan: false });
  runtime.onFrame(frame(0, 0));
  expect(runtime.getSnapshot().status).toMatchObject({
    kind: 'sweeping',
    canFinishScan: true,
  });
  await runtime.cancel();
});

it.each(['start', 'resume'] as const)(
  'prevents a pending %s from taking over playback during shutdown',
  async (command): Promise<void> => {
    const { runtime, bridge } = scanHarness();
    runtime.onFrame(frame(600, 10));
    if (command === 'resume') {
      await runtime.start([0]);
      runtime.onFrame(frame(0, 0));
      runtime.onFrame(frame(600, 10));
      expect(runtime.getSnapshot().status.kind).toBe('interrupted');
      runtime.onFrame(frame(600, 10)); // Finish the prior bookmark restoration.
      bridge.triggerReplaySessionSearch.mockClear();
      bridge.changeReplaySpeed.mockClear();
    }
    // Both commands yield to the shutdown guard.
    const pending = command === 'start' ? runtime.start([0]) : runtime.resume();
    const shutdown = runtime.flushOnShutdown();
    await Promise.all([pending, shutdown]);
    expect(bridge.triggerReplaySessionSearch).not.toHaveBeenCalled();
    expect(bridge.changeReplaySpeed).not.toHaveBeenCalled();
    expect(runtime.getSnapshot().status.kind).toBe('idle');
  }
);

it('keeps each pit session and its stops stable while the event write waits', async (): Promise<void> => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'rebuild-queued-pits-'));
  const release = Promise.withResolvers<undefined>();
  try {
    const file = path.join(dir, 'pits.json');
    const store = createPitStopHistoryStore(file);
    const replace = vi.fn<typeof store.replaceEvent>(
      async (key, stops): Promise<void> => {
        await release.promise;
        await store.replaceEvent(key, stops);
      }
    );
    const runtime = new ReplayRebuildRuntime(
      { publish: vi.fn() } as unknown as ChannelBus,
      () => 'iracing',
      () => undefined,
      vi.fn(),
      vi.fn(),
      replace,
      vi.fn(),
      vi.fn()
    );
    runtime.onSession(session());
    await runtime.start([0, 1]);
    runtime.onFrame(frame(0, 0));
    runtime.onFrame(frame(10, 10, true));
    runtime.onFrame(frame(30, 40));
    runtime.onFrame(frame(50, 0, false, SessionState.Racing, 1));
    runtime.onFrame(frame(60, 15, true, SessionState.Racing, 1));
    runtime.onFrame(frame(80, 55, false, SessionState.Racing, 1));
    runtime.finishScan();
    await vi.waitFor((): void => {
      expect(replace).toHaveBeenCalledOnce();
    });
    const original = structuredClone(replace.mock.calls[0].slice(0, 2));
    runtime.onFrame(frame(90, 60, true, SessionState.Racing, 1));
    await expect(runtime.start([1])).rejects.toThrow('already in progress');
    release.resolve(undefined);
    await runtime.flushOnShutdown();
    expect(replace.mock.calls[0].slice(0, 2)).toEqual(original);
    expect(replace).toHaveBeenCalledOnce();
    const reopened = createPitStopHistoryStore(file);
    await reopened.load();
    for (const [sessionNum, entryTime, exitTime] of [
      [0, 10, 40],
      [1, 15, 55],
    ]) {
      expect(
        reopened.get({ subSessionId: 123, sessionNum })?.stops
      ).toMatchObject([{ entryTime, exitTime }]);
    }
  } finally {
    release.resolve(undefined);
    await fs.rm(dir, { recursive: true, force: true });
  }
});
it('does not accept forward playback reaching the tape end as a rewind', async () => {
  const { runtime, complete, bridge } = scanHarness();
  runtime.onFrame(frame(1000, 100));
  await runtime.start([0]);
  runtime.onFrame(
    frame(1160, 103, false, SessionState.Racing, 0, TrackLocation.OnTrack, 1)
  );
  expect(runtime.getSnapshot().status).toMatchObject({
    kind: 'sweeping',
    canFinishScan: false,
  });
  expect(bridge.changeReplaySpeed).not.toHaveBeenCalled();
  await runtime.cancel();
  expect(complete).not.toHaveBeenCalled();
});
it('matches the same sustained stop across passes with different detection delays', () => {
  const slow = (sessionTime: number, slowForSeconds: number) =>
    ({
      sessionNum: 2,
      carIdx: 25,
      type: IncidentType.Crash,
      sessionTime,
      debug: {
        trigger: 'sustained-slow',
        carStateAtDetection: { slowForSeconds },
      },
    }) as Incident;
  const first = slow(325.87666, 2.4);
  expect(isSameIncident(first, slow(325.25, 1.87))).toBe(true);
  expect(isSameIncident(first, slow(327, 1))).toBe(false);
  expect(isSameIncident(slow(1, 0.1), slow(1.4, 0.3))).toBe(false);
});

it('deduplicates pit entry samples shifted on resume', async () => {
  const { runtime, bus } = scanHarness();
  const pass = (offset: number) => {
    runtime.onFrame(frame(0, 0));
    runtime.onFrame(frame(60, 1 + offset, true));
    runtime.onFrame(frame(110, 1.9 + offset, true));
  };
  await runtime.start([0]);
  pass(0);
  runtime.onFrame(frame(600, 10));
  await runtime.resume();
  pass(0.05);
  expect(
    bus.publish.mock.calls.filter(
      ([channel]) => channel === 'replay.rebuild.incident'
    )
  ).toHaveLength(1);
  await runtime.cancel();
});

it.each([
  { source: 0, target: 0, position: 16, time: 30 },
  { source: 0, target: 1, position: 1000, time: 0 },
])(
  'accepts a seek from session $source to $target at frame $position',
  async ({ source, target, position, time }) => {
    const { runtime, bridge } = scanHarness();
    runtime.onFrame(frame(600, 100, false, SessionState.Racing, source));
    await runtime.start([target]);
    runtime.onFrame(frame(position, time, false, SessionState.Racing, target));
    expect(runtime.getSnapshot().status).toMatchObject({
      kind: 'sweeping',
      sessionNum: target,
      canFinishScan: true,
    });
    expect(bridge.changeReplaySpeed).toHaveBeenCalledWith(16, false);
    await runtime.cancel();
  }
);

it('restores paused playback when shutdown immediately follows cancellation', async () => {
  const { runtime, bridge } = scanHarness();
  const paused = frame(600, 10);
  paused.ReplayPlaySpeed.value[0] = 0;
  runtime.onFrame(paused);
  await runtime.start([0]);
  runtime.onFrame(frame(0, 0));
  await runtime.cancel();
  await runtime.flushOnShutdown();
  expect(bridge.changeReplayPosition).toHaveBeenCalledExactlyOnceWith(0, 600);
  expect(bridge.changeReplaySpeed.mock.calls).toEqual([
    [16, false],
    [0, false],
  ]);
});
