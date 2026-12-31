import { createHash } from 'node:crypto';
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import type { LmuRaceOutcome } from './model';
import { RACES_KEPT } from './model';
import logger from '../../logger';

/**
 * The estimated ratings' history, kept on disk between sessions.
 *
 * Its own file rather than the raceos cache (driverRatings.ts): that one
 * stores *service answers* with a half-hour TTL and feeds the replay
 * anonymiser, and overloading it would have a replay bake an estimate into a
 * tape as though it were an official figure. This one stores *observations*
 * -- the races the user's own LMU has written to this machine -- which are
 * additive and never expire.
 *
 * Driver entries are keyed by `storageKey` below rather than by the name
 * itself, so this file holds no readable names at rest. The join is exact
 * all the same: one name, one hash.
 *
 * A file ledger sits beside the driver history so a scan re-parses only the
 * results written since the last one. Results XMLs are written once by the
 * sim, so a file whose mtime changed is re-parsed and its race folded in a
 * second time; the cost is a slightly doubled race in a driver's window,
 * shortcut: accepted until the sim is seen rewriting results in place.
 */

const FILE_NAME = 'lmu-local-ratings.json';

/**
 * The storage key for a driver name: the SHA-256 of the canonical name.
 *
 * Unsalted, and weaker than a hash sounds: a name is low-entropy, and anyone
 * holding both this file and a list of candidate names can hash the list and
 * match. The point is that our own artifact carries no readable names -- a
 * file moved off this machine names nobody -- not protection from someone who
 * already knows whom to look for. The names remain in the results files the
 * sim itself wrote, which this code only reads.
 */
export const storageKey = (driver: string): string =>
  createHash('sha256').update(driver, 'utf8').digest('hex');

/** Cap on stored drivers, oldest evicted first, matching the raceos cache. */
const MAX_DRIVERS = 2000;

const WRITE_DEBOUNCE_MS = 1000;

interface PersistedDriver {
  races: LmuRaceOutcome[];
  at: number;
}

interface PersistedLocalRatings {
  /** 3: hashed driver keys plus joker marks and the local player's key. */
  version: 3;
  drivers: Record<string, PersistedDriver>;
  /** Results file name to mtime ms, as last parsed. */
  files: Record<string, number>;
  /** Race `at` timestamps marked as event jokers, left out of the estimate. */
  jokers: number[];
  /** `storageKey` of the local player, learned from `<isPlayer>1</isPlayer>`. */
  playerKey?: string;
}

const isOutcome = (value: unknown): value is LmuRaceOutcome => {
  if (!value || typeof value !== 'object') return false;
  const outcome = value as Partial<LmuRaceOutcome>;
  if (typeof outcome.at !== 'number' || !Number.isFinite(outcome.at))
    return false;
  if (typeof outcome.classSize !== 'number') return false;
  if (typeof outcome.contacts !== 'number') return false;
  if (typeof outcome.trackLimitPoints !== 'number') return false;
  if (typeof outcome.laps !== 'number') return false;
  return (
    outcome.classPosition === undefined ||
    typeof outcome.classPosition === 'number'
  );
};

const emptyPersisted = (): PersistedLocalRatings => ({
  version: 3,
  drivers: {},
  files: {},
  jokers: [],
});

const sanitize = (
  value: unknown,
  empty: PersistedLocalRatings
): PersistedLocalRatings => {
  if (!value || typeof value !== 'object') return empty;
  const persisted = value as Partial<PersistedLocalRatings>;
  // Version 1 was keyed by raw names and version 2 holds neither joker marks
  // nor the player key, so neither can take part in the current estimate.
  if (persisted.version !== 3) return empty;
  const drivers: Record<string, PersistedDriver> = {};
  if (persisted.drivers && typeof persisted.drivers === 'object') {
    for (const [name, driver] of Object.entries(persisted.drivers)) {
      if (!driver || typeof driver !== 'object') continue;
      const entry = driver as Partial<PersistedDriver>;
      if (!Array.isArray(entry.races)) continue;
      const races = entry.races.filter(isOutcome);
      if (races.length === 0) continue;
      drivers[name] = { races, at: entry.at ?? races[races.length - 1].at };
    }
  }
  const files: Record<string, number> = {};
  if (persisted.files && typeof persisted.files === 'object') {
    for (const [name, mtime] of Object.entries(persisted.files)) {
      if (typeof mtime === 'number' && Number.isFinite(mtime))
        files[name] = mtime;
    }
  }
  const jokers = Array.isArray(persisted.jokers)
    ? persisted.jokers.filter(
        (at): at is number => typeof at === 'number' && Number.isFinite(at)
      )
    : [];
  const playerKey =
    typeof persisted.playerKey === 'string' ? persisted.playerKey : undefined;
  return { version: 3, drivers, files, jokers, playerKey };
};

