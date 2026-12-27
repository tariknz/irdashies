import { expect, it, vi, beforeEach, afterEach } from 'vitest';
import { app, safeStorage } from 'electron';
import { tmpdir } from 'node:os';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import {
  cachedExecutableDigest,
  communityClient,
  config,
  encryptedVault,
  startSummarySync,
  syncSummary,
} from './client';
import { CommunityAccessDenied, Installation } from './installation';
import logger from '../logger';
import { getAnalyticsOptOut, getPitTimingSharing } from '../storage/analytics';
vi.mock('../logger', () => ({ default: { info: vi.fn(), error: vi.fn() } }));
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
beforeEach(() => {
  sync.mockClear();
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
  const stop = startSummarySync(client);
  await vi.advanceTimersByTimeAsync(5 * 60_000);
  expect(sync.mock.calls.map(([body]) => body)).toEqual([undefined, undefined]);
  await stop();
  expect(vi.getTimerCount()).toBe(0);
});
it('reports a rejected session without retrying it on a timer', async () => {
  vi.useFakeTimers();
  vi.mocked(getAnalyticsOptOut).mockReturnValue(true);
  sync.mockRejectedValueOnce(new CommunityAccessDenied(400));
  const stop = startSummarySync(client);
  await vi.advanceTimersByTimeAsync(10 * 60_000);
  expect(sync).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
  expect(logger.error).toHaveBeenCalledWith(
    expect.stringContaining('withdrawal remains unconfirmed')
  );
  await stop();
});
it('only allows explicit local or isolated staging targets in development', () => {
  vi.stubEnv('IRDASHIES_DEV_PUBLISHABLE_KEY', 'sb_publishable_test');
  vi.stubEnv('IRDASHIES_DEV_PROJECT', 'a'.repeat(20));
  vi.stubEnv('IRDASHIES_COMMUNITY', 'production');
  expect(config(app.isPackaged)).toBeUndefined();
  vi.stubEnv('IRDASHIES_COMMUNITY', 'local');
  expect(config(false)?.base).toBe('http://127.0.0.1:54321');
  vi.stubEnv('IRDASHIES_COMMUNITY', 'staging');
  vi.stubEnv('IRDASHIES_DEV_ID', '');
  expect(config(false)).toBeUndefined();
  const id = 'cbfc599b-64e2-47d4-9fc4-b349692872ab';
  vi.stubEnv('IRDASHIES_DEV_ID', id);
  expect(config(false)?.developer?.id).toBe(id);
  vi.stubEnv('IRDASHIES_TELEMETRY_REPLAY', '1');
  expect(config(false)).toBeUndefined();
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
it('drains a stalled refresh token write before quitting and skips queued downloads', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'community-quit-'));
  const saving = Promise.withResolvers<undefined>();
  const resume = Promise.withResolvers<undefined>();
  try {
    vi.stubEnv('IRDASHIES_COMMUNITY', 'local');
    vi.stubEnv('IRDASHIES_DEV_PUBLISHABLE_KEY', 'test');
    const vault = encryptedVault(join(folder, 'community-local-127.0.0.1.bin'));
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
    const community = communityClient(folder);
    if (!community) throw Error('Expected a local community client');
    const downloads = Promise.allSettled([
      community.download(),
      community.download(),
    ]);
    await saving.promise;
    const finished = vi.fn();
    const stopped = community.stop().then(finished);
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
  vi.mocked(getAnalyticsOptOut).mockReturnValue(true);
  expect(await sync.mock.calls[0][1]()).toBe(false);
  await syncSummary(client);
  expect(sync.mock.calls[1][0]).toBeUndefined();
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
it('keeps unlabelled and AI samples local', async () => {
  const { getPitStopModelStore } = await import('../storage/pitStopModel');
  const store = getPitStopModelStore();
  vi.spyOn(store, 'read').mockReturnValue({
    ...store.read(),
    transit: {
      example: [
        {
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
        },
      ],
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
