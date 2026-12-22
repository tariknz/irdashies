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
  replayFrameEnd = 200
): Telemetry =>
  ({
    ReplayFrameNum: { value: [replayFrame] },
    ReplayFrameNumEnd: { value: [replayFrameEnd] },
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
      { save: vi.fn(), seal: vi.fn(), load: vi.fn() },
      { save: vi.fn(), load: vi.fn() },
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
      { save: vi.fn(), seal: vi.fn(), load: vi.fn() },
      { save: vi.fn(), load: vi.fn() },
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

    runtime.onFrame(frame(195, 2, true));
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
        { save: vi.fn(), seal: vi.fn(), load: vi.fn() },
        { save: vi.fn(), load: vi.fn() },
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
        { save: vi.fn(), seal: vi.fn(), load: vi.fn() },
        { save: vi.fn(), load: vi.fn() },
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
      { save: vi.fn(), seal: vi.fn(), load: vi.fn() },
      { save: vi.fn(), load: vi.fn() },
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
      { save: vi.fn(), seal: vi.fn(), load: vi.fn() },
      { save: vi.fn(), load: vi.fn() },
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
    runtime.onFrame(frame(195, 0.8, false, SessionState.CoolDown, 3));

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
      { save: vi.fn(), seal: vi.fn(), load: vi.fn() },
      { save: vi.fn(), load: vi.fn() },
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
      { save: vi.fn(), seal: vi.fn(), load: vi.fn() },
      { save: vi.fn(), load: vi.fn() },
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
