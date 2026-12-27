import { open, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ApiAccessDenied } from '../api/installation';
import {
  MAX_CATALOGUE_BYTES,
  parseCatalogue,
  type PitTimingCatalogue,
} from '../../shared/pitTimingCatalogue';

const DAY = 24 * 60 * 60 * 1000;
const DISK_RETRY = 5 * 60 * 1000;

async function download(response: Response) {
  if (
    response.status !== 200 ||
    !response.body ||
    Number(response.headers.get('content-length')) > MAX_CATALOGUE_BYTES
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
    if (size > MAX_CATALOGUE_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(Buffer.from(value));
  }
  const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (
    (data?.version === 1 || data?.version === 2) &&
    data.withdrawn === true &&
    Object.keys(data).length === 2
  )
    return 'withdrawn';
  return parseCatalogue(data);
}

export class PitTimingCatalogueCache {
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
        if (size > MAX_CATALOGUE_BYTES) return;
        // Disk holds consensus only. Fetch the database baselines on each launch.
        const data = JSON.parse(await file.readFile('utf8'));
        if (data?.version === 1) this.table = parseCatalogue(data) ?? undefined;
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
    if (!Object.keys(consensus).length) {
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
      await writeFile(temp, JSON.stringify({ version: 1, timings: consensus }));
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
        const timings = await download(response);
        if (timings) {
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
    active = current.refresh().then((delay) => {
      if (!stopped) timer = setTimeout(refresh, Math.ceil(delay)).unref();
    });
  }
  const ready = current.load().then(refresh);
  return {
    ready,
    async stop() {
      stopped = true;
      clearTimeout(timer);
      await Promise.all([client.stop(), ready, active]);
    },
  };
}
