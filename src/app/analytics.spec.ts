import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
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
import { getAnalyticsOptOut } from './storage/analytics';
import { readData, writeData } from './storage/storage';
import { app, screen } from 'electron';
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
    expect(
      withSimulatorOnException(exception, 'lmu', '3.3.0').properties?.version
    ).toBe('3.3.0');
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

  it('keys on the first 30 characters â€” messages sharing that prefix collide', () => {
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

  it('keeps local pit lane markers out of product analytics', async () => {
    await fs.writeFile(
      path.join(userDataPath.value, 'pitLaneData.json'),
      JSON.stringify({
        42: { pitEntryPct: 0.98, pitExitPct: 0.02 },
      })
    );
    await start(new Analytics(provider));
    expect(provider.capture).toHaveBeenCalledExactlyOnceWith({
      event: 'app_started',
    });
    expect(provider.captureConfirmed).not.toHaveBeenCalled();
    expect(JSON.stringify(provider.identify.mock.calls)).not.toContain(
      'pitEntryPct'
    );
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
