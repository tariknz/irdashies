import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  getCommunityConsumption,
  getCommunityPitMarkers,
  onCommunityPitMarkersChanged,
  PitTimingCatalogueCache,
  startPitTimingCatalogue,
} from './pitTimingCatalogue';
import { consumptionKey } from './consumption';
import { MAX_CATALOGUE_BYTES } from '../../shared/pitTimingCatalogue';

vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs/promises')>();
  return { ...fs, rm: vi.fn(fs.rm), writeFile: vi.fn(fs.writeFile) };
});

const key = '10:30:600';
const entry = { seconds: 19, spread: 2, contributors: 5 };
const timings = { [key]: entry };
const catalogue = JSON.stringify({ version: 1, timings });
const request = vi.fn<() => Promise<Response>>();
let folder: string;
let file: string;

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'pit-cache-'));
  file = join(folder, 'pit-timing.json');
  request.mockReset();
});

afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  await rm(folder, { recursive: true, force: true });
});

it('drains a refresh in progress without scheduling another one after shutdown', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const response = Promise.withResolvers<Response>();
  request.mockReturnValueOnce(response.promise);
  const timing = startPitTimingCatalogue(folder, {
    cacheName: 'pit-timing.json',
    download: request,
    stop: vi.fn(async () => undefined),
  });
  await timing.ready;
  expect(request).toHaveBeenCalledTimes(1);
  const stopped = timing.stop();
  response.resolve(new Response(catalogue));
  await stopped;
  expect(await readFile(file, 'utf8')).toBe(catalogue);
  expect(vi.getTimerCount()).toBe(0);
});

it('refreshes on launch even with recent consensus and clears the timer on shutdown', async () => {
  request.mockResolvedValueOnce(new Response(catalogue));
  await writeFile(file, catalogue);
  const recent = new Date(Date.now() - 1000);
  await utimes(file, recent, recent);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const timing = startPitTimingCatalogue(folder, {
    cacheName: 'pit-timing.json',
    download: request,
    stop: vi.fn(async () => undefined),
  });
  await timing.ready;
  await vi.waitFor(() => expect(vi.getTimerCount()).toBe(1));
  await timing.stop();
  expect(vi.getTimerCount()).toBe(0);
  expect(request).toHaveBeenCalledTimes(1);
});

it('loads offline consensus on restart and skips repeat checks in one session', async () => {
  const cache = new PitTimingCatalogueCache(file, request);
  await cache.load();
  expect(cache.read()).toBeUndefined();
  request.mockResolvedValueOnce(new Response(catalogue));
  await cache.refresh();
  expect(cache.read()).toEqual(timings);
  await cache.refresh();
  const restarted = new PitTimingCatalogueCache(file, request);
  await restarted.load();
  expect(restarted.read()).toEqual(timings);
  expect(request).toHaveBeenCalledTimes(1);
});

it('repairs a corrupt file and replaces stale tables instead of retaining withdrawn rows', async () => {
  await writeFile(file, '{');
  const cache = new PitTimingCatalogueCache(file, request);
  await cache.load();
  request.mockResolvedValueOnce(new Response(catalogue));
  await cache.refresh();
  expect(cache.read()).toEqual(timings);
  await utimes(file, 1, 1);
  const next = { ['observed:' + key]: entry };
  request.mockResolvedValueOnce(Response.json({ version: 1, timings: next }));
  const restarted = new PitTimingCatalogueCache(file, request);
  await restarted.load();
  await restarted.refresh();
  expect(restarted.read()).toEqual(next);
  expect(JSON.parse(await readFile(file, 'utf8')).timings).toEqual(next);
});

