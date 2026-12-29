import { open, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ApiAccessDenied } from '../api/installation';
import {
  MAX_CATALOGUE_BYTES,
  parseCatalogue,
  type PitTimingCatalogue,
} from '../../shared/pitTimingCatalogue';

import type { ActiveSimulator } from '@irdashies/types';
import {
  consumptionKey,
  parseConsumption,
  type ConsumptionTable,
} from './consumption';

import {
  parseMarkers,
  positions,
  changedTracks,
  type MarkerTable,
} from './communityPitMarkers';

const MAX_DOWNLOAD_BYTES = MAX_CATALOGUE_BYTES * 3;
const DAY = 24 * 60 * 60 * 1000;
const DISK_RETRY = 5 * 60 * 1000;

async function download(response: Response) {
  if (
    response.status !== 200 ||
    !response.body ||
    Number(response.headers.get('content-length')) > MAX_DOWNLOAD_BYTES
  ) {
    await response.body?.cancel();
    return null;
  }
  // Bound the decoded body even when compressed or sent without a length.
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_DOWNLOAD_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(Buffer.from(value));
  }
  const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (size > MAX_CATALOGUE_BYTES && data?.version !== 3) return null;
  return parseDownload(data);
}

function parseDownload(document: unknown) {
  const combined =
    document &&
    typeof document === 'object' &&
    'version' in document &&
    document.version === 3;
  if (
    combined &&
    (!('consumption' in document) ||
      !('pit' in document) ||
      Object.keys(document).length !== ('markers' in document ? 4 : 3))
  )
    return null;
  const consumption =
    combined && 'consumption' in document
      ? parseConsumption(document.consumption)
      : {};
  const markers =
    combined && 'markers' in document ? parseMarkers(document.markers) : {};
  if (!consumption || !markers) return null;
  const data = combined && 'pit' in document ? document.pit : document;
  if (!data || typeof data !== 'object' || !('version' in data)) return null;
  if (
    (data?.version === 1 || data?.version === 2) &&
    'withdrawn' in data &&
    data.withdrawn === true &&
    Object.keys(data).length === 2
  )
    return { timings: 'withdrawn' as const, consumption, markers };
  const timings = parseCatalogue(data);
  return timings ? { timings, consumption, markers } : null;
}

export class PitTimingCatalogueCache {
  consumption: ConsumptionTable = {};
  markers: MarkerTable = {};
  initialRefresh?: Promise<void>;
  private table?: PitTimingCatalogue;
  private checkedAt = -Infinity;
  private pending = true;
  private dirty = false;
  private withdrawal = new AbortController();

  // A session can pin an older table across multiple normal refreshes.
  withdrawalSignal = () => this.withdrawal.signal;

  constructor(
    private readonly file: string,
    private readonly request: () => Promise<Response>
  ) {}

  read = () => this.table;
  forSession = () => (this.pending ? undefined : (this.table ?? EMPTY));

  async load() {
    if (this.dirty) return;
    try {
      // A locked file may have survived an explicit withdrawal.
      try {
        await stat(this.file + '.withdrawn');
        return;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') return;
      }
      const file = await open(this.file, 'r');
      try {
        const { size } = await file.stat();
        if (size > MAX_DOWNLOAD_BYTES) return;
        // Disk holds consensus only. Fetch the database baselines on each launch.
        const data = JSON.parse(await file.readFile('utf8'));
        if (
          data?.version === 1 ||
          (data?.version === 3 && data.pit?.version === 1)
        ) {
          const result = parseDownload(data);
          if (result) {
            this.consumption = result.consumption;
            this.markers = result.markers;
            this.table =
              result.timings === 'withdrawn' ? undefined : result.timings;
          }
        }
      } finally {
        await file.close();
      }
    } catch {
      // First run or corrupt cache. Use local learning and the model.
    }
  }

