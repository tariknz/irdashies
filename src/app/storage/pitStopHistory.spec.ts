import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { PitStopRecord } from '@irdashies/types';
import logger from '../logger';
import * as atomicFile from './atomicFile';
import { stageRebuild } from './rebuildArchive';
import {
  MAX_PIT_STOP_HISTORY_SESSIONS,
  createPitStopHistoryStore,
} from './pitStopHistory';

let tmpDir: string;
let file: string;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'irdashies-pit-stops-'));
  file = path.join(tmpDir, 'pit-stop-history.json');
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(tmpDir, { recursive: true });
});

const stop = (overrides: Partial<PitStopRecord> = {}): PitStopRecord => ({
  id: 1,
  carIdx: 3,
  kind: 'pit',
  lap: 12,
  entryTime: 1000,
  exitTime: 1060,
  stallTime: 1010,
  stallSeconds: 40,
  stallEnteredAt: null,
  driverIdIn: 101,
  driverNameIn: 'Driver A',
  driverIdOut: 102,
  driverNameOut: 'Driver B',
  classPositionIn: 4,
  classPositionOut: 6,
  compoundIn: 0,
  compoundOut: 0,
  fastRepairs: 0,
  ...overrides,
});

const key = { subSessionId: 5001, sessionNum: 2 };