it('keeps the last good catalogue on failure, truncation or incompatible data', async () => {
  await writeFile(file, catalogue);
  await utimes(file, 1, 1);
  const cache = new PitTimingCatalogueCache(file, request);
  await cache.load();
  request.mockRejectedValueOnce(Error('offline'));
  await cache.refresh();
  for (const response of [
    new Response(catalogue, { status: 500 }),
    new Response('{'),
    new Response(catalogue + ' '.repeat(MAX_CATALOGUE_BYTES)),
    Response.json({ version: 3, timings }),
    Response.json({ version: 1, timings: {} }),
    ...[
      { ...entry, seconds: 180 },
      { ...entry, contributors: 4 },
      { ...entry, spread: 20 },
      { ...entry, driver: 'private' },
    ].map((row) =>
      Response.json({ version: 1, timings: { ...timings, '1:2:600': row } })
    ),
    Response.json({
      version: 1,
      timings: { 'observed:fuel10:imsa:12': entry },
    }),
  ]) {
    request.mockResolvedValueOnce(response);
    await cache.refresh();
    expect(cache.read()).toEqual(timings);
    expect(await readFile(file, 'utf8')).toBe(catalogue);
  }
});

it('evicts a stale catalogue only after explicit withdrawal from the service', async () => {
  await writeFile(file, catalogue);
  await utimes(file, 1, 1);
  const cache = new PitTimingCatalogueCache(file, request);
  await cache.load();
  request.mockResolvedValueOnce(Response.json({ version: 1, withdrawn: true }));
  await cache.refresh();
  expect(cache.read()).toBeUndefined();
  await expect(readFile(file)).rejects.toMatchObject({ code: 'ENOENT' });
});

it('rejects a withdrawn file across restarts if it was locked during deletion', async () => {
  await writeFile(file, catalogue);
  await utimes(file, 1, 1);
  const cache = new PitTimingCatalogueCache(file, request);
  await cache.load();
  expect(cache.read()).toEqual(timings);
  vi.mocked(rm).mockRejectedValueOnce(Error('locked'));
  request.mockResolvedValueOnce(Response.json({ version: 1, withdrawn: true }));
  await cache.refresh();
  expect(cache.read()).toBeUndefined();
  expect(await readFile(file, 'utf8')).toBe(catalogue);
  const restarted = new PitTimingCatalogueCache(file, request);
  await restarted.load();
  expect(restarted.read()).toBeUndefined();
  request.mockResolvedValueOnce(new Response(catalogue));
  await restarted.refresh();
  const next = new PitTimingCatalogueCache(file, request);
  await next.load();
  expect(next.read()).toEqual(timings);
});

it('overwrites a withdrawn catalogue if neither deletion nor a marker is possible', async () => {
  await writeFile(file, catalogue);
  await utimes(file, 1, 1);
  const cache = new PitTimingCatalogueCache(file, request);
  await cache.load();
  vi.mocked(rm).mockRejectedValueOnce(Error('cannot delete'));
  vi.mocked(writeFile).mockRejectedValueOnce(Error('cannot create marker'));
  request.mockResolvedValueOnce(Response.json({ version: 1, withdrawn: true }));
  await cache.refresh();
  expect(cache.read()).toBeUndefined();
  expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({
    version: 1,
    withdrawn: true,
  });
  const restarted = new PitTimingCatalogueCache(file, request);
  await restarted.load();
  expect(restarted.read()).toBeUndefined();
});

it('retries a withdrawal on disk while offline after all writes failed', async () => {
  await writeFile(file, catalogue);
  await utimes(file, 1, 1);
  const cache = new PitTimingCatalogueCache(file, request);
  await cache.load();
  vi.mocked(rm).mockRejectedValueOnce(Error('locked'));
  vi.mocked(writeFile)
    .mockRejectedValueOnce(Error('locked'))
    .mockRejectedValueOnce(Error('locked'));
  request.mockResolvedValueOnce(Response.json({ version: 1, withdrawn: true }));
  expect(await cache.refresh()).toBe(5 * 60_000);
  await cache.load();
  expect(cache.read()).toBeUndefined();
  await cache.refresh();
  expect(request).toHaveBeenCalledTimes(1);
  await expect(readFile(file)).rejects.toMatchObject({ code: 'ENOENT' });
});

