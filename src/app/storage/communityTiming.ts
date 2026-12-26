import { open, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  MAX_CATALOGUE_BYTES,
  parseCatalogue,
  type CommunityTable,
} from '../../shared/pitTimingCatalogue';

const URL =
  'https://raw.githubusercontent.com/tariknz/irdashies/pit-timing-data/pit-timing.json';
const DAY = 24 * 60 * 60 * 1000;

async function download() {
  const response = await fetch(URL, {
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  });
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
  return parseCatalogue(JSON.parse(Buffer.concat(chunks).toString('utf8')));
}

export class CommunityTimingCache {
  private table?: CommunityTable;
  private checkedAt = 0;

  constructor(private readonly file: string) {}

  read = () => this.table;

  async load() {
    try {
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
      const timings = await download();
      if (timings) {
        await writeFile(temp, JSON.stringify({ version: 1, timings }));
        await rename(temp, this.file);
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

export async function startCommunityTiming(directory: string) {
  cache = new CommunityTimingCache(join(directory, 'pit-timing.json'));
  await cache.load();
  const current = cache;
  const refresh = async () => {
    const delay = await current.refresh();
    setTimeout(refresh, Math.ceil(delay)).unref();
  };
  void refresh();
}
