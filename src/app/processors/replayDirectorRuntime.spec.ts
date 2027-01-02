import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { IrSdkSourceBridge, Session, Telemetry } from '@irdashies/types';
import { getCurrentBridge, onBridgeChanged } from '../bridge/iracingSdk/setup';

vi.mock('../bridge/iracingSdk/setup', () => ({
  getCurrentBridge: vi.fn(() => undefined),
  onBridgeChanged: vi.fn(() => () => undefined),
}));

vi.mock('../logger', () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { ChannelBus } from '../bridge/channelBridge';
import { createSessionLifecycle } from '../sessionLifecycle';
import { ReplayDirectorRuntime } from './replayDirectorRuntime';

function subscribe(bus: ChannelBus) {
  bus.subscribe(
    { id: 1, isDestroyed: () => false, isVisible: () => true, send: vi.fn() },
    'replay.timecode'
  );
}

describe('ReplayDirectorRuntime', () => {
  beforeEach(() => vi.mocked(getCurrentBridge).mockReturnValue(undefined));
  afterEach(() => vi.useRealTimers());

  it.each([
    { playSpeed: 0, slowMotion: false },
    { playSpeed: 4, slowMotion: true },
    { playSpeed: 2, slowMotion: false },
  ])(
    'restores the cue position, camera and playback state: %j',
    async ({ playSpeed, slowMotion }) => {
      vi.useFakeTimers();
      vi.setSystemTime(0);
      const bridge = {
        onSessionData: vi.fn<NonNullable<IrSdkSourceBridge['onSessionData']>>(),
        onTelemetry: vi.fn<IrSdkSourceBridge['onTelemetry']>(),
        changeReplaySpeed: vi.fn(),
        triggerReplaySessionSearch: vi.fn(),
        changeCameraNumber: vi.fn(),
        changeReplayPosition: vi.fn(),
      };
      vi.mocked(getCurrentBridge).mockReturnValue(
        bridge as unknown as IrSdkSourceBridge
      );
      const bus = new ChannelBus();
      const runtime = new ReplayDirectorRuntime(
        bus,
        createSessionLifecycle(),
        () => null
      );
      subscribe(bus);
      const publish = vi.spyOn(bus, 'publish');
      const sessionCallback = bridge.onSessionData.mock.calls[0][0] as (
        session: Session
      ) => void;
      const telemetryCallback = bridge.onTelemetry.mock.calls[0][0] as (
        telemetry: Telemetry
      ) => void;
      const departure = {
        IsReplayPlaying: { value: [true] },
        ReplayFrameNum: { value: [6000] },
        ReplayFrameNumEnd: { value: [10000] },
        ReplaySessionTime: { value: [120.95] },
        ReplaySessionNum: { value: [2] },
        ReplayPlaySpeed: { value: [playSpeed] },
        ReplayPlaySlowMotion: { value: [slowMotion] },
        CamCarIdx: { value: [7] },
        CamGroupNumber: { value: [3] },
        CamCameraNumber: { value: [5] },
      } as unknown as Telemetry;
      telemetryCallback(departure);
      runtime.cut();
      await runtime.resumeAtCut(1);
      expect(bridge.changeReplaySpeed).not.toHaveBeenCalled();
      expect(bridge.triggerReplaySessionSearch).not.toHaveBeenCalled();
      sessionCallback({
        DriverInfo: { Drivers: [{ CarIdx: 7, CarNumber: '042' }] },
      } as unknown as Session);
      await runtime.resumeAtCut(1);

      expect(bridge.changeReplaySpeed).toHaveBeenCalledExactlyOnceWith(
        playSpeed,
        slowMotion
      );
      if (playSpeed === 0) {
        expect(bridge.changeReplayPosition).toHaveBeenCalledExactlyOnceWith(
          0,
          6000
        );
      } else
        expect(
          bridge.triggerReplaySessionSearch
        ).toHaveBeenCalledExactlyOnceWith(2, 120950);
      expect(bridge.changeCameraNumber).not.toHaveBeenCalled();
      telemetryCallback({
        IsReplayPlaying: { value: [false] },
        ReplayFrameNumEnd: { value: [96964] },
        ReplaySessionNum: { value: [-1] },
        SessionNum: { value: [-1] },
      } as unknown as Telemetry);
      const elapsed = playSpeed === 2 ? 1 : 4;
      vi.setSystemTime(elapsed * 1000);
      telemetryCallback({
        IsReplayPlaying: { value: [true] },
        ReplayFrameNum: { value: [6000] },
        ReplayFrameNumEnd: { value: [10000] },
        ReplaySessionTime: { value: [50] },
        ReplaySessionNum: { value: [2] },
      } as unknown as Telemetry);
      expect(publish).toHaveBeenLastCalledWith(
        'replay.timecode',
        expect.objectContaining({
          program: expect.objectContaining({ state: 'cutAway', cutId: 1 }),
        })
      );
      const speed = slowMotion ? 1 / playSpeed : playSpeed;
      telemetryCallback({
        ...departure,
        ReplaySessionTime: { value: [120.95 + elapsed * speed] },
        CamCarIdx: { value: [1] },
      } as unknown as Telemetry);
      expect(bridge.changeCameraNumber).toHaveBeenCalledExactlyOnceWith(
        '042',
        3,
        5
      );
      telemetryCallback({
        ...departure,
        ReplaySessionTime: { value: [120.95 + elapsed * speed] },
      } as unknown as Telemetry);
      expect(publish).toHaveBeenLastCalledWith(
        'replay.timecode',
        expect.objectContaining({
          program: expect.objectContaining({
            state: 'onProgram',
            sessionTime: 120 + elapsed * speed,
          }),
        })
      );
      runtime.dispose();
    }
  );

  it.each([0, 1])(
    'seeks the advancing program after leaving session %i',
    async (sessionNum): Promise<void> => {
      vi.useFakeTimers();
      vi.setSystemTime(0);
      const bridge = {
        onSessionData: vi.fn(),
        onTelemetry: vi.fn<IrSdkSourceBridge['onTelemetry']>(),
        changeReplaySpeed: vi.fn(),
        triggerReplaySessionSearch: vi.fn(),
      };
      vi.mocked(getCurrentBridge).mockReturnValue(
        bridge as unknown as IrSdkSourceBridge
      );
      const bus = new ChannelBus();
      const runtime = new ReplayDirectorRuntime(
        bus,
        createSessionLifecycle(),
        () => null
      );
      subscribe(bus);
      const emit = bridge.onTelemetry.mock.calls[0][0];
      const observe = (session: number, time: number, frame: number): void => {
        emit({
          IsReplayPlaying: { value: [true] },
          ReplaySessionNum: { value: [session] },
          ReplaySessionTime: { value: [time] },
          ReplayFrameNum: { value: [frame] },
        } as unknown as Telemetry);
      };
      observe(sessionNum, 120.95, 7257);
      runtime.cut();
      vi.setSystemTime(17);
      observe(sessionNum + 1, 0.125, 7258);
      vi.setSystemTime(2017);
      await runtime.backToProgram();
      expect(bridge.triggerReplaySessionSearch).toHaveBeenCalledExactlyOnceWith(
        sessionNum + 1,
        2125
      );
      runtime.dispose();
    }
  );

  it('clears the cut and publishes inactive on an event change or disconnect', async () => {
    const bridge = {
      onSessionData: vi.fn<IrSdkSourceBridge['onSessionData']>(),
      onTelemetry: vi.fn<IrSdkSourceBridge['onTelemetry']>(),
      triggerReplaySessionSearch: vi.fn(),
      changeReplaySpeed: vi.fn(),
    };
    vi.mocked(getCurrentBridge).mockReturnValue(
      bridge as unknown as IrSdkSourceBridge
    );
    const bus = new ChannelBus();
    const lifecycle = createSessionLifecycle();
    const runtime = new ReplayDirectorRuntime(bus, lifecycle, () => null);
    subscribe(bus);
    const publish = vi.spyOn(bus, 'publish');
    const session = (id: number) =>
      bridge.onSessionData.mock.calls[0][0]({
        WeekendInfo: { SubSessionID: id },
      } as Session);
    session(10);
    for (const reset of [() => session(11), () => lifecycle._onDisconnect()]) {
      bridge.onTelemetry.mock.calls[0][0]({
        IsReplayPlaying: { value: [true] },
      } as unknown as Telemetry);
      runtime.cut();
      reset();
      expect(publish).toHaveBeenLastCalledWith(
        'replay.timecode',
        expect.objectContaining({ active: false })
      );
      await runtime.backToProgram();
      expect(bridge.triggerReplaySessionSearch).not.toHaveBeenCalled();
    }
    runtime.dispose();
    bus.dispose();
  });

  it('detaches both listeners on every swap and skips idle frames', () => {
    const off = vi.fn();
    const bridge = {
      onSessionData: vi.fn(() => off),
      onTelemetry: vi.fn<IrSdkSourceBridge['onTelemetry']>(() => off),
    };
    vi.mocked(getCurrentBridge).mockReturnValue(
      bridge as unknown as IrSdkSourceBridge
    );
    const status = vi.fn(() => null);
    const bus = new ChannelBus();
    const runtime = new ReplayDirectorRuntime(
      bus,
      createSessionLifecycle(),
      status
    );
    const rewire = vi.mocked(onBridgeChanged).mock.lastCall?.[0];
    rewire?.(bridge as unknown as IrSdkSourceBridge);
    rewire?.(bridge as unknown as IrSdkSourceBridge);
    expect(off).toHaveBeenCalledTimes(4);
    const emit = bridge.onTelemetry.mock.calls[2][0];
    emit({} as Telemetry);
    expect(status).not.toHaveBeenCalled();
    subscribe(bus);
    emit({} as Telemetry);
    expect(status).toHaveBeenCalledOnce();
    runtime.dispose();
    expect(off).toHaveBeenCalledTimes(6);
  });

  it('inactive on tape — does not publish when tape replay is active', () => {
    const bus = new ChannelBus();
    const lifecycle = createSessionLifecycle();
    const getTapeReplayStatus = vi.fn(() => ({ paused: true }));

    const runtime = new ReplayDirectorRuntime(
      bus,
      lifecycle,
      getTapeReplayStatus
    );
    const publishSpy = vi.spyOn(bus, 'publish');

    runtime.cut();
    expect(publishSpy).not.toHaveBeenCalled();

    runtime.dispose();
  });

  it('publishes snapshot when cut is called without tape active', () => {
    const bus = new ChannelBus();
    const lifecycle = createSessionLifecycle();
    const getTapeReplayStatus = vi.fn(() => null);

    const runtime = new ReplayDirectorRuntime(
      bus,
      lifecycle,
      getTapeReplayStatus
    );
    const publishSpy = vi.spyOn(bus, 'publish');

    runtime.cut();
    expect(publishSpy).toHaveBeenCalledWith(
      'replay.timecode',
      expect.any(Object)
    );

    runtime.dispose();
  });

  it('rejects stale actions during a hotkey return and after another cut', async () => {
    const bridge = {
      onSessionData: vi.fn<IrSdkSourceBridge['onSessionData']>(),
      onTelemetry: vi.fn<IrSdkSourceBridge['onTelemetry']>(),
      changeReplaySpeed: vi.fn(),
      triggerReplaySessionSearch: vi.fn(),
      changeCameraNumber: vi.fn(),
    };
    vi.mocked(getCurrentBridge).mockReturnValue(
      bridge as unknown as IrSdkSourceBridge
    );
    const bus = new ChannelBus();
    const runtime = new ReplayDirectorRuntime(
      bus,
      createSessionLifecycle(),
      () => null
    );
    subscribe(bus);
    const publish = vi.spyOn(bus, 'publish');
    const telemetry = bridge.onTelemetry.mock.calls[0][0];
    bridge.onSessionData.mock.calls[0][0]({
      DriverInfo: { Drivers: [{ CarIdx: 0, CarNumber: '42' }] },
    } as unknown as Session);
    const observe = (time: number) =>
      telemetry({
        IsReplayPlaying: { value: [true] },
        ReplaySessionTime: { value: [time] },
        ReplaySessionNum: { value: [0] },
        ReplayPlaySpeed: { value: [1] },
        ReplayPlaySlowMotion: { value: [false] },
      } as unknown as Telemetry);
    observe(100);
    runtime.cut();
    observe(50);
    await runtime.backToProgram();
    await runtime.stayHere(1);
    observe(50);
    expect(publish).toHaveBeenLastCalledWith(
      'replay.timecode',
      expect.objectContaining({
        program: expect.objectContaining({ cutId: 1, state: 'cutAway' }),
      })
    );
    await runtime.backToProgram(1);
    observe(100);
    expect(publish).toHaveBeenLastCalledWith(
      'replay.timecode',
      expect.objectContaining({
        program: expect.objectContaining({ cutId: null, state: 'onProgram' }),
      })
    );
    publish.mockClear();
    await runtime.stayHere(1);
    expect(publish).not.toHaveBeenCalled();
    runtime.cut();
    await runtime.backToProgram(1);
    await runtime.resumeAtCut(1);
    await runtime.stayHere(1);
    expect(bridge.triggerReplaySessionSearch).toHaveBeenCalledTimes(2);
    expect(bridge.changeCameraNumber).not.toHaveBeenCalled();
    expect(publish).toHaveBeenLastCalledWith(
      'replay.timecode',
      expect.objectContaining({
        program: expect.objectContaining({ cutId: 2, state: 'cutAway' }),
      })
    );
    await runtime.stayHere(2);
    expect(publish).toHaveBeenLastCalledWith(
      'replay.timecode',
      expect.objectContaining({
        program: expect.objectContaining({ cutId: null, state: 'onProgram' }),
      })
    );
    runtime.dispose();
  });
});