export interface LmuLocalRatingStore {
  /**
   * The driver's kept races, newest last, or undefined when never seen.
   * The same array instance the store holds: callers must not mutate it.
   */
  outcomes(driver: string): readonly LmuRaceOutcome[] | undefined;
  /** Folds one race in, keeping only the newest `RACES_KEPT`. */
  recordRace(driver: string, outcome: LmuRaceOutcome): void;
  /** Mtime of a results file as last parsed, or undefined when new. */
  fileMtime(name: string): number | undefined;
  markFile(name: string, mtimeMs: number): void;
  /** Whether this race timestamp is marked as an event joker. */
  isJoker(at: number): boolean;
  /** Marks or unmarks one race as an event joker. */
  setJoker(at: number, joker: boolean): void;
  /** `storageKey` of the local player, learned from the results files. */
  playerKey(): string | undefined;
  /** Records the local player's name, hashed. */
  setPlayer(driver: string): void;
  /** The local player's kept races, newest last, when known. */
  playerOutcomes(): readonly LmuRaceOutcome[] | undefined;
  /** Reads the file once. Later calls are no-ops. */
  load(): Promise<void>;
  /** Writes any pending change now. */
  flush(): Promise<void>;
  size(): number;
}

export function createLmuLocalRatingStore(
  storageDir?: string
): LmuLocalRatingStore {
  let persisted: PersistedLocalRatings = emptyPersisted();
  let dirty = false;
  let loaded = false;
  let timer: NodeJS.Timeout | undefined;
  let writing: Promise<void> = Promise.resolve();

  const filePath = () => path.join(storageDir ?? getStorageDir(), FILE_NAME);

  const prune = () => {
    const kept = Object.entries(persisted.drivers)
      .sort((a, b) => b[1].at - a[1].at)
      .slice(0, MAX_DRIVERS);
    persisted = {
      ...persisted,
      drivers: Object.fromEntries(kept),
    };
  };

  const write = async () => {
    dirty = false;
    prune();
    // Serialised behind the previous write so two flushes cannot interleave
    // on the same file, exactly as the raceos cache does it.
    writing = writing
      .catch(() => undefined)
      .then(async () => {
        try {
          await fsp.writeFile(filePath(), JSON.stringify(persisted), 'utf8');
        } catch (e) {
          logger.warn('[localRatings] Failed to persist rating history', e);
        }
      });
    await writing;
  };

  const schedule = () => {
    dirty = true;
    if (timer) return;
    timer = setTimeout(() => {
      timer = undefined;
      void write();
    }, WRITE_DEBOUNCE_MS);
    // Never hold the process open for a history write.
    timer.unref?.();
  };

  return {
    outcomes(driver) {
      return persisted.drivers[storageKey(driver)]?.races;
    },

    recordRace(driver, outcome) {
      const key = storageKey(driver);
      const existing = persisted.drivers[key]?.races ?? [];
      const races = [...existing, outcome].slice(-RACES_KEPT);
      // Mutate the internal index rather than copying every driver on each
      // entrant: a backfill folds a whole grid per race, and a full copy per
      // entrant blocks the telemetry loop.
      persisted.drivers[key] = { races, at: outcome.at };
      schedule();
    },

    fileMtime(name) {
      return persisted.files[name];
    },

    markFile(name, mtimeMs) {
      persisted = {
        ...persisted,
        files: { ...persisted.files, [name]: mtimeMs },
      };
      schedule();
    },

    isJoker(at) {
      return persisted.jokers.includes(at);
    },

    setJoker(at, joker) {
      if (!Number.isFinite(at) || joker === persisted.jokers.includes(at)) {
        return;
      }
      const jokers = joker
        ? [...persisted.jokers, at]
        : persisted.jokers.filter((value) => value !== at);
      persisted = { ...persisted, jokers };
      schedule();
    },

    playerKey() {
      return persisted.playerKey;
    },

    setPlayer(driver) {
      const key = storageKey(driver);
      if (key === persisted.playerKey) return;
      persisted = { ...persisted, playerKey: key };
      schedule();
    },

    playerOutcomes() {
      const key = persisted.playerKey;
      return key ? persisted.drivers[key]?.races : undefined;
    },

    async load() {
      if (loaded) return;
      loaded = true;
      try {
        const text = await fsp.readFile(filePath(), 'utf8');
        persisted = sanitize(JSON.parse(text), emptyPersisted());
      } catch {
        // No file yet, or unreadable. Either way an empty history is
        // correct: the scan will rebuild it from the results on disk.
        persisted = emptyPersisted();
      }
    },

    async flush() {
      if (timer) {
        clearTimeout(timer);
        timer = undefined;
      }
      if (dirty) await write();
      else await writing;
    },

    size: () => Object.keys(persisted.drivers).length,
  };
}

/**
 * One store per storage directory for the whole process: the LMU bridge and
 * the Settings IPC handler must see the same in-memory history, or a joker
 * toggle would be written by one instance while the other kept estimating
 * without it.
 */
const sharedStores = new Map<string, LmuLocalRatingStore>();

export const getSharedLmuLocalRatingStore = (
  storageDir?: string
): LmuLocalRatingStore => {
  const key = path.resolve(storageDir ?? getStorageDir());
  const existing = sharedStores.get(key);
  if (existing) return existing;
  const store = createLmuLocalRatingStore(storageDir);
  sharedStores.set(key, store);
  return store;
};

function getStorageDir(): string {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { app } = require('electron') as typeof import('electron');
  return app.getPath('userData');
}
