import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../logger', () => ({ default: { info: vi.fn(), warn: vi.fn() } }));

import logger from '../logger';
import { __stopBackgroundWorker } from './backgroundWorker';
import {
  createLmuNationalities,
  type LmuNationalities,
  MAX_NATIONALITIES,
  nationalityKey,
} from './lmuNationalities';

let dir: string;
let filePath: string;

let stores: LmuNationalities[] = [];

const created = () => {
  const store = createLmuNationalities(filePath);
  stores.push(store);
  return store;
};

const opened = async () => {
  const store = created();
  await store.load();
  return store;
};

/** What a restart would find for these drivers. */
const afterRestart = async (...names: string[]) => {
  const store = await opened();
  return names.map((name) => store.get(name));
};

const grid = (count: number, country = 'FR', from = 0) =>
  Object.fromEntries(
    Array.from({ length: count }, (_, i) => [`Driver ${from + i}`, country])
  );

beforeEach(async () => {
  vi.clearAllMocks();
  dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'lmu-nationalities-'));
  filePath = path.join(dir, 'lmu-nationalities.bin');
});

afterEach(async () => {
  // A write left waiting would go off during a later test, in a folder that
  // is gone by then.
  for (const store of stores) await store.flush();
  stores = [];
  await __stopBackgroundWorker();
  await fsp.rm(dir, { recursive: true, force: true });
});

