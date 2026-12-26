import {
  describe,
  it,
  expect,
  beforeEach,
  afterEach,
  vi,
  type MockInstance,
} from 'vitest';
import type { LogMessage } from 'electron-log';
import type { EventMessage, IdentifyMessage } from 'posthog-node';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const { userDataPath } = vi.hoisted(() => ({ userDataPath: { value: '' } }));

vi.mock('electron', () => ({
  app: { getPath: vi.fn(() => userDataPath.value) },
  screen: {
    getAllDisplays: vi.fn().mockReturnValue([]),
    getPrimaryDisplay: vi
      .fn()
      .mockReturnValue({ size: { width: 0, height: 0 } }),
  },
}));

const { loggerStub } = vi.hoisted(() => ({
  loggerStub: {
    transports: {
      file: { level: 'info', maxSize: 0 },
      console: { level: 'debug' },
    } as Record<string, unknown>,
    initialize: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  },
}));

vi.mock('electron-log/main', () => ({
  default: loggerStub,
}));

vi.mock('./storage/storage', () => ({
  readData: vi.fn(),
  writeData: vi.fn(),
  readDataAsync: vi.fn(),
  writeDataAsync: vi.fn(),
}));

vi.mock('./storage/analytics', () => ({
  getPitTimingSharing: vi.fn().mockResolvedValue(false),
  getAnalyticsOptOut: vi.fn().mockReturnValue(true),
}));

// One real store per userData folder: each test's temp folder starts empty,
// as an installation would.
vi.mock('./storage/simulatorUsage', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('./storage/simulatorUsage')>();
  const stores = new Map<string, SimulatorUsageStore>();
  return {
    ...actual,
    getSimulatorUsageStore: () => {
      const store =
        stores.get(userDataPath.value) ??
        actual.createSimulatorUsageStore(userDataPath.value);
      stores.set(userDataPath.value, store);
      return store;
    },
  };
});

import { Analytics, withSimulatorOnException } from './analytics';
import logger from './logger';
import { getAnalyticsOptOut, getPitTimingSharing } from './storage/analytics';
import {
  readDataAsync,
  writeDataAsync,
  readData,
  writeData,
} from './storage/storage';
import { app, screen } from 'electron';
import type { PitLaneAnalyticsCheckpoint } from './storage/pitLaneAnalyticsCheckpoint';
import {
  getSimulatorUsageStore,
  type SimulatorUsageStore,
} from './storage/simulatorUsage';

const makeProvider = () => ({
  capture: vi.fn<(event: EventMessage) => void>(),
  captureConfirmed: vi
    .fn<(event: EventMessage) => Promise<void>>()
    .mockResolvedValue(undefined),
  identify: vi.fn<(message: IdentifyMessage) => void>(),
  shutdown: vi.fn<(shutdownTimeoutMs?: number) => void>(),
});

const emit = (level: LogMessage['level'], ...data: unknown[]): void => {
  const transport = logger.transports.posthog as unknown as (
    msg: LogMessage
  ) => void;
  transport({ level, data, date: new Date() } as LogMessage);
};

afterEach(() => vi.unstubAllGlobals());

