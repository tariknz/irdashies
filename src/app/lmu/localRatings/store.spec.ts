import * as fsp from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createLmuLocalRatingStore, storageKey } from './store';
import { RACES_KEPT, type LmuRaceOutcome } from './model';

let dir: string;
let clock = 1_000_000;
const now = () => clock;

beforeEach(async () => {
  clock = 1_000_000;
  dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'irdashies-local-ratings-'));
});

afterEach(async () => {
  await fsp.rm(dir, { recursive: true, force: true });
});

const outcome = (at: number, classPosition = 1): LmuRaceOutcome => ({
  at,
  classSize: 4,
  classPosition,
  contacts: 0,
  trackLimitPoints: 0,
  laps: 30,
});

describe('local rating store', () => {
  it('keeps a race and reads it back after a reload', async () => {
    const store = createLmuLocalRatingStore(dir);
    store.recordRace('Alma#1234', outcome(now()));
    store.markFile('race1.xml', 123);
    await store.flush();

    const reloaded = createLmuLocalRatingStore(dir);
    await reloaded.load();
    expect(reloaded.outcomes('Alma#1234')).toHaveLength(1);
    expect(reloaded.fileMtime('race1.xml')).toBe(123);
    // A name never seen is absent, not empty: the client reads that as
    // "no history", which is the state the model stays silent for.
    expect(reloaded.outcomes('Stranger#1')).toBeUndefined();
  });

  it('keeps every driver index entry while recording races', async () => {
    const store = createLmuLocalRatingStore(dir);
    store.recordRace('Alma#1234', outcome(now()));
    store.recordRace('Bert#55', outcome(now() + 1));
    await store.flush();

    const reloaded = createLmuLocalRatingStore(dir);
    await reloaded.load();
    expect(reloaded.outcomes('Alma#1234')).toHaveLength(1);
    expect(reloaded.outcomes('Bert#55')).toHaveLength(1);
  });

  it('persists no readable driver name', async () => {
    // The point of hashed keys: a file moved off this machine names nobody.
    const store = createLmuLocalRatingStore(dir);
    store.recordRace('Alma#1234', outcome(now()));
    await store.flush();

    const text = await fsp.readFile(
      path.join(dir, 'lmu-local-ratings.json'),
      'utf8'
    );
    expect(text).not.toContain('Alma');
    expect(text).toContain(storageKey('Alma#1234'));
    expect(text).toContain('"version":3');
  });

  it('keeps only the newest races for a driver', async () => {
    const store = createLmuLocalRatingStore(dir);
    for (let index = 0; index < RACES_KEPT + 3; index += 1) {
      store.recordRace('Alma#1234', outcome(now() + index * 60_000, 4));
    }
    await store.flush();

    const reloaded = createLmuLocalRatingStore(dir);
    await reloaded.load();
    const races = reloaded.outcomes('Alma#1234') ?? [];
    expect(races).toHaveLength(RACES_KEPT);
    // The kept races are the newest ones.
    expect(races[0].at).toBe(now() + 3 * 60_000);
  });

  it('starts empty on a missing file', async () => {
    const store = createLmuLocalRatingStore(dir);
    await store.load();
    expect(store.size()).toBe(0);
  });

  it('starts empty on a corrupt file, keeping the scan rebuilding it', async () => {
    await fsp.writeFile(
      path.join(dir, 'lmu-local-ratings.json'),
      '{oops',
      'utf8'
    );
    const store = createLmuLocalRatingStore(dir);
    await store.load();
    expect(store.size()).toBe(0);
  });

  it('starts empty on a version 1 file, whose name keys nothing can match', async () => {
    // Version 1 was keyed by raw names; a hashed lookup never finds them,
    // so the file is discarded rather than carried as dead weight.
    await fsp.writeFile(
      path.join(dir, 'lmu-local-ratings.json'),
      JSON.stringify({
        version: 1,
        drivers: { 'Alma#1234': { races: [outcome(5)], at: 5 } },
        files: {},
      }),
      'utf8'
    );
    const store = createLmuLocalRatingStore(dir);
    await store.load();
    expect(store.size()).toBe(0);
    expect(store.outcomes('Alma#1234')).toBeUndefined();
  });

  it('starts empty on a version 2 file, which has no joker or player data', async () => {
    await fsp.writeFile(
      path.join(dir, 'lmu-local-ratings.json'),
      JSON.stringify({
        version: 2,
        drivers: { [storageKey('Alma#1234')]: { races: [outcome(5)], at: 5 } },
        files: {},
      }),
      'utf8'
    );
    const store = createLmuLocalRatingStore(dir);
    await store.load();
    expect(store.size()).toBe(0);
  });

  it('keeps jokers and the player key across a reload', async () => {
    const store = createLmuLocalRatingStore(dir);
    store.setPlayer('Alma#1234');
    store.recordRace('Alma#1234', outcome(now()));
    store.setJoker(now(), true);
    await store.flush();

    const reloaded = createLmuLocalRatingStore(dir);
    await reloaded.load();
    expect(reloaded.isJoker(now())).toBe(true);
    expect(reloaded.isJoker(now() + 1)).toBe(false);
    expect(reloaded.playerOutcomes()).toHaveLength(1);
  });

  it('unmarks a joker and ignores unknown timestamps', async () => {
    const store = createLmuLocalRatingStore(dir);
    store.setJoker(123, true);
    store.setJoker(123, false);
    expect(store.isJoker(123)).toBe(false);
    expect(store.isJoker(999)).toBe(false);
  });

  it('records the player key only once', async () => {
    const store = createLmuLocalRatingStore(dir);
    store.setPlayer('Alma#1234');
    expect(store.playerKey()).toBe(storageKey('Alma#1234'));
  });

  it('drops malformed entries from a hand-edited file', async () => {
    await fsp.writeFile(
      path.join(dir, 'lmu-local-ratings.json'),
      JSON.stringify({
        version: 3,
        drivers: {
          [storageKey('good')]: { races: [outcome(5)], at: 5 },
          noRaces: { races: 'not-an-array', at: 6 },
          emptyRaces: { races: [], at: 7 },
          notAnObject: 3,
        },
        files: { kept: 1, bad: 'x' },
      }),
      'utf8'
    );
    const store = createLmuLocalRatingStore(dir);
    await store.load();
    expect(store.size()).toBe(1);
    expect(store.outcomes('good')).toHaveLength(1);
    expect(store.fileMtime('kept')).toBe(1);
    expect(store.fileMtime('bad')).toBeUndefined();
  });
});
