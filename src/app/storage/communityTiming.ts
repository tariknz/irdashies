import { open, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  MAX_CATALOGUE_BYTES,
  parseCatalogue,
  type CommunityTable,
} from '../../shared/pitTimingCatalogue';

const DAY = 24 * 60 * 60 * 1000;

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

  constructor(
    private readonly file: string,
    private readonly request: () => Promise<Response>
  ) {}

  read = () => this.table;

  async load() {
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

  async refresh() {
    const age = Date.now() - this.checkedAt;
    if (age >= 0 && age < DAY) return DAY - age;
    const temp = this.file + '.' + process.pid + '.tmp';
    try {
      const timings = await download(await this.request());
      if (timings === 'withdrawn') {
        this.table = undefined;
        try {
          await rm(this.file, { force: true });
        } catch {
          await writeFile(this.file + '.withdrawn', '');
        }
        this.checkedAt = Date.now();
      } else if (timings) {
        await writeFile(temp, JSON.stringify({ version: 1, timings }));
        await rename(temp, this.file);
        await rm(this.file + '.withdrawn', { force: true });
        this.table = timings;
        this.checkedAt = Date.now();
      }
    } catch {
      // An offline or failed update leaves the last validated file intact.
      await rm(temp, { force: true }).catch(() => undefined);
    }
    return DAY;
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
