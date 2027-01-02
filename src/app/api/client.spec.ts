import { expect, it, vi, beforeEach, afterEach } from 'vitest';
import type { PitTransitSample } from '@irdashies/types';
import { safeStorage } from 'electron';
import { tmpdir } from 'node:os';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  cachedExecutableDigest,
  createApiClient,
  config,
  encodeSummary,
  encryptedVault,
  startSummarySync,
  syncSummary,
} from './client';
import { ApiAccessDenied, Installation } from './installation';
import { getPitStopModelStore } from '../storage/pitStopModel';
import { readPitLaneMarkers } from './pitLaneMarkers';
vi.mock('./pitLaneMarkers', () => ({ readPitLaneMarkers: vi.fn() }));
import logger from '../logger';
import { getAnalyticsOptOut, getPitTimingSharing } from '../storage/analytics';
vi.mock('../logger', () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock('electron', () => ({
  app: { isPackaged: false, getPath: () => '.' },
  safeStorage: {
    isAsyncEncryptionAvailable: vi.fn(async () => true),
    getSelectedStorageBackend: () => 'os',
    encryptStringAsync: vi.fn(async (s: string) =>
      Buffer.from(s.split('').reverse().join(''))
    ),
    decryptStringAsync: async (b: Buffer) => ({
      result: b.toString().split('').reverse().join(''),
    }),
  },
}));
vi.mock('../storage/analytics', () => ({
  getAnalyticsOptOut: vi.fn(() => false),
  getPitTimingSharing: vi.fn(async () => true),
  onAnalyticsOptOutChanged: () => vi.fn(),
  onPitTimingSharingChanged: () => vi.fn(),
}));
const client = new Installation(
  { base: 'https://example.test', release: 'local', publishableKey: 'public' },
  { load: async () => undefined, save: async () => undefined }
);
const sync = vi.spyOn(client, 'sync').mockResolvedValue();
beforeEach(async () => {
  await getPitStopModelStore().load();
  sync.mockClear();
  vi.mocked(readPitLaneMarkers).mockReset().mockResolvedValue({});
  vi.mocked(getAnalyticsOptOut).mockReturnValue(false);
  vi.mocked(getPitTimingSharing).mockResolvedValue(true);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});
it('retries a failed executable read and caches the successful digest', async () => {
  const read = vi
    .fn()
    .mockRejectedValueOnce(Error('locked'))
    .mockResolvedValue('digest');
  const digest = cachedExecutableDigest(read);
  await expect(digest()).rejects.toThrow('locked');
  expect(await digest()).toBe('digest');
  expect(await digest()).toBe('digest');
  expect(read).toHaveBeenCalledTimes(2);
});
it('retries an offline withdrawal without restarting and stops retrying on quit', async () => {
  vi.useFakeTimers();
  vi.mocked(getAnalyticsOptOut).mockReturnValue(true);
  sync
    .mockRejectedValueOnce(Error('offline'))
    .mockRejectedValueOnce(Error('offline'));
  const { stop } = startSummarySync(client);
  await vi.advanceTimersByTimeAsync(5 * 60_000);
  expect(sync.mock.calls.map(([body]) => body)).toEqual([undefined, undefined]);
  await stop();
  expect(vi.getTimerCount()).toBe(0);
});
it('backs off a denied withdrawal and recovers without restarting', async () => {
  vi.useFakeTimers();
  vi.mocked(getAnalyticsOptOut).mockReturnValue(true);
  sync
    .mockRejectedValueOnce(new ApiAccessDenied(400))
    .mockRejectedValueOnce(new ApiAccessDenied(403));
  const { stop } = startSummarySync(client);
  await vi.advanceTimersByTimeAsync(10 * 60_000);
  expect(sync).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(5 * 60_000);
  expect(sync.mock.calls.map(([body]) => body)).toEqual([
    undefined,
    undefined,
    undefined,
  ]);
  expect(vi.getTimerCount()).toBe(0);
  expect(logger.error).toHaveBeenCalledWith(
    expect.stringContaining('withdrawal remains unconfirmed')
  );
  await stop();
});
it.each(['', 'sb_secret_test', 'sb_publishable_', 'sb_publishable_test '])(
  'rejects invalid packaged API keys (%s)',
  async (key) => {
    vi.stubGlobal('IRDASHIES_API_PUBLISHABLE_KEY', key);
    try {
      expect(await config(true)).toBeUndefined();
      expect(logger.warn).toHaveBeenCalledWith(
        'Pit timing downloads and sharing disabled. This build was packaged without a valid IRDASHIES_API_PUBLISHABLE_KEY.'
      );
    } finally {
      vi.unstubAllGlobals();
    }
  }
);
it('uses the public API for production without a project setting', async () => {
  vi.stubGlobal('IRDASHIES_API_PUBLISHABLE_KEY', 'sb_publishable_test');
  try {
    expect(await config(true)).toMatchObject({
      mode: 'production',
      base: 'https://api.irdashies.com',
      publishableKey: 'sb_publishable_test',
    });
  } finally {
    vi.unstubAllGlobals();
  }
});
it('uses only a configured developer key for live reads and keeps replays offline', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'api-dev-'));
  const file = join(folder, '.env.api.local');
  const id = 'cbfc599b-64e2-47d4-9fc4-b349692872ab';
  const key = { kty: 'EC', crv: 'P-256', x: 'x', y: 'y', d: 'private' };
  vi.stubEnv('IRDASHIES_API_MODE', undefined);
  try {
    expect(await config(false, file)).toBeUndefined();
    await writeFile(
      file,
      'IRDASHIES_DEV_ID=' + id + '\nIRDASHIES_DEV_KEY=invalid'
    );
    expect(await config(false, file)).toBeUndefined();
    await writeFile(
      file,
      'IRDASHIES_DEV_ID=' +
        id +
        '\nIRDASHIES_DEV_KEY=' +
        Buffer.from(JSON.stringify(key)).toString('base64url')
    );
    const options = await config(false, file);
    expect(options).toMatchObject({
      mode: 'developer',
      base: 'https://api.irdashies.com',
      developer: { id, canWrite: false },
    });
    expect(await options?.developer?.loadKey()).toEqual(key);
    await writeFile(file, '\nIRDASHIES_DEV_WRITE=1\n', { flag: 'a' });
    expect((await config(false, file))?.developer?.canWrite).toBe(true);
    for (const mode of ['production', 'staging', 'off']) {
      vi.stubEnv('IRDASHIES_API_MODE', mode);
      expect(await config(false, file)).toBeUndefined();
    }
    vi.stubEnv('IRDASHIES_API_MODE', 'local');
    vi.stubEnv('IRDASHIES_DEV_PUBLISHABLE_KEY', 'test');
    expect((await config(false, file))?.base).toBe('http://127.0.0.1:54321');
    vi.stubEnv('IRDASHIES_API_MODE', 'developer');
    vi.stubEnv('IRDASHIES_TELEMETRY_REPLAY', '1');
    expect(await config(false, file)).toBeUndefined();
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
it('refuses plaintext storage and never replaces an unreadable credential', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'installation-'));
  try {
    const file = join(folder, 'session');
    const vault = encryptedVault(file);
    const session = {
      access: 'accesssecret',
      refresh: 'refreshsecret',
      privateKey: { kty: 'EC' },
      expires: 1,
    };
    await vault.save(session);
    expect(await readFile(file, 'utf8')).not.toContain(session.refresh);
    expect(await vault.load()).toEqual(session);
    vi.mocked(safeStorage.isAsyncEncryptionAvailable).mockResolvedValueOnce(
      false
    );
    await expect(vault.load()).rejects.toThrow();
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
it('drains refresh writes to the API vault and skips queued downloads on quit', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'api-quit-'));
  const saving = Promise.withResolvers<undefined>();
  const resume = Promise.withResolvers<undefined>();
  try {
    vi.stubEnv('IRDASHIES_API_MODE', 'local');
    vi.stubEnv('IRDASHIES_DEV_PUBLISHABLE_KEY', 'test');
    const vault = encryptedVault(join(folder, 'api-local-127.0.0.1.bin'));
    await vault.save({
      privateKey: { kty: 'EC' },
      access: 'expired',
      refresh: 'old',
      expires: 0,
    });
    const request = vi.fn().mockResolvedValueOnce(
      Response.json({
        access_token: 'fresh',
        refresh_token: 'rotated',
        expires_in: 3600,
      })
    );
    vi.stubGlobal('fetch', request);
    vi.mocked(safeStorage.encryptStringAsync).mockImplementationOnce(
      async (s) => {
        saving.resolve(undefined);
        await resume.promise;
        return Buffer.from(s.split('').reverse().join(''));
      }
    );
    const api = await createApiClient(folder);
    if (!api) throw Error('Expected a local API client');
    expect(api.watchSessions).toBeUndefined();
    const downloads = Promise.allSettled([api.download(), api.download()]);
    await saving.promise;
    const finished = vi.fn();
    const stopped = api.stop().then(finished);
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(finished).not.toHaveBeenCalled();
    resume.resolve(undefined);
    await stopped;
    expect((await vault.load())?.refresh).toBe('rotated');
    expect(await downloads).toMatchObject([
      { status: 'rejected', reason: { name: 'AbortError' } },
      { status: 'rejected', reason: { name: 'AbortError' } },
    ]);
    expect(request).toHaveBeenCalledTimes(1);
  } finally {
    resume.resolve(undefined);
    vi.unstubAllGlobals();
    await rm(folder, { recursive: true, force: true });
  }
});
const markers = {
  '127': { pitEntryPct: 0.98, pitExitPct: 0.03, pitRoadEntryPct: 0.99 },
};

