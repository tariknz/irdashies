import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { LmuSessionRecord } from './sessionIdentity';
import {
  LmuSessionRecordStore,
  parseLmuSessionRecord,
} from './sessionRecordStore';

const record: LmuSessionRecord = {
  id: 4242,
  trackName: 'Imola',
  session: 10,
  serverName: '',
  clock: 128.2,
  movedAt: 1_700_000_000_000,
  seenAt: 1_700_000_060_000,
  over: true,
  endedAt: 128.2,
};

describe('LmuSessionRecordStore', () => {
  let dir: string;
  let filePath: string;

  beforeEach(async () => {
    dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'lmu-session-'));
    filePath = path.join(dir, 'lmu-session.json');
  });

  afterEach(() => fsp.rm(dir, { recursive: true, force: true }));

  it('hands the last session to the next run', async () => {
    const store = new LmuSessionRecordStore(filePath);
    expect(await store.load()).toBeNull();
    store.save({ ...record, id: 1 });
    store.save(record);
    await store.close();

    const next = new LmuSessionRecordStore(filePath);
    expect(await next.load()).toEqual(record);
    await next.close();
  });

  it('waits for a store still closing before it loads', async () => {
    const old = new LmuSessionRecordStore(filePath);
    await old.load();
    old.save(record);
    const closed = old.close();

    const next = new LmuSessionRecordStore(filePath);
    expect(await next.load()).toEqual(record);
    await Promise.all([closed, next.close()]);
  });

  it('starts fresh from a file it cannot read', async () => {
    await fsp.writeFile(filePath, '{"last": ');
    const store = new LmuSessionRecordStore(filePath);
    expect(await store.load()).toBeNull();
    await store.close();
  });

  it('reads a record from before the end was kept', () => {
    expect(parseLmuSessionRecord({ ...record, endedAt: undefined })).toEqual({
      ...record,
      endedAt: null,
    });
  });

  it.each([
    null,
    'text',
    { ...record, id: 0 },
    { ...record, id: 1.5 },
    { ...record, trackName: '' },
    { ...record, clock: null },
    { ...record, movedAt: '5' },
    { ...record, seenAt: undefined },
  ])('rejects %j', (value) => {
    expect(parseLmuSessionRecord(value)).toBeNull();
  });
});
