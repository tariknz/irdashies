import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChannelBus } from '../channelBus';
import { EMPTY_LEAGUE_SETTINGS, TrackLocation } from '@irdashies/types';
import type {
  ChannelPayloads,
  PitLaneTrackData,
  PitStopEstimateSnapshot,
  PitStopModelFile,
  PitStopReport,
  ReferenceLap,
  Session,
  Telemetry,
} from '@irdashies/types';
import type { PitStopModelPersistence } from '../../storage/pitStopModel';
import type {
  ProcessorChannel,
  ProcessorDefinition,
  ProcessorFactoryContext,
} from '../../processors/ProcessorHost';
import type * as ProcessorRegistry from '../../processors/processorRegistry';

type HostOptions = Parameters<
  typeof ProcessorRegistry.createDefaultProcessorHost
>[0];

const mocks = vi.hoisted(() => {
  const host = { onFrame: vi.fn(), onSession: vi.fn(), dispose: vi.fn() };
  return {
    ...host,
    connected: true,
    startFrameWaiter: vi.fn<(hz: number, wake: () => void) => boolean>(
      () => false
    ),
    setFrameRate: vi.fn(),
    readFrame: vi.fn(() => 0),
    getSessionData: vi.fn((): Session | null => null),
    createHost: vi.fn<(options: HostOptions) => typeof host>(() => host),
    pitStopFile: {
      version: 1,
      transit: {},
      service: {},
      overrides: {},
      order: [],
    } as PitStopModelFile,
    addTransit: vi.fn<PitStopModelPersistence['addTransit']>(),
    addService: vi.fn<PitStopModelPersistence['addService']>(),
    pitLane: vi.fn<(trackId: string) => Promise<PitLaneTrackData | null>>(
      async () => ({ pitEntryPct: 0.9, pitExitPct: 0.05 })
    ),
    onPitLaneChange: vi.fn(() => () => undefined),
    appendPitStopReport: vi.fn<(report: PitStopReport) => Promise<void>>(
      async () => undefined
    ),
    waitForData: vi.fn(() => true),
    ready: vi.fn(async () => true),
    stopSDK: vi.fn(),
    stopReporting: vi.fn(),
    sdkWaitEnabled: false,
    recordSdkWait: vi.fn(),
    offOverlayReady: vi.fn(),
    loadRadarPoleSideOverrides: vi.fn(async () => undefined),
    getTapeReplayStatus: vi.fn(() => ({ paused: true })),
  };
});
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
    startFrameWaiter = mocks.startFrameWaiter;
    setFrameRate = mocks.setFrameRate;
    readFrame = mocks.readFrame;
    waitForData = mocks.waitForData;
    getTelemetry = () => telemetry;
    getSessionData = mocks.getSessionData;
    getTapeReplayStatus = mocks.getTapeReplayStatus;
    stopSDK = mocks.stopSDK;
  },
}));
vi.mock('../../processors/processorRegistry', () => ({
  createDefaultProcessorHost: mocks.createHost,
}));
vi.mock('../../storage/referenceLaps', () => ({
  getReferenceLap: vi.fn(),
  saveReferenceLap: vi.fn(),
}));
vi.mock('../../storage/radarTuning', () => ({ getRadarTuning: vi.fn() }));
vi.mock('../../storage/pitStopModel', () => ({
  getPitStopModelStore: (): PitStopModelPersistence => ({
    read: () => mocks.pitStopFile,
    addTransit: mocks.addTransit,
    addService: mocks.addService,
  }),
}));
vi.mock('../../storage/pitLaneData', () => ({
  getPitLaneDataForTrack: mocks.pitLane,
  onPitLaneChange: mocks.onPitLaneChange,
}));
vi.mock('../../storage/pitStopReports', () => ({
  appendPitStopReport: mocks.appendPitStopReport,
}));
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

  it('drains live batches in order without timers and follows visible demand through reload', async () => {
    vi.stubEnv('IRDASHIES_TELEMETRY_REPLAY', '');
    mocks.startFrameWaiter.mockReturnValueOnce(true);
    const { bridge, bus } = await startBridge();
    const [hz, wake] = mocks.startFrameWaiter.mock.calls[0];
    const target = {
      id: 2,
      isDestroyed: () => false,
      isVisible: () => true,
      send: vi.fn(),
    };
    const running = vi.fn();
    bridge.onRunningState(running);
    try {
      expect(hz).toBe(25);
      bus.subscribe(target, 'driver-controls.snapshot', 60);
      expect(mocks.setFrameRate).toHaveBeenLastCalledWith(60);
      bus.rendererBecameHidden(2);
      expect(mocks.setFrameRate).toHaveBeenLastCalledWith(25);
      bus.rendererBecameVisible(2);
      expect(mocks.setFrameRate).toHaveBeenLastCalledWith(60);
      bus.removeRenderer(2);
      expect(mocks.setFrameRate).toHaveBeenLastCalledWith(25);
      bus.subscribe(target, 'driver-controls.snapshot', 25);
      bus.subscribe(target, 'driver-controls.snapshot', 60);
      expect(mocks.setFrameRate).toHaveBeenLastCalledWith(60);
      mocks.readFrame.mockReturnValueOnce(1).mockReturnValueOnce(1);
      wake();
      await Promise.resolve();
      expect(mocks.onFrame).toHaveBeenCalledTimes(2);
      expect(mocks.onFrame).toHaveBeenCalledWith(telemetry, true);
      expect(mocks.onSession).toHaveBeenCalledOnce();
      // An in-place session switch bypasses the regular 500 ms YAML poll.
      telemetry.SessionNum.value[0] = 3;
      mocks.readFrame
        .mockReturnValueOnce(1)
        .mockReturnValueOnce(-1)
        .mockReturnValueOnce(1);
      wake();
      await Promise.resolve();
      expect(mocks.onSession).toHaveBeenCalledTimes(3);
      expect(mocks.onSession).toHaveBeenLastCalledWith(session, 3);
      expect(running.mock.calls).toEqual([[true], [false], [true]]);
      expect(mocks.onFrame).toHaveBeenCalledTimes(4);
      expect(vi.getTimerCount()).toBe(0);
      expect(mocks.waitForData).not.toHaveBeenCalled();
    } finally {
      telemetry.SessionNum.value[0] = 2;
      bridge.stop();
    }
    const reads = mocks.readFrame.mock.calls.length;
    wake();
    await Promise.resolve();
    expect(mocks.readFrame).toHaveBeenCalledTimes(reads);
    expect(mocks.stopSDK).toHaveBeenCalledOnce();
    mocks.setFrameRate.mockClear();
    bus.removeRenderer(2);
    expect(mocks.setFrameRate).not.toHaveBeenCalled();
  });

  describe('60 Hz polling fallback', () => {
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
    expect(mocks.startFrameWaiter).not.toHaveBeenCalled();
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

describe('pit stop estimate during tape playback', () => {
  const raceSession = {
    WeekendInfo: {
      TrackID: 10,
      SeriesID: 1,
      TrackLength: '5.00 km',
      TrackPitSpeedLimit: '60.00 kph',
      BuildVersion: 'test',
    },
    DriverInfo: {
      DriverCarIdx: 0,
      DriverCarFuelMaxLtr: 100,
      DriverCarMaxFuelPct: 1,
      Drivers: [
        {
          CarIdx: 0,
          CarID: 20,
          CarClassID: 30,
          CarPath: 'car-a',
          CarClassEstLapTime: 100,
          CarIsPaceCar: 0,
          IsSpectator: 0,
        },
      ],
    },
    SessionInfo: { Sessions: [{ SessionNum: 0, SessionType: 'Race' }] },
  } as unknown as Session;

  const evenLap = (): ReferenceLap => {
    const points = 100;
    const pointPos = new Float32Array(points);
    const times = new Float32Array(points);
    for (let i = 0; i < points; i++) {
      pointPos[i] = i / points;
      times[i] = i;
    }
    return {
      pointPos,
      times,
      tangents: new Float32Array(points),
      interval: 0.01,
      pointsCount: points,
      startTime: 0,
      finishTime: 100,
      lastTrackedPct: 0.99,
      isCleanLap: true,
    };
  };

  const playerAt = (t: number) => {
    if (t < 40)
      return {
        pct: 0.5 + t * 0.01,
        pit: false,
        surface: TrackLocation.OnTrack,
      };
    if (t < 50)
      return {
        pct: 0.9 + (t - 40) * 0.005,
        pit: true,
        surface: TrackLocation.ApproachingPits,
      };
    if (t < 70)
      return { pct: 0.95, pit: true, surface: TrackLocation.InPitStall };
    if (t < 90)
      return {
        pct: (0.95 + (t - 70) * 0.005) % 1,
        pit: true,
        surface: TrackLocation.ApproachingPits,
      };
    return {
      pct: (0.05 + (t - 90) * 0.01) % 1,
      pit: false,
      surface: TrackLocation.OnTrack,
    };
  };

  const frameAt = (t: number): Telemetry => {
    const player = playerAt(t);
    return {
      SessionTime: { value: [t] },
      SessionNum: { value: [0] },
      Gear: { value: [1] },
      CarIdxLap: { value: [3] },
      SessionFlags: { value: [0] },
      IsOnTrack: { value: [true] },
      CarIdxLapDistPct: { value: [player.pct] },
      CarIdxOnPitRoad: { value: [player.pit] },
      CarIdxTrackSurface: { value: [player.surface] },
      PitstopActive: { value: [player.surface === TrackLocation.InPitStall] },
      FuelLevel: { value: [t < 52 ? 20 : t < 68 ? 20 + 2.5 * (t - 52) : 60] },
      PitSvFlags: { value: [0x1f] },
      PitSvFuel: { value: [60] },
      PitRepairLeft: { value: [0] },
      PlayerCarTowTime: { value: [0] },
    } as unknown as Telemetry;
  };

  const laneOnlyFrame = (t: number): Telemetry =>
    ({ ...frameAt(t), PitSvFlags: { value: [0] } }) as Telemetry;

  const createEstimate = async (aggregateReplay: boolean) => {
    const { bridge } = await startBridge();
    bridge.stop();
    const options = mocks.createHost.mock.calls[0][0];
    expect(options.aggregateReplay).toBe(true);
    const registry = await vi.importActual<typeof ProcessorRegistry>(
      '../../processors/processorRegistry'
    );
    const definition = registry
      .createProcessorDefinitions(options)
      .find(
        (entry): entry is ProcessorDefinition<'pit-stop-estimate.snapshot'> =>
          entry.channel === 'pit-stop-estimate.snapshot'
      );
    const context: ProcessorFactoryContext = {
      aggregateReplay,
      sourceReplay: false,
      snapshot: <K extends ProcessorChannel>(channel: K) =>
        (channel === 'reference-laps.snapshot'
          ? {
              bestLaps: [],
              persistedLaps: [[30, evenLap()]],
              sessionNum: 0,
              version: 1,
            }
          : undefined) as ChannelPayloads[K] | undefined,
    };
    const processor = definition?.create(context);
    if (!processor) throw new Error('pit stop estimate is not registered');
    processor.onLifecycle({ type: 'enter', replay: false });
    processor.init(raceSession);
    await vi.advanceTimersByTimeAsync(0);
    return processor;
  };

  const runStop = async (aggregateReplay: boolean) => {
    const processor = await createEstimate(aggregateReplay);
    const states = new Set<PitStopEstimateSnapshot['state']>();
    let offsetSeen = false;
    for (let i = 0; i <= 1100; i++) {
      processor.onFrame(frameAt(i / 10));
      const snapshot = processor.snapshot();
      states.add(snapshot.state);
      offsetSeen ||= snapshot.offsetPct !== null;
    }
    processor.onFrame(laneOnlyFrame(110.1));
    return { states, offsetSeen, laneLoss: processor.snapshot().lossSeconds };
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubEnv('IRDASHIES_TELEMETRY_REPLAY', '/fixture.irdt');
    vi.clearAllMocks();
    mocks.waitForData.mockReturnValue(true);
    mocks.ready.mockReset().mockResolvedValue(true);
    mocks.loadRadarPoleSideOverrides.mockReset().mockResolvedValue(undefined);
    mocks.getTapeReplayStatus.mockReturnValue({ paused: true });
  });
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it('publishes an estimate and learns in memory without saving reports', async () => {
    const { states, offsetSeen, laneLoss } = await runStop(true);
    const calibrationOnly = await createEstimate(true);
    calibrationOnly.onFrame(laneOnlyFrame(110.1));
    const calibrationLoss = calibrationOnly.snapshot().lossSeconds;

    expect(mocks.pitLane).toHaveBeenCalledWith('10');
    expect(mocks.onPitLaneChange).not.toHaveBeenCalled();
    expect(states.has('calibrating')).toBe(true);
    expect(offsetSeen).toBe(true);
    expect(calibrationLoss).not.toBeNull();
    expect(laneLoss).not.toBeNull();
    expect(laneLoss).not.toBe(calibrationLoss);
    expect(mocks.appendPitStopReport).not.toHaveBeenCalled();
    expect(mocks.addTransit).not.toHaveBeenCalled();
    expect(mocks.addService).not.toHaveBeenCalled();
  });

  it('still loads the bundled layout when saved pit markers cannot be read', async () => {
    mocks.pitLane.mockRejectedValueOnce(new Error('read failed'));
    const { bridge } = await startBridge();
    bridge.stop();
    const lookup = mocks.createHost.mock.calls[0][0].pitStopEstimate?.pitLane;
    expect(await lookup?.('127', 'roadatlanta full')).toEqual({
      saved: null,
      lovely: { pitEntryPct: 0.957, pitExitPct: 0.088 },
    });
  });

  it('loads the exact layout even when both untagged Road America markers exist', async () => {
    mocks.pitLane.mockResolvedValueOnce({
      pitEntryPct: 0.998,
      pitExitPct: 0.054,
    });
    const { bridge } = await startBridge();
    bridge.stop();
    const lookup = mocks.createHost.mock.calls[0][0].pitStopEstimate?.pitLane;
    expect(await lookup?.('596', 'roadamerica 2026 full')).toEqual({
      saved: { pitEntryPct: 0.998, pitExitPct: 0.054 },
      lovely: { pitEntryPct: 0.954, pitExitPct: 0.055 },
    });
  });

  it('saves the report for the same stop outside tape playback', async () => {
    await runStop(false);

    expect(mocks.onPitLaneChange).toHaveBeenCalledOnce();
    expect(mocks.appendPitStopReport).toHaveBeenCalledOnce();
    expect(mocks.addService).toHaveBeenCalledOnce();
  });
});