it('uses a validated download immediately and retries failed marker cleanup without a new GET', async () => {
  await writeFile(file + '.withdrawn', '');
  const cache = new PitTimingCatalogueCache(file, request);
  await cache.load();
  vi.mocked(rm).mockRejectedValueOnce(Error('locked marker'));
  request.mockResolvedValueOnce(new Response(catalogue));
  expect(await cache.refresh()).toBe(5 * 60_000);
  expect(cache.read()).toEqual(timings);
  await cache.refresh();
  expect(request).toHaveBeenCalledTimes(1);
  const restarted = new PitTimingCatalogueCache(file, request);
  await restarted.load();
  expect(restarted.read()).toEqual(timings);
});

it('keeps database seeds in memory and only caches qualified votes', async () => {
  const seed = { seconds: 22, spread: 4, contributors: 0, source: 'baseline' };
  const seeds = { 'layout:10:600': seed };
  const cache = new PitTimingCatalogueCache(file, request);
  request.mockResolvedValueOnce(
    Response.json({ version: 2, timings: { ...seeds, ...timings } })
  );
  await cache.refresh();
  expect(cache.read()).toEqual({ ...seeds, ...timings });
  expect(await readFile(file, 'utf8')).toBe(catalogue);
  const next = new PitTimingCatalogueCache(file, request);
  await next.load();
  expect(next.read()).toEqual(timings);
  request.mockResolvedValueOnce(Response.json({ version: 2, timings: seeds }));
  await next.refresh();
  expect(next.read()).toEqual(seeds);
  await expect(readFile(file)).rejects.toMatchObject({ code: 'ENOENT' });
  await writeFile(file, JSON.stringify({ version: 2, timings: seeds }));
  const offline = new PitTimingCatalogueCache(file, request);
  await offline.load();
  expect(offline.read()).toBeUndefined();
});

it('uses only cached consensus for the weekend when startup is offline', async () => {
  await writeFile(file, catalogue);
  const cache = new PitTimingCatalogueCache(file, request);
  await cache.load();
  expect(cache.forSession()).toBeUndefined();
  request.mockRejectedValueOnce(Error('offline'));
  await cache.refresh();
  expect(cache.forSession()).toEqual(timings);
});

it('keeps a cold session open for a successful retry after registration', async () => {
  const cache = new PitTimingCatalogueCache(file, request);
  request
    .mockResolvedValueOnce(new Response(null, { status: 403 }))
    .mockResolvedValueOnce(new Response(catalogue));
  expect(await cache.refresh()).toBe(60 * 60_000);
  expect(cache.forSession()).toBeUndefined();
  await cache.refresh();
  expect(cache.forSession()).toEqual(timings);
});

it.each([false, true])(
  'keeps a cold session open after an offline retry (initial denial: %s)',
  async (denied) => {
    const cache = new PitTimingCatalogueCache(file, request);
    if (denied) {
      request.mockResolvedValueOnce(new Response(null, { status: 403 }));
      await cache.refresh();
    }
    request.mockRejectedValueOnce(Error('offline'));
    expect(await cache.refresh()).toBe(24 * 60 * 60_000);
    expect(cache.forSession()).toBeUndefined();
    request.mockResolvedValueOnce(new Response(catalogue));
    await cache.refresh();
    expect(cache.forSession()).toEqual(timings);
  }
);

it('allows the database to withdraw all timings including seeds', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const cache = new PitTimingCatalogueCache(file, request);
  const seed = { source: 'baseline', seconds: 22, spread: 4, contributors: 0 };
  request.mockResolvedValueOnce(
    Response.json({
      version: 2,
      timings: { ...timings, 'layout:10:600': seed },
    })
  );
  const delay = await cache.refresh();
  expect(cache.forSession()?.['layout:10:600']).toEqual(seed);
  const pinned = cache.withdrawalSignal();
  vi.setSystemTime(Date.now() + delay);
  request.mockResolvedValueOnce(new Response(catalogue));
  await cache.refresh();
  expect(pinned.aborted).toBe(false);
  vi.setSystemTime(Date.now() + delay);
  request.mockResolvedValueOnce(Response.json({ version: 2, withdrawn: true }));
  await cache.refresh();
  expect(pinned.aborted).toBe(true);
  expect(cache.withdrawalSignal().aborted).toBe(false);
  expect(cache.forSession()).toEqual({});
  await expect(readFile(file)).rejects.toMatchObject({ code: 'ENOENT' });
});