function watchSessions() {
  vi.useFakeTimers();
  const offConnection = vi.fn();
  const offReplay = vi.fn();
  const { watchSessions: watch, stop } = startSummarySync(client);
  const connection = vi
    .fn<Parameters<typeof watch>[0]>()
    .mockReturnValue(offConnection);
  const watchReplayFile = vi
    .fn<Parameters<typeof watch>[1]['watchReplayFile']>()
    .mockReturnValue(offReplay);
  watch(connection, { watchReplayFile });
  return {
    connected: connection.mock.calls[0][0],
    replay: watchReplayFile.mock.calls[0][0],
    offConnection,
    offReplay,
    stop,
  };
}

it('checks once after 30 seconds disconnected and never on an hourly schedule', async () => {
  const { connected, stop } = watchSessions();
  connected('iracing');
  await vi.advanceTimersByTimeAsync(3 * 60 * 60_000);
  expect(sync).toHaveBeenCalledOnce();
  vi.mocked(readPitLaneMarkers).mockResolvedValue(markers);
  connected(undefined);
  await vi.advanceTimersByTimeAsync(29_999);
  expect(sync).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(1);
  expect(JSON.parse(sync.mock.calls[1][0] ?? '').markers).toEqual(markers);
  await vi.advanceTimersByTimeAsync(24 * 60 * 60_000);
  expect(sync).toHaveBeenCalledTimes(2);
  await stop();
});