describe('Analytics.setupLogTransport', () => {
  let provider: ReturnType<typeof makeProvider>;
  let analytics: Analytics;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    vi.mocked(getAnalyticsOptOut).mockReturnValue(false);
    vi.mocked(readData).mockReturnValue('test-installation');
    userDataPath.value = path.join(os.homedir(), 'Library', 'irDashies');
    provider = makeProvider();
    analytics = new Analytics(provider);
    analytics.setupLogTransport('2.0.0+test');
  });

  afterEach(() => {
    vi.useRealTimers();
    delete logger.transports.posthog;
    vi.restoreAllMocks();
    vi.mocked(readData).mockReset();
    vi.mocked(writeData).mockReset();
    vi.mocked(getAnalyticsOptOut).mockReturnValue(true);
  });

  it('forwards a log message to the provider', () => {
    emit('warn', 'something went wrong');
    expect(provider.capture).toHaveBeenCalledWith({
      distinctId: 'test-installation',
      event: 'log_message',
      properties: {
        version: '2.0.0+test',
        level: 'warn',
        message: 'something went wrong',
        data: ['something went wrong'],
        simulator: null,
      },
    });
  });

  it('names the simulator connected as each message is logged, and none after it disconnects', () => {
    vi.spyOn(getSimulatorUsageStore(), 'setConnected').mockImplementation(
      () => undefined
    );
    analytics.setConnectedSimulator('lmu');
    emit('warn', 'lmu warning');
    analytics.setConnectedSimulator(undefined);
    emit('warn', 'warning after lmu closed');
    analytics.setConnectedSimulator('iracing');
    emit('warn', 'iracing warning');
    expect(
      provider.capture.mock.calls.map(([event]) => event.properties?.simulator)
    ).toEqual(['lmu', null, 'iracing']);
  });

  it('names the connected simulator on exceptions PostHog captures itself, and only those', () => {
    const exception = {
      event: '$exception',
      distinctId: 'test-installation',
      properties: { $exception_list: [] },
    };
    expect(withSimulatorOnException(exception, 'lmu')).toEqual({
      ...exception,
      properties: { $exception_list: [], simulator: 'lmu' },
    });
    expect(
      withSimulatorOnException(exception, undefined).properties?.simulator
    ).toBeNull();
    const other = { event: 'app_started' };
    expect(withSimulatorOnException(other, 'lmu')).toBe(other);
  });

  it('suppresses identical messages within the dedup window', () => {
    emit('warn', 'flooded message');
    vi.advanceTimersByTime(30 * 60 * 1000);
    emit('warn', 'flooded message');
    expect(provider.capture).toHaveBeenCalledTimes(1);
  });

  it('re-emits an identical message after the dedup window elapses', () => {
    emit('warn', 'flooded message');
    vi.advanceTimersByTime(60 * 60 * 1000 + 1);
    emit('warn', 'flooded message');
    expect(provider.capture).toHaveBeenCalledTimes(2);
  });

  it('treats the same text at different levels as distinct', () => {
    emit('warn', 'same text');
    emit('error', 'same text');
    expect(provider.capture).toHaveBeenCalledTimes(2);
  });

  it('keys on the first 30 characters — messages sharing that prefix collide', () => {
    const prefix = 'a'.repeat(30);
    emit('warn', `${prefix}-foo`);
    emit('warn', `${prefix}-bar`);
    expect(provider.capture).toHaveBeenCalledTimes(1);
  });

  it('stringifies non-string log data', () => {
    emit('warn', 'context:', { code: 42 });
    expect(provider.capture).toHaveBeenCalledWith({
      distinctId: 'test-installation',
      event: 'log_message',
      properties: {
        version: '2.0.0+test',
        level: 'warn',
        message: 'context: {"code":42}',
        data: ['context:', { code: 42 }],
        simulator: null,
      },
    });
  });

  it('does nothing when the provider is absent', () => {
    vi.stubGlobal('POSTHOG_KEY', '');
    const noopAnalytics = new Analytics();
    delete logger.transports.posthog;
    noopAnalytics.setupLogTransport('2.0.0+test');
    expect(logger.transports.posthog).toBeUndefined();
  });

  it('uses the same identity for startup logs and identify, without waiting for init', async () => {
    emit('error', 'startup failure');
    await analytics.init('2.0.0+test', { widgets: [] });
    await analytics.waitForStartupIdentify();
    expect(provider.capture.mock.calls[0][0].distinctId).toBe(
      'test-installation'
    );
    expect(provider.identify).toHaveBeenCalledWith(
      expect.objectContaining({
        distinctId: 'test-installation',
        properties: expect.objectContaining({ version: '2.0.0+test' }),
      })
    );
    await analytics.waitForCalibrationUpload();
    await analytics.waitForRadarPoleSideUpload();
    analytics.shutdown();
  });

  it("identifies with the primary screen's physical resolution and its scaling", async () => {
    // A 4096x2160 screen at 250%, as Electron reports it.
    vi.mocked(screen.getPrimaryDisplay).mockReturnValueOnce({
      size: { width: 1639, height: 864 },
      scaleFactor: 2.5,
    } as Electron.Display);
    await analytics.init('2.0.0+test', { widgets: [] });
    await analytics.waitForStartupIdentify();
    expect(provider.identify).toHaveBeenCalledWith(
      expect.objectContaining({
        properties: expect.objectContaining({
          $screen_width: 4096,
          $screen_height: 2160,
          screen_scale_factor: 2.5,
        }),
      })
    );
    await analytics.waitForCalibrationUpload();
    await analytics.waitForRadarPoleSideUpload();
    analytics.shutdown();
  });

  it('creates the existing persistent userId once, before the transport is attached', async () => {
    delete logger.transports.posthog;
    vi.mocked(readData).mockReturnValue(undefined);
    vi.mocked(writeData).mockImplementation(() => {
      expect(logger.transports.posthog).toBeUndefined();
    });
    const firstRun = new Analytics(provider);
    firstRun.setupLogTransport('2.0.0');
    emit('error', 'first launch error');
    const userId = provider.capture.mock.calls[0][0].distinctId;
    expect(writeData).toHaveBeenCalledWith('userId', userId);
    await firstRun.init('2.0.0', { widgets: [] });
    await firstRun.waitForStartupIdentify();
    expect(writeData).toHaveBeenCalledTimes(1);
    expect(provider.identify.mock.calls[0][0].distinctId).toBe(userId);
    await firstRun.waitForCalibrationUpload();
    await firstRun.waitForRadarPoleSideUpload();
    firstRun.shutdown();
  });

  it('does not install a transport or read identity/paths when opted out', () => {
    delete logger.transports.posthog;
    vi.mocked(readData).mockClear();
    vi.mocked(app.getPath).mockClear();
    vi.mocked(getAnalyticsOptOut).mockReturnValue(true);
    new Analytics(provider).setupLogTransport('2.0.0');
    expect(logger.transports.posthog).toBeUndefined();
    expect(readData).not.toHaveBeenCalled();
    expect(app.getPath).not.toHaveBeenCalled();
  });

  it('retries a failed identity write before identifying, even if storage cached the failed value', async () => {
    delete logger.transports.posthog;
    let cachedId: string | undefined;
    let persistedId: string | undefined;
    vi.mocked(readData).mockImplementation(() => cachedId);
    vi.mocked(writeData).mockImplementation((_key, value) => {
      cachedId = value as string;
      if (vi.mocked(writeData).mock.calls.length === 1)
        throw new Error('temporary disk failure');
      persistedId = cachedId;
    });
    const firstRun = new Analytics(provider);
    firstRun.setupLogTransport('2.0.0');
    expect(logger.transports.posthog).toBeUndefined();
    expect(persistedId).toBeUndefined();
    expect(provider.identify).not.toHaveBeenCalled();
    await firstRun.init('2.0.0', { widgets: [] });
    await firstRun.waitForStartupIdentify();
    expect(writeData).toHaveBeenCalledTimes(2);
    expect(vi.mocked(writeData).mock.calls[1]).toEqual(['userId', cachedId]);
    expect(persistedId).toBe(cachedId);
    expect(provider.identify.mock.calls[0][0].distinctId).toBe(persistedId);
    await firstRun.waitForCalibrationUpload();
    await firstRun.waitForRadarPoleSideUpload();
    firstRun.shutdown();

    new Analytics(provider).setupLogTransport('2.0.0');
    emit('error', 'next launch');
    expect(provider.capture.mock.lastCall?.[0].distinctId).toBe(persistedId);
    expect(writeData).toHaveBeenCalledTimes(2);
  });

  it('does not identify with an unpersisted identity if retrying also fails', async () => {
    delete logger.transports.posthog;
    let cachedId: unknown;
    vi.mocked(readData).mockImplementation(() => cachedId);
    vi.mocked(writeData).mockImplementation((_key, value) => {
      cachedId = value;
      throw new Error('disk unavailable');
    });
    const firstRun = new Analytics(provider);
    firstRun.setupLogTransport('2.0.0');
    await expect(firstRun.init('2.0.0', { widgets: [] })).rejects.toThrow(
      'disk unavailable'
    );
    expect(writeData).toHaveBeenCalledTimes(2);
    expect(provider.identify).not.toHaveBeenCalled();
    expect(provider.capture).not.toHaveBeenCalled();
  });

  it('honours opt-out after setup without consuming the dedup key', () => {
    vi.mocked(getAnalyticsOptOut).mockReturnValue(true);
    emit('warn', 'private diagnostic');
    expect(provider.capture).not.toHaveBeenCalled();
    vi.mocked(getAnalyticsOptOut).mockReturnValue(false);
    emit('warn', 'private diagnostic');
    expect(provider.capture).toHaveBeenCalledOnce();
  });

  it('keeps local logging safe if identity storage fails at startup', () => {
    delete logger.transports.posthog;
    vi.mocked(readData).mockImplementation(() => {
      throw new Error('disk unavailable');
    });
    expect(() =>
      new Analytics(provider).setupLogTransport('2.0.0')
    ).not.toThrow();
    expect(logger.transports.posthog).toBeUndefined();
  });

  it('does not recurse when opt-out storage or the provider logs, and swallows capture failures', () => {
    vi.mocked(getAnalyticsOptOut).mockImplementation(() => {
      emit('warn', 'storage diagnostic');
      return false;
    });
    provider.capture.mockImplementation(() => {
      emit('error', 'provider diagnostic');
      throw new Error('offline');
    });
    expect(() => emit('error', 'original error')).not.toThrow();
    expect(provider.capture).toHaveBeenCalledOnce();
    provider.capture.mockImplementation(() => undefined);
    emit('error', 'another error');
    expect(provider.capture).toHaveBeenCalledTimes(2);
  });

  it('preserves module-loader errors and scrubs identifying paths in all event fields', () => {
    const nativePath = path.join(userDataPath.value, 'native', 'sdk.node');
    const error = Object.assign(new Error(`Cannot load ${nativePath}`), {
      code: 'ERR_DLOPEN_FAILED',
      context: { file: path.join(os.homedir(), 'private', 'config.json') },
    });
    emit('error', `Failed to load ${nativePath}`, error, {
      [nativePath]: nativePath,
    });
    const event = provider.capture.mock.calls[0][0];
    expect(event.properties?.data).toEqual([
      expect.stringContaining('<userData>'),
      expect.objectContaining({
        name: 'Error',
        message: expect.stringContaining('<userData>'),
        stack: expect.stringContaining('Cannot load <userData>'),
        code: 'ERR_DLOPEN_FAILED',
        context: { file: expect.stringContaining('<home>') },
      }),
      expect.any(Object),
    ]);
    const json = JSON.stringify(event);
    expect(json).not.toContain(os.homedir());
    expect(json).not.toContain(userDataPath.value);
    expect(error.message).toContain(nativePath);
  });

  it('bounds large/circular diagnostics without sending raw session buffers', () => {
    const context: Record<string, unknown> = {
      buffer: Buffer.alloc(100000, 'x'),
      session: 'sensitive session YAML'.repeat(10000),
    };
    context.self = context;
    expect(() => emit('error', 'bad diagnostics', context, 42n)).not.toThrow();
    const json = JSON.stringify(provider.capture.mock.calls[0][0]);
    expect(json.length).toBeLessThan(64 * 1024);
    expect(json).toContain('[Circular]');
    expect(json).toContain('Binary data omitted');
    expect(json).not.toContain('sensitive session YAML');
  });
});