describe('LMU nationalities', () => {
  it('knows nobody before LMU has said anything', async () => {
    const store = await opened();
    expect(store.get('Ada Lovelace')).toBeUndefined();
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('keeps a value through empty answers and drivers leaving', async () => {
    const store = await opened();
    store.learn({ 'Ada Lovelace': 'GB', 'Alain Prost': 'FR' });
    store.learn({ 'Ada Lovelace': '' });
    store.learn({});
    expect(store.get('Ada Lovelace')).toBe('GB');
    expect(store.get('Alain Prost')).toBe('FR');
  });

  it('takes a new value that is not empty, and keeps it after a restart', async () => {
    const first = await opened();
    first.learn({ 'Ada Lovelace': 'GB' });
    await first.flush();

    const second = await opened();
    second.learn({ 'Ada Lovelace': 'FR' });
    expect(second.get('Ada Lovelace')).toBe('FR');
    await second.flush();

    expect(await afterRestart('Ada Lovelace')).toEqual(['FR']);
  });

  it('keeps every kind of country code through a restart', async () => {
    const codes = ['AA', 'FR', 'ZZ', 'GB-ENG', 'GB-SCT', 'GB-WLS', 'GB-NIR'];
    const store = await opened();
    store.learn(Object.fromEntries(codes.map((code) => [`d ${code}`, code])));
    await store.flush();
    expect(await afterRestart(...codes.map((code) => `d ${code}`))).toEqual(
      codes
    );
  });

  it('finds a name in other capitals, but not another #number', async () => {
    const store = await opened();
    store.learn({ 'Ada Lovelace#12': 'GB' });
    expect(store.get(' ADA lovelace#12 ')).toBe('GB');
    expect(store.get('Ada Lovelace#13')).toBeUndefined();
    expect(store.get('Ada Lovelace')).toBeUndefined();
  });

  it('saves neither of two drivers told apart by capitals only', async () => {
    const store = await opened();
    store.learn({ 'ada lovelace': 'GB', 'Ada Lovelace': 'FR', other: 'IT' });
    expect(store.get('Ada Lovelace')).toBeUndefined();
    expect(store.get('other')).toBe('IT');
  });

  it('holds 1000 drivers in 7 KB, without their names', async () => {
    const store = await opened();
    store.learn(grid(1000));
    await store.flush();
    const bytes = await fsp.readFile(filePath);
    expect(bytes.length).toBe(7008);
    expect(bytes.includes('Driver')).toBe(false);
    expect(await fsp.readdir(dir)).toEqual(['lmu-nationalities.bin']);
  });

  it('finds every driver of a full file, and nobody else', async () => {
    const letters = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
    const all = Object.fromEntries(
      Array.from({ length: MAX_NATIONALITIES }, (_, i) => [
        `Driver ${i}`,
        letters[i % 26] + letters[Math.floor(i / 26) % 26],
      ])
    );
    const store = await opened();
    store.learn(all);
    await store.flush();
    const again = await opened();
    expect(
      Object.entries(all).filter(([name, code]) => again.get(name) !== code)
    ).toEqual([]);
    expect(
      Object.keys(all).filter((name) => again.get(`${name}x`) !== undefined)
    ).toEqual([]);
  });

  it('drops the drivers not seen for longest once it is full', async () => {
    const store = await opened();
    store.learn(grid(MAX_NATIONALITIES));
    await store.flush();

    const next = await opened();
    // Driver 0 is on the grid without a country, so only looked up.
    expect(next.get('Driver 0')).toBe('FR');
    next.learn({ Newcomer: 'IT' });
    await next.flush();

    expect(
      await afterRestart('Driver 0', 'Driver 1', 'Driver 2', 'Newcomer')
    ).toEqual(['FR', undefined, 'FR', 'IT']);
  });

  it.each([
    ['damaged', Buffer.from('not a nationality file')],
    ['cut short', Buffer.from('4c4d4e010000000211223344', 'hex')],
    ['of another version', Buffer.from('4c4d4e0200000000', 'hex')],
    ['empty', Buffer.alloc(0)],
  ])('starts afresh from a file that is %s', async (_, bytes) => {
    await fsp.writeFile(filePath, bytes);
    const store = await opened();
    expect(store.get('Ada Lovelace')).toBeUndefined();
    store.learn({ 'Ada Lovelace': 'GB' });
    await store.flush();
    expect(await afterRestart('Ada Lovelace')).toEqual(['GB']);
  });

  it('writes nothing for a grid it already knows, until it is flushed', async () => {
    const store = await opened();
    store.learn(grid(3));
    await store.flush();
    const post = vi.spyOn(Worker.prototype, 'postMessage');
    vi.useFakeTimers();
    try {
      store.learn(grid(3));
      store.get('Driver 0');
      await vi.advanceTimersByTimeAsync(60_000);
      expect(post).not.toHaveBeenCalled();
      vi.useRealTimers();
      await store.flush();
      expect(post).toHaveBeenCalledOnce();
      await store.flush();
      expect(post).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
      post.mockRestore();
    }
  });

  it('remembers after a restart who was only looked up', async () => {
    const store = await opened();
    store.learn(grid(MAX_NATIONALITIES));
    await store.flush();
    const looking = await opened();
    looking.get('Driver 0');
    await looking.flush();

    const next = await opened();
    next.learn({ Newcomer: 'IT' });
    await next.flush();
    expect(await afterRestart('Driver 0', 'Driver 1')).toEqual([
      'FR',
      undefined,
    ]);
  });

  it('never goes back to an older country, however many drivers come', async () => {
    const first = await opened();
    first.learn(grid(MAX_NATIONALITIES));
    await first.flush();

    const store = await opened();
    store.learn({ 'Driver 0': 'IT' });
    store.learn(grid(MAX_NATIONALITIES - 1, 'DE', 1));
    await store.flush();
    expect(store.get('Driver 0')).toBe('IT');
    store.learn(grid(MAX_NATIONALITIES, 'ES', MAX_NATIONALITIES));
    await store.flush();
    expect(store.get('Driver 0')).toBe('IT');
    await store.flush();
    expect(await afterRestart('Driver 0')).toEqual(['IT']);
  });

  it('keeps what LMU said while the file was being read', async () => {
    const first = await opened();
    first.learn({ 'Ada Lovelace': 'FR', other: 'IT' });
    await first.flush();

    const store = created();
    const loading = store.load();
    store.learn({ 'Ada Lovelace': 'GB' });
    await loading;
    expect(store.get('Ada Lovelace')).toBe('GB');
    expect(store.get('other')).toBe('IT');
    store.learn({ 'Ada Lovelace': 'DE' });
    expect(store.get('Ada Lovelace')).toBe('DE');
  });

  it('keeps who was seen during a write that failed', async () => {
    const first = await opened();
    first.learn(grid(MAX_NATIONALITIES));
    await first.flush();

    const store = await opened();
    const moved = `${filePath}.moved`;
    await fsp.rename(filePath, moved);
    // A folder in the file's place: it can be neither read nor replaced.
    await fsp.mkdir(filePath);
    store.learn(grid(MAX_NATIONALITIES, 'DE'));
    const failing = store.flush();
    store.get('Driver 0');
    await failing;
    expect(logger.warn).toHaveBeenCalledOnce();
    await fsp.rmdir(filePath);
    await fsp.rename(moved, filePath);

    store.learn({ Newcomer: 'IT' });
    await store.flush();
    expect(await afterRestart('Driver 0', 'Driver 1', 'Newcomer')).toEqual([
      'DE',
      undefined,
      'IT',
    ]);
  });

  it('keeps what could not be written, and writes it the next time', async () => {
    const store = await opened();
    // A folder in the file's place: it can be neither read nor replaced.
    await fsp.mkdir(filePath);
    store.learn({ 'Ada Lovelace': 'GB' });
    await store.flush();
    expect(logger.warn).toHaveBeenCalledOnce();
    expect(store.get('Ada Lovelace')).toBe('GB');

    await fsp.rmdir(filePath);
    await store.flush();
    expect(await afterRestart('Ada Lovelace')).toEqual(['GB']);
  });

  it('works from memory alone, and off this thread, without a worker', async () => {
    const post = vi
      .spyOn(Worker.prototype, 'postMessage')
      .mockImplementation(() => {
        throw new Error('no threads');
      });
    try {
      const store = await opened();
      store.learn({ 'Ada Lovelace': 'GB' });
      expect(store.get('Ada Lovelace')).toBe('GB');
      await store.flush();
      expect(await fsp.readdir(dir)).toEqual([]);
    } finally {
      post.mockRestore();
    }
  });

  it('hashes names as the files already saved do', () => {
    // Changing these loses every saved driver: it needs a new file version.
    expect([
      nationalityKey('Ada Lovelace'),
      nationalityKey('Sébastien Rival#77'),
    ]).toMatchInlineSnapshot(`
      [
        3610531756984,
        40451286429190,
      ]
    `);
  });
});