  private async persist() {
    const marker = this.file + '.withdrawn';
    const consensus = Object.fromEntries(
      Object.entries(this.table ?? {}).filter(
        ([, row]) => row.source !== 'baseline'
      )
    );
    const hasCommunityData =
      Object.keys(this.consumption).length > 0 ||
      Object.keys(this.markers).length > 0;
    if (!Object.keys(consensus).length && !hasCommunityData) {
      try {
        await rm(this.file, { force: true });
      } catch {
        try {
          await writeFile(marker, '');
        } catch {
          // Some filesystems allow writing an existing file but not creating
          // or unlinking directory entries. Supersede the stale contents.
          await writeFile(
            this.file,
            JSON.stringify({ version: 1, withdrawn: true })
          );
        }
      }
      return;
    }
    const temp = this.file + '.' + process.pid + '.tmp';
    try {
      const pit = Object.keys(consensus).length
        ? { version: 1, timings: consensus }
        : { version: 1, withdrawn: true };
      await writeFile(
        temp,
        JSON.stringify(
          hasCommunityData
            ? {
                version: 3,
                pit,
                consumption: this.consumption,
                markers: this.markers,
              }
            : pit
        )
      );
      await rename(temp, this.file);
      await rm(marker, { force: true });
    } finally {
      await rm(temp, { force: true }).catch(() => undefined);
    }
  }

  async refresh() {
    const age = Date.now() - this.checkedAt;
    const due = age < 0 || age >= DAY;
    let denied = false;
    if (due) {
      try {
        const response = await this.request();
        denied = response.status === 401 || response.status === 403;
        const result = await download(response);
        if (result) {
          const { timings, consumption } = result;
          this.consumption = consumption;
          this.markers = result.markers;
          if (timings === 'withdrawn') {
            this.withdrawal.abort();
            this.withdrawal = new AbortController();
          }
          this.table = timings === 'withdrawn' ? undefined : timings;
          this.checkedAt = Date.now();
          this.dirty = true;
        }
      } catch (error) {
        // An offline or invalid update leaves the last validated state intact.
        denied = error instanceof ApiAccessDenied;
      }
    }
    // Only pin an empty result after an explicit withdrawal. A failed first
    // download can still recover during the same weekend.
    this.pending = !this.table && this.checkedAt === -Infinity;
    const delay = denied ? 60 * 60_000 : due ? DAY : DAY - age;
    if (this.dirty) {
      try {
        await this.persist();
        this.dirty = false;
      } catch {
        // Retry local persistence independently of the daily network check.
        return Math.min(delay, DISK_RETRY);
      }
    }
    return delay;
  }
}

const EMPTY: PitTimingCatalogue = {};
let cache: PitTimingCatalogueCache | undefined;
const markerListeners = new Set<(id: string) => void>();
export const getCommunityPitMarkers = (id: string) =>
  positions(cache?.markers[id]);
export function onCommunityPitMarkersChanged(listener: (id: string) => void) {
  markerListeners.add(listener);
  return () => markerListeners.delete(listener);
}
export async function getCommunityConsumption(
  sim: ActiveSimulator,
  context: string
) {
  const key = consumptionKey(sim, context);
  const current = cache;
  if (!current) return;
  // The calculator only asks once per context. On a cold start, wait for the
  // in-flight catalogue request without holding up the personal history read.
  if (
    !current.consumption['fuel:' + key] &&
    !current.consumption['energy:' + key]
  )
    await current.initialRefresh;
  const fuel = current.consumption['fuel:' + key]?.estimate;
  const energy = current.consumption['energy:' + key]?.estimate;
  return fuel || energy ? { fuel, energy } : undefined;
}
export const getPitTimingCatalogue = () => (cache ? cache.forSession() : EMPTY);
export const getCatalogueWithdrawal = () => cache?.withdrawalSignal();

export function startPitTimingCatalogue(
  directory: string,
  client: {
    cacheName: string;
    download: () => Promise<Response>;
    stop: () => Promise<void>;
  }
) {
  const current = new PitTimingCatalogueCache(
    join(directory, client.cacheName),
    client.download
  );
  cache = current;
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  let active: Promise<void> | undefined;
  function refresh() {
    if (stopped) return;
    const previous = current.markers;
    active = current.refresh().then((delay) => {
      if (!stopped && previous !== current.markers) {
        for (const id of changedTracks(previous, current.markers)) {
          for (const notify of markerListeners) notify(id);
        }
      }
      if (!stopped) timer = setTimeout(refresh, Math.ceil(delay)).unref();
    });
  }
  const ready = current.load().then(refresh);
  current.initialRefresh = ready.then(() => active);
  return {
    ready,
    async stop() {
      stopped = true;
      clearTimeout(timer);
      await Promise.all([client.stop(), ready, active]);
    },
  };
}