it('keeps consumption offline independently of pit withdrawals and rejects low contributor counts', async () => {
  const cache = new PitTimingCatalogueCache(file, request);
  const key = 'fuel:lmu:' + 'b'.repeat(24);
  const consumption = { [key]: { estimate: 3.5, contributors: 5 } };
  const doc = { version: 3, pit: { version: 2, withdrawn: true }, consumption };
  request.mockResolvedValueOnce(Response.json(doc));
  await cache.refresh();
  const reloaded = new PitTimingCatalogueCache(file, request);
  await reloaded.load();
  expect(reloaded.consumption).toEqual(consumption);
  request.mockResolvedValueOnce(
    Response.json({
      ...doc,
      consumption: { [key]: { estimate: 5, contributors: 2 } },
    })
  );
  await reloaded.refresh();
  expect(reloaded.consumption).toEqual(consumption);
  request.mockResolvedValueOnce(Response.json({ ...doc, consumption: {} }));
  await reloaded.refresh();
  expect(reloaded.consumption).toEqual({});
});

it('resolves an early calculator request on the first download and isolates simulator contexts', async () => {
  const response = Promise.withResolvers<Response>();
  request.mockReturnValueOnce(response.promise);
  const timing = startPitTimingCatalogue(folder, {
    cacheName: 'pit-timing.json',
    download: request,
    stop: async () => undefined,
  });
  await timing.ready;
  const baseline = getCommunityConsumption('lmu', 'track:car');
  const key = 'fuel:' + consumptionKey('lmu', 'track:car');
  response.resolve(
    Response.json({
      version: 3,
      pit: { version: 2, timings },
      consumption: { [key]: { estimate: 2.9, contributors: 6 } },
    })
  );
  expect(await baseline).toEqual({ fuel: 2.9 });
  expect(await getCommunityConsumption('iracing', 'track:car')).toBeUndefined();
  await timing.stop();
});

it('distributes independent markers, caches them offline and notifies removals only for affected tracks', async () => {
  const point = { estimate: 0, contributors: 5 };
  const markers = {
    47: { pitEntryPct: point, pitRoadExitPct: { ...point, estimate: 0.05 } },
  };
  const doc = {
    version: 3,
    pit: { version: 2, withdrawn: true },
    consumption: {},
    markers,
  };
  const notify = vi.fn();
  const off = onCommunityPitMarkersChanged(notify);
  const refresh = async (payload: unknown) => {
    request.mockResolvedValueOnce(Response.json(payload));
    const timing = startPitTimingCatalogue(folder, {
      cacheName: 'pit-timing.json',
      download: request,
      stop: async () => undefined,
    });
    await timing.ready;
    await vi.waitFor(() => expect(request).toHaveBeenCalled());
    await vi.waitFor(() => expect(notify).toHaveBeenCalledWith('47'));
    await timing.stop();
  };
  try {
    await refresh(doc);
    expect(getCommunityPitMarkers('47')).toEqual({
      pitEntryPct: 0,
      pitExitPct: null,
      pitRoadEntryPct: null,
      pitRoadExitPct: 0.05,
    });
    expect(getCommunityPitMarkers('48')).toBeUndefined();
    const offline = new PitTimingCatalogueCache(file, request);
    await offline.load();
    expect(offline.markers).toEqual(markers);
    for (const bad of [
      { ...point, contributors: 4 },
      { ...point, estimate: 1.2 },
      { ...point, driver: 'test' },
    ]) {
      request.mockResolvedValueOnce(
        Response.json({ ...doc, markers: { 47: { pitExitPct: bad } } })
      );
      await offline.refresh();
      expect(offline.markers).toEqual(markers);
    }
    notify.mockClear();
    await refresh({ ...doc, markers: {} });
    expect(getCommunityPitMarkers('47')).toBeUndefined();
  } finally {
    off();
  }
});
