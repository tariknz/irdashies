import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChannelBus } from '../channelBus';
import { EMPTY_LEAGUE_SETTINGS, type Session } from '@irdashies/types';

const mocks = vi.hoisted(() => ({
  connected: true,
  waitForData: vi.fn(() => true),
  ready: vi.fn(async () => true),
  stopSDK: vi.fn(),
  stopReporting: vi.fn(),
  sdkWaitEnabled: false,
  recordSdkWait: vi.fn(),
  offOverlayReady: vi.fn(),
  loadRadarPoleSideOverrides: vi.fn(async () => undefined),
  onFrame: vi.fn(),
  onSession: vi.fn(),
  dispose: vi.fn(),
  getTapeReplayStatus: vi.fn(() => ({ paused: true })),
  getSessionData: vi.fn((): Session | null => null),
}));
const session = { WeekendInfo: {} } as Session;
const telemetry = {
  SessionTime: { value: [42] },
  SessionNum: { value: [2] },
};

vi.mock('../../irsdk', () => ({
  IRacingSDK: class {
    get sessionStatusOK() {
      return mocks.connected;
    }
    currDataVersion = 1;
    ready = mocks.ready;
    waitForData = mocks.waitForData;
    getTelemetry = () => telemetry;
    getSessionData = mocks.getSessionData;
    getTapeReplayStatus = mocks.getTapeReplayStatus;
    stopSDK = mocks.stopSDK;
  },
}));
vi.mock('../../processors/processorRegistry', () => ({
  createDefaultProcessorHost: () => ({
    onFrame: mocks.onFrame,
    onSession: mocks.onSession,
    dispose: mocks.dispose,
  }),
}));
vi.mock('../../storage/referenceLaps', () => ({
  getReferenceLap: vi.fn(),
  saveReferenceLap: vi.fn(),
}));
vi.mock('../../storage/radarTuning', () => ({ getRadarTuning: vi.fn() }));
vi.mock('../../storage/radarPoleSideOverrides', () => ({
  radarPoleSideOverrides: {},
  loadRadarPoleSideOverrides: mocks.loadRadarPoleSideOverrides,
}));
vi.mock('../../storage/racePlanHistory', () => ({
  getRacePlanHistoryStore: () => ({
    load: vi.fn(async () => undefined),
    get: vi.fn(() => null),
    save: vi.fn(),
    flush: vi.fn(async () => undefined),
  }),
}));
vi.mock('../../perfMetrics', () => ({
  TelemetryPerfMetrics: class {
    startReporting = vi.fn();
    stopReporting = mocks.stopReporting;
    markStart = vi.fn();
    markEnd = vi.fn();
    tick = vi.fn();
    get sdkWaitEnabled() {
      return mocks.sdkWaitEnabled;
    }
    recordSdkWait = mocks.recordSdkWait;
  },
}));
vi.mock('../../perfRunConfig', () => ({
  getPerfRunConfig: () => ({ enabled: false }),
}));
vi.mock('../../logger', () => ({
  default: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { publishIRacingSDKEvents } from './iracingSdkBridge';
import { setLeagueSettings } from '../../league/leagueRuntime';

async function startBridge(bus = new ChannelBus()) {
  const bridge = await publishIRacingSDKEvents(
    {
      onOverlayReady: () => mocks.offOverlayReady,
      publishMessage: vi.fn(),
      publishMessageToOverlay: vi.fn(),
      hasTelemetryInspectorSubscribers: () => false,
    } as never,
    undefined,
    bus
  );
  return { bus, bridge };
}

function subscribe(bus: ChannelBus) {
  bus.subscribe(
    {
      id: 1,
      isDestroyed: () => false,
      isVisible: () => true,
      send: vi.fn(),
    },
    'session-bar.snapshot'
  );
}

describe('iRacing polling and paused tape demand', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubEnv('IRDASHIES_TELEMETRY_REPLAY', '/fixture.irdt');
    vi.clearAllMocks();
    mocks.connected = true;
    mocks.sdkWaitEnabled = false;
    mocks.waitForData.mockReturnValue(true);
    mocks.ready.mockReset().mockResolvedValue(true);
    mocks.loadRadarPoleSideOverrides.mockReset().mockResolvedValue(undefined);
    mocks.stopSDK.mockReset();
    mocks.getTapeReplayStatus.mockReturnValue({ paused: true });
    mocks.getSessionData.mockReset().mockReturnValue(session);
  });
  afterEach(() => {
    setLeagueSettings(EMPTY_LEAGUE_SETTINGS);
    vi.restoreAllMocks();
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  describe('live 60 Hz polling', () => {
    beforeEach(() => {
      vi.stubEnv('IRDASHIES_TELEMETRY_REPLAY', '');
      mocks.sdkWaitEnabled = true;
    });

    async function startFastBridge() {
      const bus = new ChannelBus();
      const demand = vi.spyOn(bus, 'maxActiveRateHz').mockReturnValue(60);
      const { bridge } = await startBridge(bus);
      return { bridge, demand };
    }

    it('compensates for a late timer but discards a backlog after a stall', async () => {
      let now = 0;
      vi.spyOn(performance, 'now').mockImplementation(() => now);
      const timer = vi.spyOn(globalThis, 'setTimeout');
      const { bridge } = await startFastBridge();
      try {
        now = 31;
        await vi.advanceTimersToNextTimerAsync();
        expect(timer.mock.lastCall?.[1]).toBeCloseTo(2000 / 60 - 31);
        now = 150;
        await vi.advanceTimersToNextTimerAsync();
        expect(timer.mock.lastCall?.[1]).toBeCloseTo(1000 / 60);
        expect(mocks.onFrame).toHaveBeenCalledTimes(3);
      } finally {
        bridge.stop();
      }
    });

    it('retries one early miss, backs off while paused and resumes on data', async () => {
      const { bridge } = await startFastBridge();
      mocks.waitForData.mockReturnValue(false);
      await vi.advanceTimersByTimeAsync(20);
      expect(mocks.recordSdkWait).toHaveBeenLastCalledWith(0, false, 16, 60);
      await vi.advanceTimersByTimeAsync(15);
      expect(mocks.recordSdkWait).toHaveBeenLastCalledWith(0, false, 16, 25);
      await vi.advanceTimersByTimeAsync(35);
      expect(mocks.waitForData).toHaveBeenCalledTimes(3);
      expect(mocks.onFrame).toHaveBeenCalledOnce();

      mocks.waitForData.mockReturnValue(true);
      await vi.advanceTimersByTimeAsync(5);
      expect(mocks.recordSdkWait).toHaveBeenLastCalledWith(0, true, 16, 60);
      expect(mocks.onFrame).toHaveBeenCalledTimes(2);
      bridge.stop();
      await vi.advanceTimersByTimeAsync(100);
      expect(mocks.waitForData).toHaveBeenCalledTimes(4);
      expect(vi.getTimerCount()).toBe(0);
    });

    it('drops the fast retry when demand disappears', async () => {
      const { bridge, demand } = await startFastBridge();
      demand.mockReturnValue(undefined);
      mocks.waitForData.mockReturnValue(false);
      await vi.advanceTimersByTimeAsync(50);
      expect(mocks.waitForData).toHaveBeenCalledTimes(2);
      expect(mocks.recordSdkWait).toHaveBeenLastCalledWith(0, false, 16, 25);
      bridge.stop();
    });

    it('waits for reconnect and only retries quickly after a new frame', async () => {
      const { bridge } = await startFastBridge();
      mocks.connected = false;
      mocks.waitForData.mockReturnValue(false);
      await vi.advanceTimersByTimeAsync(20);
      expect(mocks.recordSdkWait).toHaveBeenLastCalledWith(0, false, 16, 0);
      mocks.connected = true;
      await vi.advanceTimersByTimeAsync(990);
      expect(mocks.waitForData).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(10);
      expect(mocks.recordSdkWait).toHaveBeenLastCalledWith(0, false, 16, 25);
      mocks.waitForData.mockReturnValue(true);
      await vi.advanceTimersByTimeAsync(40);
      expect(mocks.recordSdkWait).toHaveBeenLastCalledWith(0, true, 16, 60);
      bridge.stop();
    });

    it('backs off immediately when the native wait used a full frame', async () => {
      let now = 0;
      vi.spyOn(performance, 'now').mockImplementation(() => now);
      const { bridge } = await startFastBridge();
      mocks.waitForData.mockImplementationOnce(() => {
        now += 31;
        return false;
      });
      await vi.advanceTimersToNextTimerAsync();
      expect(mocks.recordSdkWait).toHaveBeenLastCalledWith(31, false, 16, 25);
      bridge.stop();
    });
  });

  it('records only native wait time and uses the scheduled poll rate', async () => {
    mocks.sdkWaitEnabled = true;
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    mocks.waitForData.mockImplementation(() => {
      now += 3;
      return true;
    });
    const bus = new ChannelBus();
    const maxActiveRateHz = vi
      .spyOn(bus, 'maxActiveRateHz')
      .mockImplementation(() => {
        now += 5;
        return 60;
      });
    const { bridge } = await startBridge(bus);

    try {
      expect(mocks.recordSdkWait).toHaveBeenLastCalledWith(3, true, 16, 60);
      mocks.waitForData.mockImplementation(() => {
        now += 4;
        return false;
      });
      await vi.advanceTimersByTimeAsync(10);

      expect(mocks.recordSdkWait).toHaveBeenLastCalledWith(4, false, 16, 25);
      expect(maxActiveRateHz).toHaveBeenCalledOnce();
    } finally {
      bridge.stop();
    }
  });

  it('initializes session data before the destination frame and refreshes new demand once while paused', async () => {
    const { bus, bridge } = await startBridge();
    expect(mocks.onSession).toHaveBeenCalledWith(session, 2);
    expect(mocks.onFrame).toHaveBeenCalledWith(telemetry);
    expect(mocks.onSession.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.onFrame.mock.invocationCallOrder[0]
    );

    mocks.waitForData.mockReturnValue(false);
    const calls = mocks.onFrame.mock.calls.length;
    subscribe(bus);
    await vi.advanceTimersByTimeAsync(80);
    expect(mocks.onFrame).toHaveBeenCalledTimes(calls + 1);
    await vi.advanceTimersByTimeAsync(400);
    expect(mocks.onFrame).toHaveBeenCalledTimes(calls + 1);
    bridge.stop();
    expect(mocks.dispose).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
    const framesAtStop = mocks.onFrame.mock.calls.length;
    await vi.advanceTimersByTimeAsync(100);
    expect(mocks.onFrame).toHaveBeenCalledTimes(framesAtStop);
  });

  it('applies a league change while the tape is paused', async () => {
    const { bridge } = await startBridge();
    mocks.waitForData.mockReturnValue(false);
    const sessions = mocks.onSession.mock.calls.length;
    const frames = mocks.onFrame.mock.calls.length;
    setLeagueSettings({
      enabled: true,
      activeLeagueId: 'l',
      leagues: [
        {
          id: 'l',
          name: 'L',
          classes: [],
          rules: [],
          ignoreRules: [],
          fallback: 'sim',
        },
      ],
    });
    await vi.advanceTimersByTimeAsync(80);
    expect(mocks.onSession).toHaveBeenCalledTimes(sessions + 1);
    expect(mocks.onFrame).toHaveBeenCalledTimes(frames + 1);
    await vi.advanceTimersByTimeAsync(400);
    expect(mocks.onSession).toHaveBeenCalledTimes(sessions + 1);
    bridge.stop();
  });

  it('retries a paused league read that returned no session', async () => {
    const { bridge } = await startBridge();
    mocks.waitForData.mockReturnValue(false);
    const sessions = mocks.onSession.mock.calls.length;
    mocks.getSessionData.mockReturnValueOnce(null);
    setLeagueSettings({
      enabled: true,
      activeLeagueId: 'l',
      leagues: [
        {
          id: 'l',
          name: 'L',
          classes: [],
          rules: [],
          ignoreRules: [],
          fallback: 'sim',
        },
      ],
    });
    await vi.advanceTimersByTimeAsync(600);
    expect(mocks.getSessionData.mock.calls.length).toBeGreaterThan(1);
    expect(mocks.onSession).toHaveBeenCalledTimes(sessions + 1);
    bridge.stop();
  });

  it('retries a league read that returned no session while frames arrive', async () => {
    const { bridge } = await startBridge();
    mocks.getTapeReplayStatus.mockReturnValue({ paused: false });
    await vi.advanceTimersByTimeAsync(600);
    const sessions = mocks.onSession.mock.calls.length;
    const reads = mocks.getSessionData.mock.calls.length;
    mocks.getSessionData.mockReturnValueOnce(null);
    setLeagueSettings({
      enabled: true,
      activeLeagueId: 'l',
      leagues: [
        {
          id: 'l',
          name: 'L',
          classes: [],
          rules: [],
          ignoreRules: [],
          fallback: 'sim',
        },
      ],
    });
    await vi.advanceTimersByTimeAsync(100);
    expect(mocks.getSessionData.mock.calls.length).toBeGreaterThanOrEqual(
      reads + 2
    );
    expect(mocks.onSession.mock.calls.length).toBeGreaterThan(sessions);
    bridge.stop();
  });

  it('discards pending demand during active playback without replaying it when playback pauses', async () => {
    const { bus, bridge } = await startBridge();
    mocks.getTapeReplayStatus.mockReturnValue({ paused: false });
    mocks.waitForData.mockReturnValue(false);
    const calls = mocks.onFrame.mock.calls.length;
    subscribe(bus);
    await vi.advanceTimersByTimeAsync(80);
    expect(mocks.onFrame).toHaveBeenCalledTimes(calls);
    expect(mocks.getTapeReplayStatus).toHaveBeenCalledOnce();

    mocks.getTapeReplayStatus.mockReturnValue({ paused: true });
    await vi.advanceTimersByTimeAsync(80);
    expect(mocks.onFrame).toHaveBeenCalledTimes(calls);
    expect(mocks.getTapeReplayStatus).toHaveBeenCalledOnce();
    bridge.stop();
  });

  it('lets a new destination frame satisfy pending demand while paused', async () => {
    const { bus, bridge } = await startBridge();
    const calls = mocks.onFrame.mock.calls.length;
    subscribe(bus);
    mocks.waitForData.mockReturnValueOnce(true).mockReturnValue(false);
    await vi.advanceTimersByTimeAsync(80);
    expect(mocks.onFrame).toHaveBeenCalledTimes(calls + 1);
    expect(mocks.getTapeReplayStatus).not.toHaveBeenCalled();
    bridge.stop();
  });

  it('does not poll replay status or refresh frames for live subscriber demand', async () => {
    vi.stubEnv('IRDASHIES_TELEMETRY_REPLAY', '');
    const { bus, bridge } = await startBridge();
    mocks.waitForData.mockReturnValue(false);
    const calls = mocks.onFrame.mock.calls.length;
    subscribe(bus);
    await vi.advanceTimersByTimeAsync(80);
    expect(mocks.onFrame).toHaveBeenCalledTimes(calls);
    expect(mocks.getTapeReplayStatus).not.toHaveBeenCalled();
    bridge.stop();
  });

  it('releases the processor host and replay-demand listener if SDK readiness fails', async () => {
    const bus = new ChannelBus();
    const offDemand = vi.fn();
    vi.spyOn(bus, 'onSubscriberCountChanged').mockReturnValue(offDemand);
    const failure = new Error('SDK readiness failed');
    mocks.ready.mockRejectedValueOnce(failure);
    mocks.stopSDK.mockImplementationOnce(() => {
      throw new Error('stop failed');
    });

    await expect(
      publishIRacingSDKEvents(
        {
          onOverlayReady: () => mocks.offOverlayReady,
          publishMessage: vi.fn(),
          clearLatestSessionData: vi.fn(),
        } as never,
        undefined,
        bus
      )
    ).rejects.toBe(failure);

    expect(mocks.dispose).toHaveBeenCalledOnce();
    expect(offDemand).toHaveBeenCalledOnce();
    expect(mocks.offOverlayReady).toHaveBeenCalledOnce();
    expect(mocks.stopReporting).toHaveBeenCalledOnce();
    expect(mocks.stopSDK).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('stops perf reporting when storage initialization rejects before SDK creation', async () => {
    const failure = new Error('storage failed');
    mocks.loadRadarPoleSideOverrides.mockRejectedValueOnce(failure);

    await expect(startBridge()).rejects.toBe(failure);

    expect(mocks.stopReporting).toHaveBeenCalledOnce();
    expect(mocks.ready).not.toHaveBeenCalled();
    expect(mocks.offOverlayReady).not.toHaveBeenCalled();
    expect(mocks.dispose).not.toHaveBeenCalled();
  });
});