it('cancels a brief dropout, ignores replay files, syncs LMU, and unsubscribes on quit', async () => {
  const { connected, replay, offConnection, offReplay, stop } = watchSessions();
  connected('iracing');
  connected(undefined);
  await vi.advanceTimersByTimeAsync(20_000);
  connected('iracing');
  await vi.advanceTimersByTimeAsync(30_000);
  replay(true);
  replay(false);
  connected(undefined);
  replay(true);
  connected('iracing');
  connected(undefined);
  replay(false);
  await vi.advanceTimersByTimeAsync(30_000);
  expect(sync).toHaveBeenCalledOnce();
  connected('lmu');
  connected(undefined);
  await vi.advanceTimersByTimeAsync(30_000);
  expect(sync).toHaveBeenCalledTimes(2);
  connected('iracing');
  connected(undefined);
  await stop();
  expect(offConnection).toHaveBeenCalledOnce();
  expect(offReplay).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

it('checks the current sharing preference when the disconnect delay expires', async () => {
  const { connected, stop } = watchSessions();
  vi.mocked(readPitLaneMarkers).mockResolvedValue(markers);
  connected('iracing');
  await vi.advanceTimersByTimeAsync(0);
  connected(undefined);
  vi.mocked(getPitTimingSharing).mockResolvedValue(false);
  await vi.advanceTimersByTimeAsync(30_000);
  expect(readPitLaneMarkers).toHaveBeenCalledOnce();
  expect(sync.mock.calls.map(([body]) => body)).toEqual([
    expect.any(String),
    undefined,
  ]);
  await stop();
});

it('rechecks sharing before retrying a denied upload', async () => {
  vi.useFakeTimers();
  vi.mocked(readPitLaneMarkers).mockResolvedValue(markers);
  sync.mockRejectedValueOnce(new ApiAccessDenied(403));
  const { stop } = startSummarySync(client);
  await vi.advanceTimersByTimeAsync(0);
  vi.mocked(getAnalyticsOptOut).mockReturnValue(true);
  await vi.advanceTimersByTimeAsync(5 * 60_000);
  await stop();
  expect(sync.mock.calls.map(([body]) => body)).toEqual([
    expect.any(String),
    undefined,
  ]);
  expect(readPitLaneMarkers).toHaveBeenCalledOnce();
});
it('preserves the whole snapshot on model failure but still honours opt-out', async () => {
  const read = vi
    .spyOn(getPitStopModelStore(), 'readForSharing')
    .mockRejectedValue(Error('locked'));
  try {
    await expect(syncSummary(client)).rejects.toThrow('locked');
    vi.mocked(readPitLaneMarkers).mockResolvedValue(markers);
    await expect(syncSummary(client)).rejects.toThrow('locked');
    expect(sync).not.toHaveBeenCalled();
    vi.mocked(getPitTimingSharing).mockResolvedValue(false);
    await syncSummary(client);
    expect(sync.mock.calls.map(([body]) => body)).toEqual([undefined]);
  } finally {
    read.mockRestore();
  }
});
it('skips rows independently and charges commas only between accepted rows', () => {
  const row = { seconds: 12, count: 3 };
  const race = { ...row, race: 'a'.repeat(64), key: '1:5:724' };
  const expected = JSON.stringify({
    schema: 2,
    timings: { '1:5:724': row },
    observations: [race],
  });
  const large = 'x'.repeat(256);
  expect(
    encodeSummary(
      { [large]: row, '1:5:724': row },
      [{ ...race, key: large }, race],
      {},
      Buffer.byteLength(expected)
    )
  ).toBe(expected);
  const markerOnly = JSON.stringify({ schema: 2, timings: {}, markers });
  expect(
    encodeSummary(
      {},
      [],
      {
        '1': { ...markers['127'], pitEntryPct: 0.123456789 },
        ...markers,
      },
      Buffer.byteLength(markerOnly)
    )
  ).toBe(markerOnly);
});
it('includes markers without any race history and withdraws a cleared calibration', async () => {
  vi.mocked(readPitLaneMarkers).mockResolvedValueOnce(markers);
  await syncSummary(client);
  expect(JSON.parse(sync.mock.calls[0][0] ?? '')).toEqual({
    schema: 2,
    timings: {},
    markers,
  });
  await syncSummary(client);
  expect(sync.mock.calls[1][0]).toBeUndefined();
});
it('never reads markers with sharing disabled and checks consent after reading', async () => {
  vi.mocked(getPitTimingSharing).mockResolvedValueOnce(false);
  await syncSummary(client);
  expect(readPitLaneMarkers).not.toHaveBeenCalled();
  vi.mocked(readPitLaneMarkers).mockImplementationOnce(async () => {
    vi.mocked(getAnalyticsOptOut).mockReturnValue(true);
    return markers;
  });
  await syncSummary(client);
  await syncSummary(client);
  expect(readPitLaneMarkers).toHaveBeenCalledOnce();
  expect(sync.mock.calls.map(([body]) => body)).toEqual([
    undefined,
    undefined,
    undefined,
  ]);
});
it('waits for a readable sharing preference before syncing', async () => {
  vi.useFakeTimers();
  vi.mocked(getPitTimingSharing)
    .mockRejectedValueOnce(Error('unreadable config'))
    .mockResolvedValueOnce(false);
  const { stop } = startSummarySync(client);
  await vi.advanceTimersByTimeAsync(0);
  expect(sync).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(5 * 60_000);
  await stop();
  expect(readPitLaneMarkers).not.toHaveBeenCalled();
  expect(sync.mock.calls.map(([body]) => body)).toEqual([undefined]);
});
it('retries a failed marker read without withdrawing the previous snapshot', async () => {
  vi.useFakeTimers();
  vi.mocked(readPitLaneMarkers)
    .mockRejectedValueOnce(Error('read failed'))
    .mockResolvedValueOnce(markers);
  const { stop } = startSummarySync(client);
  await vi.advanceTimersByTimeAsync(5 * 60_000);
  await stop();
  expect(sync).toHaveBeenCalledOnce();
  expect(JSON.parse(sync.mock.calls[0][0] ?? '').markers).toEqual(markers);
});
it('only sends official player service summaries and rechecks opt-outs', async () => {
  const { getPitStopModelStore } = await import('../storage/pitStopModel');
  const store = getPitStopModelStore();
  const original = store.read();
  vi.spyOn(store, 'read').mockReturnValue({
    ...original,
    service: {
      'imsa:173': ['Race', 'Open Qualify', 'Practice', undefined].map(
        (sessionType) => ({
          sessionType,
          at: 123,
          raceKind: 'official',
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
        })
      ),
    },
  });
  await syncSummary(client);
  expect(JSON.parse(sync.mock.calls[0][0] ?? '')).toEqual({
    schema: 2,
    timings: {
      'fuel10:imsa:173': { seconds: 4, count: 1 },
      'overhead:imsa:173': { seconds: 2, count: 1 },
    },
  });
  const many = Object.fromEntries(
    Array.from({ length: 2000 }, (_, i) => [i + 1, markers['127']])
  );
  vi.mocked(readPitLaneMarkers).mockResolvedValue(many);
  await syncSummary(client);
  const body = sync.mock.calls[1][0] ?? '';
  expect(Buffer.byteLength(body)).toBeLessThanOrEqual(65536);
  expect(JSON.parse(body).timings).toEqual(
    JSON.parse(sync.mock.calls[0][0] ?? '').timings
  );
  expect(JSON.parse(body).markers['1']).toEqual(markers['127']);
  expect(JSON.parse(body).markers['2000']).toBeUndefined();
  vi.mocked(getAnalyticsOptOut).mockReturnValue(true);
  expect(await sync.mock.calls[1][1]()).toBe(false);
  await syncSummary(client);
  expect(sync.mock.calls[2][0]).toBeUndefined();
});
it('sends only an aggregated spectator report', async () => {
  const { getPitStopModelStore } = await import('../storage/pitStopModel');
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
  await syncSummary(client);
  expect(JSON.parse(sync.mock.calls[0][0] ?? '')).toEqual({
    schema: 2,
    timings: {},
    observations: [
      {
        race: expect.stringMatching(/^[a-f0-9]{24}$/),
        key: '127:5:724',
        seconds: 23,
        count: 3,
      },
    ],
  });
});
const playerTransit: PitTransitSample = {
  source: 'player',
  raceKind: 'official',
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
};

it.each(['player', 'spectator', 'mixed'])(
  'bounds large %s reports without dropping an entire source',
  async (source) => {
    const { getPitStopModelStore, MAX_KEYS } =
      await import('../storage/pitStopModel');
    const store = getPitStopModelStore();
    const transit: Record<string, PitTransitSample[]> = {};
    for (let trackId = 1; trackId <= MAX_KEYS; trackId++) {
      const rows: PitTransitSample[] = [];
      if (source !== 'spectator')
        rows.push({
          ...playerTransit,
          trackId,
          approachSeconds: 1,
          mergeSeconds: 2,
        });
      if (source !== 'player')
        for (let carIdx = 1; carIdx <= 3; carIdx++) {
          rows.push({
            ...playerTransit,
            trackId,
            source: 'opponent',
            observation: {
              subSessionId: trackId,
              sessionNum: 1,
              carIdx,
              lap: 2,
            },
          });
        }
      transit[trackId + ':3'] = rows;
    }
    vi.spyOn(store, 'read').mockReturnValue({
      ...store.read(),
      service: {},
      transit,
    });
    await syncSummary(client);
    const body = sync.mock.calls[0][0] ?? '';
    expect(Buffer.byteLength(body)).toBeLessThanOrEqual(64 * 1024);
    const report = JSON.parse(body);
    expect(report.schema).toBe(2);
    if (source !== 'spectator')
      expect(report.timings['1:5:724']).toEqual({ seconds: 23, count: 1 });
    if (source !== 'player')
      expect(report.observations[0]).toMatchObject({ seconds: 23, count: 3 });
    // Stable selection preserves digest deduplication on restart.
    await syncSummary(client);
    expect(sync.mock.calls[1][0]).toBe(body);
  }
);

it('keeps unlabelled and AI samples local', async () => {
  const { getPitStopModelStore } = await import('../storage/pitStopModel');
  const store = getPitStopModelStore();
  vi.spyOn(store, 'read').mockReturnValue({
    ...store.read(),
    transit: {
      example: [{ ...playerTransit }],
    },
  });
  await syncSummary(client);
  expect(JSON.parse(sync.mock.calls[0][0] ?? '')).toEqual({
    schema: 2,
    timings: { '127:5:724': { seconds: 23, count: 1 } },
  });
  for (const raceKind of [undefined, 'ai'] as const) {
    store.read().transit.example[0].raceKind = raceKind;
    await syncSummary(client);
    expect(sync.mock.calls.at(-1)?.[0]).toBeUndefined();
  }
});

it('bounds consumption-only submissions and honours the same opt-out before reading them', async () => {
  const consumption = Object.fromEntries(
    Array.from({ length: 1000 }, (_, i) => [
      'fuel:lmu:' + String(i).padStart(24, '0'),
      3.2,
    ])
  );
  const body = encodeSummary({}, [], {}, 65536, consumption) ?? '';
  expect(Buffer.byteLength(body)).toBeLessThan(65536);
  expect(Object.keys(JSON.parse(body).consumption).length).toBeGreaterThan(0);
  const read = vi.fn(() => consumption);
  vi.mocked(getPitTimingSharing).mockResolvedValue(false);
  await syncSummary(client, read);
  expect(read).not.toHaveBeenCalled();
  expect(sync.mock.calls[0][0]).toBeUndefined();
});
