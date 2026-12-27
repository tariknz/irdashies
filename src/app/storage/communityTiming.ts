import { open, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  MAX_CATALOGUE_BYTES,
  parseCatalogue,
  type CommunityTable,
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
    data?.version === 1 &&
    data.withdrawn === true &&
    Object.keys(data).length === 2
  )
    return 'withdrawn';
  return parseCatalogue(data);
}

export class CommunityTimingCache {
  private table?: CommunityTable;
  private checkedAt = 0;
  private dirty = false;

  constructor(
    private readonly file: string,
    private readonly request: () => Promise<Response>
  ) {}

  read = () => this.table;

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
        const { size, mtimeMs } = await file.stat();
        if (size > MAX_CATALOGUE_BYTES) return;
        const table = parseCatalogue(JSON.parse(await file.readFile('utf8')));
        if (table) {
          this.table = table;
          this.checkedAt = mtimeMs;
        }
      } finally {
        await file.close();
      }
    } catch {
      // First run or corrupt cache. Continue using bundled estimates.
    }
  }

  private async persist() {
    const marker = this.file + '.withdrawn';
    if (!this.table) {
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
      await writeFile(
        temp,
        JSON.stringify({ version: 1, timings: this.table })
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
    if (due) {
      try {
        const timings = await download(await this.request());
        if (timings) {
          this.table = timings === 'withdrawn' ? undefined : timings;
          this.checkedAt = Date.now();
          this.dirty = true;
        }
      } catch {
        // An offline or invalid update leaves the last validated state intact.
      }
    }
    const delay = due ? DAY : DAY - age;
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

let cache: CommunityTimingCache | undefined;
export const getCommunityTiming = () => cache?.read();

export function startCommunityTiming(
  directory: string,
  client: {
    cacheName: string;
    download: () => Promise<Response>;
    stop: () => Promise<void>;
  }
) {
  const current = new CommunityTimingCache(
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