describe('pit stop history store', () => {
  it('keeps a fresh reader from caching a replacement rolled back by a later failure', async () => {
    const store = createPitStopHistoryStore(file);
    store.save(key, { stops: [stop()] });
    await store.flush();
    const reader = createPitStopHistoryStore(file);
    let reading: Promise<boolean> | undefined;
    const write = atomicFile.writeFileAtomically;
    vi.spyOn(atomicFile, 'writeFileAtomically')
      .mockImplementationOnce(async (target, payload) => {
        await write(target, payload);
        reading = reader.load();
      })
      .mockRejectedValueOnce(new Error('marker failed'));
    await expect(
      stageRebuild(undefined, async (batch) => {
        await store.replaceEvent(
          key.subSessionId,
          new Map([[2, [stop({ id: 2 })]]]),
          batch
        );
        batch.stage(path.join(tmpDir, 'marker'), 'done');
      })
    ).rejects.toThrow('marker failed');
    expect(await reading).toBe(true);
    expect(reader.get(key)?.stops).toEqual([stop()]);
  });

  it('saves finished stops and reads them back after a restart', async () => {
    const store = createPitStopHistoryStore(file);
    await store.load();
    store.save(key, { stops: [stop(), stop({ id: 2, exitTime: null })] });
    await store.flush();

    const reopened = createPitStopHistoryStore(file);
    await reopened.load();
    expect(reopened.get(key)).toEqual({ stops: [stop()] });
    expect(reopened.get({ ...key, sessionNum: 1 })).toBeNull();
  });

  it('retains mixed tyres and interrupted stops across restarts', async () => {
    const store = createPitStopHistoryStore(file);
    await store.load();
    const saved = stop({
      wheelsIn: [1, 1, 0, 0],
      wheelsOut: [0, 0, 1, 1],
      interrupted: true,
      endedWithSession: true,
    });
    store.save(key, { stops: [saved] });
    await store.flush();
    const reopened = createPitStopHistoryStore(file);
    await reopened.load();
    expect(reopened.get(key)).toEqual({ stops: [saved] });
  });

  it('keeps the league class positions recorded with a stop', async () => {
    const store = createPitStopHistoryStore(file);
    await store.load();
    const leagueStop = stop({
      leagueClass: 'cup/pro',
      leagueClassPositionIn: 1,
      leagueClassPositionOut: 2,
    });
    store.save(key, { stops: [leagueStop] });
    await store.flush();

    const reopened = createPitStopHistoryStore(file);
    await reopened.load();
    expect(reopened.get(key)).toEqual({ stops: [leagueStop] });
  });

  it('keeps a stop whose league positions are damaged, without them', async () => {
    const store = createPitStopHistoryStore(file);
    await store.load();
    store.save(key, {
      stops: [
        stop({
          leagueClass: 'cup/pro',
          leagueClassPositionIn: 1,
          leagueClassPositionOut: 2,
        }),
      ],
    });
    await store.flush();
    fs.writeFileSync(
      file,
      fs
        .readFileSync(file, 'utf-8')
        .replace(/"leagueClassPositionIn":\s*1/, '"leagueClassPositionIn":"x"')
    );

    const reopened = createPitStopHistoryStore(file);
    await reopened.load();
    expect(reopened.get(key)).toEqual({ stops: [stop()] });
  });

  it('keeps only the most recent sessions', async () => {
    let clock = 0;
    const store = createPitStopHistoryStore(file, () => ++clock);
    await store.load();
    for (let i = 1; i <= MAX_PIT_STOP_HISTORY_SESSIONS + 2; i += 1) {
      store.save({ subSessionId: i, sessionNum: 0 }, { stops: [stop()] });
    }
    await store.flush();

    const reopened = createPitStopHistoryStore(file);
    await reopened.load();
    expect(reopened.get({ subSessionId: 1, sessionNum: 0 })).toBeNull();
    expect(
      reopened.get({
        subSessionId: MAX_PIT_STOP_HISTORY_SESSIONS + 2,
        sessionNum: 0,
      })?.stops
    ).toHaveLength(1);
  });

  it('ignores a damaged file', async () => {
    fs.writeFileSync(file, '{"version":1,"sessions":[{"bad":true}]}');
    const store = createPitStopHistoryStore(file);
    await store.load();
    expect(store.get(key)).toBeNull();
  });

  it('warns and starts empty when the file is not JSON', async () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    fs.writeFileSync(file, 'not json');
    const store = createPitStopHistoryStore(file);
    await store.load();
    expect(store.get(key)).toBeNull();
    expect(warn).toHaveBeenCalled();
  });

  it('does not replace an unreadable history file when a new stop arrives', async () => {
    vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    fs.writeFileSync(file, 'damaged history');
    const store = createPitStopHistoryStore(file);
    expect(await store.load()).toBe(false);
    store.save(key, { stops: [stop()] });
    await store.flush();
    expect(fs.readFileSync(file, 'utf8')).toBe('damaged history');
  });

  it('imports the legacy log conservatively and writes tyre summaries to the new file', async () => {
    const modern = path.join(tmpDir, 'pit-stop-history-v2.json');
    const legacy = JSON.stringify({
      version: 1,
      sessions: [
        {
          ...key,
          savedAt: 1,
          stops: [stop(), stop({ id: 2, classPositionOut: 0 })],
        },
      ],
    });
    fs.writeFileSync(file, legacy);
    const store = createPitStopHistoryStore(modern, Date.now, file);
    expect(await store.load()).toBe(true);
    expect(store.get(key)).toEqual({
      stops: [
        stop(),
        stop({ id: 2, classPositionOut: 0, completionUnknown: true }),
      ],
    });
    const archive = {
      stops: [stop()],
      tyres: {
        3: {
          count: 4002,
          all: [0, [0, 0, 1, 1]],
          changes: [0],
          lastExit: [0, 0, 1, 1],
        },
      },
    };
    store.save(key, archive);
    await store.flush();
    expect(fs.readFileSync(file, 'utf8')).toBe(legacy);
    const reopened = createPitStopHistoryStore(modern, Date.now, file);
    expect(await reopened.load()).toBe(true);
    expect(reopened.get(key)).toEqual(archive);
  });

  it('keeps a failed write pending, so the next flush saves it', async () => {
    vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const blocked = path.join(tmpDir, 'blocked');
    fs.writeFileSync(blocked, '');
    const target = path.join(blocked, 'pit-stop-history.json');
    const store = createPitStopHistoryStore(target);
    store.save(key, { stops: [stop()] });
    await store.flush();
    fs.rmSync(blocked);
    await store.flush();

    const reopened = createPitStopHistoryStore(target);
    await reopened.load();
    expect(reopened.get(key)).toEqual({ stops: [stop()] });
  });
});

it('clears old pit sessions only for the rebuilt event', async () => {
  const store = createPitStopHistoryStore(file);
  for (const subSessionId of [123, 456])
    store.save({ subSessionId, sessionNum: 0 }, { stops: [stop()] });
  await store.replaceEvent(123, new Map());
  const reopened = createPitStopHistoryStore(file);
  await reopened.load();
  expect(reopened.get({ subSessionId: 123, sessionNum: 0 })).toBeNull();
  expect(reopened.get({ subSessionId: 456, sessionNum: 0 })?.stops).toEqual([
    stop(),
  ]);
});