describe('Analytics startup pit lane calibration', () => {
  let provider: ReturnType<typeof makeProvider>;
  let analytics: Analytics;
  let openSpy: MockInstance<typeof fs.open>;
  const dashboard = { widgets: [] };
  const tracks = {
    '42': { pitEntryPct: 0.98, pitExitPct: 0.02 },
    '237': { pitEntryPct: null, pitExitPct: 0.18 },
    '999': { pitEntryPct: null, pitExitPct: null },
  };

  const writeCalibration = (value: unknown) =>
    fs.writeFile(
      path.join(userDataPath.value, 'pitLaneData.json'),
      JSON.stringify(value)
    );
  const calibrationEvents = () =>
    provider.captureConfirmed.mock.calls.map(([event]) => event);

  const startAndSettle = async (
    target = analytics,
    version = '2.0.0'
  ): Promise<void> => {
    await target.init(version, dashboard);
    await target.waitForStartupIdentify();
    await target.waitForCalibrationUpload();
  };

  beforeEach(async () => {
    userDataPath.value = await fs.mkdtemp(
      path.join(os.tmpdir(), 'irdashies-calibration-')
    );
    vi.mocked(getAnalyticsOptOut).mockReturnValue(false);
    vi.mocked(readData).mockReturnValue('test-installation');
    vi.mocked(app.getPath).mockClear();
    loggerStub.warn.mockClear();
    openSpy = vi.spyOn(fs, 'open');
    provider = makeProvider();
    analytics = new Analytics(provider);
  });

  afterEach(async () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    await fs.rm(userDataPath.value, { recursive: true, force: true });
  });

  it('skips disabled sharing and replays and rechecks before publishing a service summary', async () => {
    const { getPitStopModelStore } = await import('./storage/pitStopModel');
    const store = getPitStopModelStore();
    const original = store.read();
    const read = vi.spyOn(store, 'read').mockReturnValue({
      ...original,
      service: {
        'imsa:173': [
          {
            at: 123,
            build: 'private',
            seriesId: 5,
            trackId: 434,
            carId: 173,
            carClassId: 2708,
            ruleSet: 'imsa',
            serviceSeconds: 7,
            stationarySeconds: 8,
            fuelAddedLitres: 15,
            fuelSeconds: 6,
            tankLitres: 100,
            tankPct: 1,
            tyresChanged: 0,
            repairSeconds: 0,
            optionalRepairSeconds: 0,
            fastRepair: false,
            tearOff: true,
          },
        ],
      },
    });
    try {
      await startAndSettle();
      expect(read).not.toHaveBeenCalled();
      vi.mocked(getPitTimingSharing).mockResolvedValue(true);
      vi.stubEnv('IRDASHIES_TELEMETRY_REPLAY', '1');
      await startAndSettle(new Analytics(provider));
      expect(read).not.toHaveBeenCalled();
      vi.unstubAllEnvs();
      vi.mocked(getPitTimingSharing)
        .mockResolvedValueOnce(true)
        .mockResolvedValueOnce(false);
      await startAndSettle(new Analytics(provider));
      expect(calibrationEvents()).toEqual([]);
      await startAndSettle(new Analytics(provider));
      expect(calibrationEvents()).toEqual([
        expect.objectContaining({
          event: 'pit_timing_summary',
          properties: {
            schema: 2,
            timings: {
              'fuel10:imsa:173': { seconds: 4, count: 1 },
              'overhead:imsa:173': { seconds: 2, count: 1 },
            },
          },
        }),
      ]);
    } finally {
      vi.unstubAllEnvs();
      vi.mocked(getPitTimingSharing).mockResolvedValue(false);
      vi.mocked(readDataAsync).mockClear();
      vi.mocked(writeDataAsync).mockClear();
    }
  });

  it('can share a race summary with no player stops and no individual observations', async () => {
    const { getPitStopModelStore } = await import('./storage/pitStopModel');
    const store = getPitStopModelStore();
    vi.spyOn(store, 'read').mockReturnValue({
      ...store.read(),
      service: {},
      transit: {
        example: [0, 1, 2].map((carIdx) => ({
          source: 'opponent',
          raceKind: 'official',
          trackId: 127,
          carClassId: 5,
          pitSpeedLimitKph: 72.42,
          windowSeconds: 50,
          stationarySeconds: 10,
          referenceSeconds: 17,
          at: 42,
          build: 'private',
          seriesId: 92,
          ruleSet: 'default',
          carId: 3,
          entryPct: 0.9,
          exitPct: 0.05,
          windowStartPct: 0.85,
          windowEndPct: 0.1,
          observation: {
            subSessionId: 12345678,
            sessionNum: 2,
            carIdx,
            lap: 7,
            classAfter: 3,
          },
        })),
      },
    });
    try {
      vi.mocked(getPitTimingSharing).mockResolvedValue(true);
      await startAndSettle();
      expect(calibrationEvents()).toEqual([
        expect.objectContaining({
          event: 'pit_timing_summary',
          properties: {
            schema: 2,
            timings: {},
            observations: [
              {
                race: expect.stringMatching(/^[a-f0-9]{24}$/),
                key: '127:5:724',
                count: 3,
                seconds: 23,
              },
            ],
          },
        }),
      ]);
    } finally {
      vi.mocked(getPitTimingSharing).mockResolvedValue(false);
      vi.mocked(readDataAsync).mockClear();
      vi.mocked(writeDataAsync).mockClear();
    }
  });

  it('shares timing summaries without a pilot flag and skips acknowledged data', async () => {
    const { getPitStopModelStore } = await import('./storage/pitStopModel');
    const store = getPitStopModelStore();
    vi.spyOn(store, 'read').mockReturnValue({
      ...store.read(),
      transit: {
        example: [
          {
            source: 'player',
            trackId: 127,
            carClassId: 5,
            pitSpeedLimitKph: 72.42,
            windowSeconds: 50,
            stationarySeconds: 10,
            referenceSeconds: 17,
            at: 42,
            build: 'private',
            seriesId: 0,
            ruleSet: 'default',
            carId: 3,
            entryPct: 0.9,
            exitPct: 0.05,
            windowStartPct: 0.85,
            windowEndPct: 0.1,
          },
        ],
      },
    });
    try {
      vi.mocked(getPitTimingSharing).mockResolvedValue(true);
      await startAndSettle();
      await vi.waitFor(() =>
        expect(writeDataAsync).toHaveBeenCalledWith(
          'pit-timing-summary-hash',
          expect.any(String)
        )
      );
      expect(calibrationEvents()).toEqual([
        expect.objectContaining({
          event: 'pit_timing_summary',
          properties: {
            schema: 2,
            timings: { '127:5:724': { count: 1, seconds: 23 } },
          },
        }),
      ]);
      vi.mocked(readDataAsync).mockResolvedValueOnce(
        vi.mocked(writeDataAsync).mock.calls[0][1]
      );
      await startAndSettle(new Analytics(provider));
      await vi.waitFor(() => expect(readDataAsync).toHaveBeenCalledTimes(2));
      expect(calibrationEvents()).toHaveLength(1);
      vi.mocked(getPitTimingSharing).mockResolvedValue(false);
      await startAndSettle(new Analytics(provider));
      expect(calibrationEvents()).toHaveLength(1);
    } finally {
      vi.mocked(getPitTimingSharing).mockResolvedValue(false);
    }
  });

  it('publishes the actual validated file contents with the identified installation and version', async () => {
    await writeCalibration(tracks);
    await startAndSettle();

    expect(app.getPath).toHaveBeenCalledWith('userData');
    expect(openSpy).toHaveBeenCalledWith(
      path.join(userDataPath.value, 'pitLaneData.json'),
      'r'
    );
    expect(provider.identify).toHaveBeenCalledWith(
      expect.objectContaining({ distinctId: 'test-installation' })
    );
    expect(provider.capture).toHaveBeenCalledExactlyOnceWith({
      event: 'app_started',
    });
    expect(calibrationEvents()).toEqual([
      {
        distinctId: 'test-installation',
        event: 'pit_lane_calibration',
        uuid: expect.any(String),
        timestamp: expect.any(Date),
        properties: {
          version: '2.0.0',
          data_hash: expect.stringMatching(/^[0-9a-f]{64}$/),
          track_count: 3,
          tracks,
        },
      },
    ]);
  });

  it('strips unrelated fields rather than sending raw file data', async () => {
    await writeCalibration({
      '42': {
        ...tracks['42'],
        username: 'private name',
        path: '/Users/private',
      },
    });
    await startAndSettle();
    expect(calibrationEvents()[0]?.properties?.tracks).toEqual({
      '42': tracks['42'],
    });
    expect(JSON.stringify(calibrationEvents())).not.toContain('private');
  });

  it('preserves zero and one boundary values', async () => {
    await writeCalibration({ '42': { pitEntryPct: 0, pitExitPct: 1 } });
    await startAndSettle();
    expect(calibrationEvents()[0]?.properties?.tracks).toEqual({
      '42': { pitEntryPct: 0, pitExitPct: 1 },
    });
  });

  it('publishes an existing empty calibration map', async () => {
    await writeCalibration({});
    await startAndSettle();
    expect(calibrationEvents()[0]?.properties).toEqual({
      version: '2.0.0',
      data_hash: expect.stringMatching(/^[0-9a-f]{64}$/),
      track_count: 0,
      tracks: {},
    });
  });

  it.each([
    ['invalid JSON', '{'],
    ['null root', 'null'],
    ['array root', '[]'],
    ['string root', '"private"'],
    ['nonnumeric ID', '{"track-name":{"pitEntryPct":0.9,"pitExitPct":0.1}}'],
    ['prototype ID', '{"__proto__":{"pitEntryPct":0.9,"pitExitPct":0.1}}'],
    ['zero ID', '{"0":{"pitEntryPct":0.9,"pitExitPct":0.1}}'],
    ['noncanonical ID', '{"0042":{"pitEntryPct":0.9,"pitExitPct":0.1}}'],
    [
      'unsafe numeric ID',
      '{"9007199254740992":{"pitEntryPct":0.9,"pitExitPct":0.1}}',
    ],
    ['missing exit', '{"42":{"pitEntryPct":0.9}}'],
    [
      'invalid road edge',
      '{"42":{"pitEntryPct":0.2,"pitExitPct":0.3,"pitRoadExitPct":1.1}}',
    ],
    ['negative entry', '{"42":{"pitEntryPct":-0.1,"pitExitPct":0.1}}'],
    ['exit over one', '{"42":{"pitEntryPct":0.9,"pitExitPct":1.1}}'],
    ['nonfinite position', '{"42":{"pitEntryPct":1e400,"pitExitPct":0.1}}'],
    ['string position', '{"42":{"pitEntryPct":"0.9","pitExitPct":0.1}}'],
    ['array calibration', '{"42":[]}'],
  ])('skips %s without breaking app_started', async (_name, text) => {
    await fs.writeFile(path.join(userDataPath.value, 'pitLaneData.json'), text);
    await expect(startAndSettle()).resolves.toBeUndefined();
    expect(provider.capture).toHaveBeenCalledExactlyOnceWith({
      event: 'app_started',
    });
  });

  it('skips a missing file without a warning', async () => {
    await expect(startAndSettle()).resolves.toBeUndefined();
    expect(provider.capture).toHaveBeenCalledExactlyOnceWith({
      event: 'app_started',
    });
    expect(loggerStub.warn).not.toHaveBeenCalled();
  });

  it('does not expose paths or raw exceptions when reading fails', async () => {
    openSpy.mockRejectedValueOnce(
      new Error('/Users/private/pitLaneData.json: permission denied')
    );
    await expect(startAndSettle()).resolves.toBeUndefined();
    expect(provider.capture).toHaveBeenCalledExactlyOnceWith({
      event: 'app_started',
    });
    expect(loggerStub.warn).toHaveBeenCalledExactlyOnceWith(
      '[Analytics] Could not read pit lane calibration'
    );
  });

  it('skips files larger than the bounded read', async () => {
    await fs.writeFile(
      path.join(userDataPath.value, 'pitLaneData.json'),
      ' '.repeat(2 * 1024 * 1024 + 1)
    );
    await startAndSettle();
    expect(calibrationEvents()).toEqual([]);
    expect(loggerStub.warn).toHaveBeenCalledWith(
      '[Analytics] Skipping oversized pit lane calibration'
    );
  });

  it('skips more than 10,000 tracks without truncating the file', async () => {
    await writeCalibration(
      Object.fromEntries(
        Array.from({ length: 10_001 }, (_, index) => [index + 1, tracks['42']])
      )
    );
    await startAndSettle();
    expect(calibrationEvents()).toEqual([]);
  });

  it('skips a valid map whose serialized event properties exceed 512 KiB', async () => {
    await writeCalibration(
      Object.fromEntries(
        Array.from({ length: 10_000 }, (_, index) => [
          index + 1,
          { pitEntryPct: 0.9876543210987654, pitExitPct: 0.1234567890123456 },
        ])
      )
    );
    await startAndSettle();
    expect(calibrationEvents()).toEqual([]);
    expect(loggerStub.warn).toHaveBeenCalledWith(
      '[Analytics] Skipping oversized pit lane calibration event'
    );
  });

  it('reads and publishes calibration only once if init is repeated', async () => {
    await writeCalibration(tracks);
    await Promise.all([startAndSettle(), startAndSettle()]);
    expect(
      openSpy.mock.calls.filter(([file]) =>
        String(file).endsWith('pitLaneData.json')
      )
    ).toHaveLength(1);
    expect(calibrationEvents()).toHaveLength(1);
  });

  it('does not read calibration when analytics is opted out', async () => {
    vi.mocked(getAnalyticsOptOut).mockReturnValue(true);
    await startAndSettle();
    expect(openSpy).not.toHaveBeenCalled();
    expect(app.getPath).not.toHaveBeenCalled();
    expect(calibrationEvents()).toEqual([]);
  });

  it('does not read calibration without a configured provider', async () => {
    vi.stubGlobal('POSTHOG_KEY', '');
    const disabled = new Analytics();
    expect(disabled.isInitialized()).toBe(false);
    await startAndSettle(disabled);
    expect(openSpy).not.toHaveBeenCalled();
    expect(app.getPath).not.toHaveBeenCalled();
  });

  it('rechecks opt-out before sending data read asynchronously', async () => {
    await writeCalibration(tracks);
    vi.mocked(getAnalyticsOptOut)
      .mockReturnValueOnce(false)
      .mockReturnValueOnce(true);
    await startAndSettle();
    expect(openSpy).toHaveBeenCalledOnce();
    expect(calibrationEvents()).toEqual([]);
  });

  const checkpointPath = () =>
    path.join(userDataPath.value, 'pitLaneAnalytics.json');
  const readCheckpoint = async (): Promise<PitLaneAnalyticsCheckpoint> =>
    JSON.parse(
      await fs.readFile(checkpointPath(), 'utf8')
    ) as PitLaneAnalyticsCheckpoint;
  const restart = (version = '2.0.0') =>
    startAndSettle(new Analytics(provider), version);

  it('skips unchanged acknowledged data across fresh Analytics instances and app versions', async () => {
    await writeCalibration(tracks);
    await startAndSettle();
    const acknowledged = await readCheckpoint();
    expect(acknowledged.lastAcknowledgedHash).toBe(
      calibrationEvents()[0]?.properties?.data_hash
    );
    expect(acknowledged.pending).toBeUndefined();
    const renameSpy = vi.spyOn(fs, 'rename');
    await restart('3.0.0');
    expect(calibrationEvents()).toHaveLength(1);
    expect(renameSpy).not.toHaveBeenCalled();
    expect(provider.capture).toHaveBeenCalledTimes(2);
  });

  it('ignores JSON whitespace, field and numeric-ID order, and ignored fields when hashing', async () => {
    await writeCalibration({
      '9000000001': { pitEntryPct: 0.9, pitExitPct: null },
      '8000000000': { pitEntryPct: null, pitExitPct: 0.1 },
    });
    await startAndSettle();
    await fs.writeFile(
      path.join(userDataPath.value, 'pitLaneData.json'),
      JSON.stringify(
        {
          '8000000000': {
            extra: 'ignored',
            pitExitPct: 0.1,
            pitEntryPct: null,
          },
          '9000000001': { pitExitPct: null, pitEntryPct: 0.9 },
        },
        null,
        4
      )
    );
    await restart('3.0.0');
    expect(calibrationEvents()).toHaveLength(1);
  });

  it.each([
    [
      'entry changed',
      { ...tracks, '42': { ...tracks['42'], pitEntryPct: 0.97 } },
    ],
    [
      'exit changed to null',
      { ...tracks, '42': { ...tracks['42'], pitExitPct: null } },
    ],
    [
      'null entry learned',
      { ...tracks, '237': { ...tracks['237'], pitEntryPct: 0.1 } },
    ],
    [
      'track added',
      { ...tracks, '1000': { pitEntryPct: 0.9, pitExitPct: 0.1 } },
    ],
    [
      'only the road edges change',
      {
        ...tracks,
        '42': { ...tracks['42'], pitRoadEntryPct: 0.94, pitRoadExitPct: 0.1 },
      },
    ],
    ['track deleted', { '42': tracks['42'], '237': tracks['237'] }],
    ['map emptied', {}],
  ])('reports a changed map when %s', async (_description, changed) => {
    await writeCalibration(tracks);
    await startAndSettle();
    await writeCalibration(changed);
    await restart();
    const events = calibrationEvents();
    expect(events).toHaveLength(2);
    expect(events[1].properties?.data_hash).not.toBe(
      events[0].properties?.data_hash
    );
    expect(events[1].properties?.tracks).toEqual(changed);
  });

  it('treats an acknowledged A -> B -> A revert as a new submission', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    await writeCalibration(tracks);
    await startAndSettle();
    vi.setSystemTime(new Date('2026-01-02T00:00:00Z'));
    await writeCalibration({ '42': tracks['42'] });
    await restart();
    vi.setSystemTime(new Date('2026-01-03T00:00:00Z'));
    await writeCalibration(tracks);
    await restart();
    const events = calibrationEvents();
    expect(events).toHaveLength(3);
    expect(events[2].properties?.data_hash).toBe(
      events[0].properties?.data_hash
    );
    expect(events[2].uuid).not.toBe(events[0].uuid);
    expect(events[2].timestamp).toEqual(new Date('2026-01-03T00:00:00Z'));
  });

  it('restores A after an uncertain B delivery instead of skipping its older acknowledged hash', async () => {
    await writeCalibration(tracks);
    await startAndSettle();
    await writeCalibration({ '42': tracks['42'] });
    provider.captureConfirmed.mockRejectedValueOnce(
      new Error('Lost acknowledgment')
    );
    await restart();
    expect((await readCheckpoint()).pending).toBeDefined();
    await writeCalibration(tracks);
    provider.captureConfirmed.mockRejectedValueOnce(
      new Error('Lost restore acknowledgment')
    );
    await restart();
    expect((await readCheckpoint()).pending?.uuid).toBe(
      calibrationEvents()[2].uuid
    );
    await restart();
    const events = calibrationEvents();
    expect(events).toHaveLength(4);
    expect(events[2].properties?.data_hash).toBe(
      events[0].properties?.data_hash
    );
    expect(events[2].uuid).not.toBe(events[0].uuid);
    expect(events[2].uuid).not.toBe(events[1].uuid);
    expect(events[3].uuid).toBe(events[2].uuid);
    expect(events[3].timestamp).toEqual(events[2].timestamp);
    expect((await readCheckpoint()).pending).toBeUndefined();
  });

  it('resolves init while delivery is blocked and acknowledges only after background delivery settles', async () => {
    await writeCalibration(tracks);
    const delivery = Promise.withResolvers<undefined>();
    provider.captureConfirmed.mockReturnValueOnce(delivery.promise);
    const initialized = vi.fn();
    const startup = analytics.init('2.0.0', dashboard).then(initialized);
    await vi.waitFor(() =>
      expect(provider.captureConfirmed).toHaveBeenCalledOnce()
    );
    expect(initialized).toHaveBeenCalledOnce();
    const pending = await readCheckpoint();
    expect(pending.lastAcknowledgedHash).toBeNull();
    expect(pending.pending?.uuid).toBe(calibrationEvents()[0].uuid);
    delivery.resolve(undefined);
    await startup;
    await analytics.waitForCalibrationUpload();
    const acknowledged = await readCheckpoint();
    expect(acknowledged.lastAcknowledgedHash).toBe(
      calibrationEvents()[0].properties?.data_hash
    );
    expect(acknowledged.pending).toBeUndefined();
  });

  it('handles rejected background delivery after init resolves and preserves pending retry identity', async () => {
    await writeCalibration(tracks);
    const delivery = Promise.withResolvers<undefined>();
    provider.captureConfirmed.mockReturnValueOnce(delivery.promise);
    await expect(analytics.init('2.0.0', dashboard)).resolves.toBeUndefined();
    await vi.waitFor(() =>
      expect(provider.captureConfirmed).toHaveBeenCalledOnce()
    );
    const pending = await readCheckpoint();
    delivery.reject(new Error('Background HTTP failed'));
    await expect(analytics.waitForCalibrationUpload()).resolves.toBeUndefined();
    expect(provider.capture).toHaveBeenCalledExactlyOnceWith({
      event: 'app_started',
    });
    expect(await readCheckpoint()).toEqual(pending);
    expect(loggerStub.warn).toHaveBeenCalledWith(
      '[Analytics] Could not publish pit lane calibration'
    );
  });

  it('retries failed delivery across restarts with exactly the same UUID and timestamp', async () => {
    await writeCalibration(tracks);
    provider.captureConfirmed.mockRejectedValueOnce(new Error('HTTP failed'));
    await startAndSettle();
    expect((await readCheckpoint()).lastAcknowledgedHash).toBeNull();
    await restart('3.0.0');
    const [first, retry] = calibrationEvents();
    expect(retry.uuid).toBe(first.uuid);
    expect(retry.timestamp).toEqual(first.timestamp);
    expect(retry.properties?.data_hash).toBe(first.properties?.data_hash);
    expect((await readCheckpoint()).pending).toBeUndefined();
  });

  it('uses a new identity if calibration changes while an earlier delivery is pending', async () => {
    await writeCalibration(tracks);
    provider.captureConfirmed.mockRejectedValueOnce(new Error('HTTP failed'));
    await startAndSettle();
    await writeCalibration({ '42': tracks['42'] });
    await restart();
    expect(calibrationEvents()[1].uuid).not.toBe(calibrationEvents()[0].uuid);
  });

  it('scopes acknowledged hashes to the installation distinct ID', async () => {
    await writeCalibration(tracks);
    await startAndSettle();
    vi.mocked(readData).mockReturnValue('another-installation');
    await restart();
    const events = calibrationEvents();
    expect(events).toHaveLength(2);
    expect(events[1].distinctId).toBe('another-installation');
    expect(events[1].uuid).not.toBe(events[0].uuid);
    expect(events[1].properties?.data_hash).toBe(
      events[0].properties?.data_hash
    );
  });

  it('does not send if the pending checkpoint cannot be persisted', async () => {
    await writeCalibration(tracks);
    const original = await fs.readFile(
      path.join(userDataPath.value, 'pitLaneData.json'),
      'utf8'
    );
    vi.spyOn(fs, 'rename').mockRejectedValueOnce(
      new Error('/Users/private write failed')
    );
    await startAndSettle();
    expect(calibrationEvents()).toEqual([]);
    expect(await fs.readdir(userDataPath.value)).toEqual(['pitLaneData.json']);
    expect(
      await fs.readFile(
        path.join(userDataPath.value, 'pitLaneData.json'),
        'utf8'
      )
    ).toBe(original);
    expect(loggerStub.warn).toHaveBeenCalledWith(
      '[Analytics] Could not save pit lane delivery checkpoint'
    );
    await restart();
    expect(calibrationEvents()).toHaveLength(1);
  });

  it('retains pending retry identity when saving the acknowledged hash fails', async () => {
    await writeCalibration(tracks);
    const rename = fs.rename;
    vi.spyOn(fs, 'rename')
      .mockImplementationOnce(rename)
      .mockRejectedValueOnce(new Error('Acknowledged checkpoint write failed'));
    await startAndSettle();
    const pending = await readCheckpoint();
    expect(pending.lastAcknowledgedHash).toBeNull();
    expect(pending.pending?.uuid).toBe(calibrationEvents()[0].uuid);
    await restart();
    const [first, retry] = calibrationEvents();
    expect(retry.uuid).toBe(first.uuid);
    expect(retry.timestamp).toEqual(first.timestamp);
    expect((await readCheckpoint()).lastAcknowledgedHash).toBe(
      first.properties?.data_hash
    );
    expect((await readCheckpoint()).pending).toBeUndefined();
  });

  it.each([
    '{',
    '[]',
    ' '.repeat(4097),
    '{"version":1,"distinctId":"test-installation","lastAcknowledgedHash":"invalid"}',
  ])(
    'does not send or replace malformed/oversized checkpoint metadata %#',
    async (metadata) => {
      await writeCalibration(tracks);
      await fs.writeFile(checkpointPath(), metadata);
      await startAndSettle();
      expect(calibrationEvents()).toEqual([]);
      expect(await fs.readFile(checkpointPath(), 'utf8')).toBe(metadata);
      expect(loggerStub.warn).toHaveBeenCalledWith(
        '[Analytics] Could not read pit lane delivery checkpoint'
      );
    }
  );

  it('does not send when checkpoint metadata cannot be read', async () => {
    await writeCalibration(tracks);
    await fs.mkdir(checkpointPath());
    await expect(startAndSettle()).resolves.toBeUndefined();
    expect(calibrationEvents()).toEqual([]);
    expect(loggerStub.warn).toHaveBeenCalledWith(
      '[Analytics] Could not read pit lane delivery checkpoint'
    );
  });

  it('does not fail startup when the calibration event provider throws', async () => {
    await writeCalibration(tracks);
    provider.captureConfirmed.mockRejectedValueOnce(
      new Error('Provider failed')
    );
    await expect(startAndSettle()).resolves.toBeUndefined();
    expect(provider.capture).toHaveBeenCalledWith({ event: 'app_started' });
    expect(loggerStub.warn).toHaveBeenCalledWith(
      '[Analytics] Could not publish pit lane calibration'
    );
  });
});

describe('Analytics simulator usage', () => {
  let provider: ReturnType<typeof makeProvider>;
  /** The usage store's monotonic clock, moved by hand. */
  let clock: number;
  const identified = () => provider.identify.mock.calls[0]?.[0].properties;
  const usageFile = () => path.join(userDataPath.value, 'simulator-usage.json');
  const writeUsage = (value: unknown) =>
    fs.writeFile(usageFile(), JSON.stringify(value));
  const storedUsage = async () => {
    await getSimulatorUsageStore().flush();
    return JSON.parse(await fs.readFile(usageFile(), 'utf8'));
  };
  const usageFileExists = async () => {
    await getSimulatorUsageStore().flush();
    return fs.access(usageFile()).then(
      () => true,
      () => false
    );
  };

  const start = async (analytics: Analytics): Promise<void> => {
    await analytics.init('2.0.0', { widgets: [] });
    await analytics.waitForStartupIdentify();
    await analytics.waitForCalibrationUpload();
    await analytics.waitForRadarPoleSideUpload();
  };
  /** Analytics for a sim that shows the track, so a connection counts. */
  const watchingAnalytics = (): Analytics => {
    const analytics = new Analytics(provider);
    analytics.setWatchingTrack(true);
    return analytics;
  };

  beforeEach(async () => {
    userDataPath.value = await fs.mkdtemp(
      path.join(os.tmpdir(), 'irdashies-simulators-')
    );
    vi.mocked(readData).mockReturnValue('test-installation');
    vi.mocked(getAnalyticsOptOut).mockReturnValue(false);
    loggerStub.warn.mockClear();
    provider = makeProvider();
    clock = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
  });

  afterEach(async () => {
    getSimulatorUsageStore().setConnected(undefined);
    await getSimulatorUsageStore().flush();
    vi.restoreAllMocks();
    vi.mocked(readData).mockReset();
    vi.mocked(getAnalyticsOptOut).mockReturnValue(true);
    await fs.rm(userDataPath.value, { recursive: true, force: true });
  });

  it('counts a simulator only while it shows the track', async () => {
    const analytics = new Analytics(provider);
    analytics.setConnectedSimulator('lmu');
    // At its menus: connected, not counted.
    clock += 5000;
    analytics.setWatchingTrack(true);
    clock += 7000;
    // The garage, or out of a session.
    analytics.setWatchingTrack(false);
    clock += 4000;
    analytics.setWatchingTrack(true);
    clock += 3000;
    analytics.setConnectedSimulator(undefined);
    clock += 2000;
    analytics.setWatchingTrack(false);
    expect(await storedUsage()).toEqual({
      lmu: { first: 1, last: 2, ms: 10_000 },
    });
  });

  it('counts nothing for a simulator that never showed the track', async () => {
    const analytics = new Analytics(provider);
    analytics.setConnectedSimulator('iracing');
    clock += 60_000;
    analytics.setConnectedSimulator(undefined);
    await getSimulatorUsageStore().ready();
    expect(getSimulatorUsageStore().takeForReport()).toEqual({});
  });

  it('counts nothing shown without a connected simulator, such as a recorded replay', async () => {
    const analytics = new Analytics(provider);
    analytics.setWatchingTrack(true);
    clock += 60_000;
    analytics.setWatchingTrack(false);
    await getSimulatorUsageStore().ready();
    expect(getSimulatorUsageStore().takeForReport()).toEqual({});
  });

  it('stores a connection for the next launch instead of sending it', async () => {
    const analytics = watchingAnalytics();
    analytics.setConnectedSimulator('lmu');
    clock += 5000;
    analytics.setConnectedSimulator(undefined);
    expect(provider.capture).not.toHaveBeenCalled();
    expect(provider.identify).not.toHaveBeenCalled();
    expect(await storedUsage()).toEqual({
      lmu: { first: 1, last: 1, ms: 5000 },
    });
  });

  it('sends the simulators used and for how long with the startup identify, then clears them', async () => {
    await writeUsage({
      iracing: { first: 1, last: 1, ms: 5_400_000 },
      lmu: { first: 2, last: 2, ms: 90_400 },
    });
    await start(watchingAnalytics());
    expect(provider.identify).toHaveBeenCalledExactlyOnceWith({
      distinctId: 'test-installation',
      disableGeoip: false,
      properties: expect.objectContaining({
        version: '2.0.0',
        dashboard: { widgets: [] },
        last_simulator: 'lmu',
        used_iracing: true,
        used_lmu: true,
        iracing_connected_minutes: 90,
        // 1 min 30.4 s, rounded up.
        lmu_connected_minutes: 2,
        $set_once: { first_simulator: 'iracing' },
      }),
    });
    expect(await storedUsage()).toEqual({});
  });

  it('identifies as before, and creates no file, when no simulator was used', async () => {
    await start(watchingAnalytics());
    const properties = identified();
    expect(properties).toMatchObject({ version: '2.0.0' });
    expect(properties).not.toHaveProperty('last_simulator');
    expect(properties).not.toHaveProperty('$set_once');
    expect(await usageFileExists()).toBe(false);
  });

  it('sends app_started and the other reports without waiting for the simulators used', async () => {
    const store = getSimulatorUsageStore();
    const loaded = Promise.withResolvers<boolean>();
    vi.spyOn(store, 'ready').mockReturnValueOnce(loaded.promise);
    const analytics = watchingAnalytics();
    await analytics.init('2.0.0', { widgets: [] });
    await analytics.waitForCalibrationUpload();
    await analytics.waitForRadarPoleSideUpload();
    expect(provider.capture).toHaveBeenCalledWith({ event: 'app_started' });
    expect(provider.identify).not.toHaveBeenCalled();

    loaded.resolve(true);
    await analytics.waitForStartupIdentify();
    expect(provider.identify).toHaveBeenCalledOnce();
  });

  it('sends a simulator already running at startup as the latest, and keeps counting it', async () => {
    // Its bridge reports it before the file has been read.
    await writeUsage({
      iracing: { first: 1, last: 9, ms: 60_000 },
      lmu: { first: 2, last: 8, ms: 30_000 },
    });
    const analytics = watchingAnalytics();
    analytics.setConnectedSimulator('lmu');
    await start(analytics);
    expect(identified()).toMatchObject({
      last_simulator: 'lmu',
      used_iracing: true,
      used_lmu: true,
      iracing_connected_minutes: 1,
      lmu_connected_minutes: 1,
      $set_once: { first_simulator: 'iracing' },
    });
    // Still connected: LMU stays, to carry the rest of this connection.
    expect(await storedUsage()).toEqual({
      lmu: { first: 1, last: 1, ms: 0 },
    });
  });

  it('names the simulator connected first, even when another connected in between', async () => {
    const analytics = watchingAnalytics();
    analytics.setConnectedSimulator('iracing');
    analytics.setConnectedSimulator('lmu');
    analytics.setConnectedSimulator('iracing');
    analytics.setConnectedSimulator(undefined);
    await start(analytics);
    expect(identified()).toMatchObject({
      last_simulator: 'iracing',
      $set_once: { first_simulator: 'iracing' },
    });
  });

  it('keeps a connect after the report for the next launch', async () => {
    const analytics = watchingAnalytics();
    await start(analytics);
    expect(identified()).not.toHaveProperty('last_simulator');
    analytics.setConnectedSimulator('iracing');
    clock += 2000;
    analytics.setConnectedSimulator(undefined);

    provider.identify.mockClear();
    await start(watchingAnalytics());
    expect(identified()).toMatchObject({
      last_simulator: 'iracing',
      iracing_connected_minutes: 1,
    });
  });

  it('keeps the list for a later launch while it cannot be read', async () => {
    const analytics = watchingAnalytics();
    analytics.setConnectedSimulator('lmu');
    analytics.setConnectedSimulator(undefined);
    vi.spyOn(getSimulatorUsageStore(), 'ready').mockResolvedValueOnce(false);
    await start(analytics);
    expect(identified()).not.toHaveProperty('used_lmu');

    provider.identify.mockClear();
    await start(watchingAnalytics());
    expect(identified()).toMatchObject({ used_lmu: true });
  });

  it('stops the clock and deletes what was noted when the player opts out mid-connection', async () => {
    await writeUsage({ iracing: { first: 1, last: 1, ms: 60_000 } });
    const analytics = watchingAnalytics();
    analytics.setConnectedSimulator('lmu');
    clock += 5000;
    expect(Object.keys(await storedUsage()).sort()).toEqual(['iracing', 'lmu']);

    vi.mocked(getAnalyticsOptOut).mockReturnValue(true);
    await analytics.setOptOut(true);
    expect(await usageFileExists()).toBe(false);
    // Nothing is noted while opted out, and the running connection's clock
    // has stopped.
    clock += 60_000;
    analytics.setConnectedSimulator('iracing');
    analytics.setConnectedSimulator(undefined);
    expect(await usageFileExists()).toBe(false);
    await start(analytics);
    expect(identified()).not.toHaveProperty('used_lmu');
    expect(identified()).not.toHaveProperty('used_iracing');
  });

  it('starts counting from the opt-in a simulator connected while opted out', async () => {
    const analytics = watchingAnalytics();
    analytics.setConnectedSimulator('lmu');
    clock += 5000;
    vi.mocked(getAnalyticsOptOut).mockReturnValue(true);
    await analytics.setOptOut(true);
    clock += 60_000;

    vi.mocked(getAnalyticsOptOut).mockReturnValue(false);
    await analytics.setOptOut(false);
    clock += 3000;
    await start(analytics);
    // 3 s from the opt-in; counting the 65 s before it would make 2.
    expect(identified()).toMatchObject({
      used_lmu: true,
      lmu_connected_minutes: 1,
    });
  });

  it('deletes what was noted when it starts opted out', async () => {
    await writeUsage({ lmu: { first: 1, last: 1, ms: 60_000 } });
    vi.mocked(getAnalyticsOptOut).mockReturnValue(true);
    expect(new Analytics().isInitialized()).toBe(false);
    await vi.waitFor(async () => expect(await usageFileExists()).toBe(false));
  });

  it('stores nothing without a provider', async () => {
    vi.stubGlobal('POSTHOG_KEY', '');
    const analytics = new Analytics();
    analytics.setWatchingTrack(true);
    analytics.setConnectedSimulator('iracing');
    await getSimulatorUsageStore().ready();
    expect(getSimulatorUsageStore().takeForReport()).toEqual({});
  });
});
