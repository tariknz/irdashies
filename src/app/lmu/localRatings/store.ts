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
 * A file ledger sits beside the driver history so a scan re-parses only the
 * results written since the last one. Results XMLs are written once by the
 * sim, so a file whose mtime changed is re-parsed and its race folded in a
 * second time; the cost is a slightly doubled race in a driver's window,
 * shortcut: accepted until the sim is seen rewriting results in place.
 */

const FILE_NAME = 'lmu-local-ratings.json';

/** Cap on stored drivers, oldest evicted first, matching the raceos cache. */
const MAX_DRIVERS = 2000;

const WRITE_DEBOUNCE_MS = 1000;

interface PersistedDriver {
  races: LmuRaceOutcome[];
  at: number;
}

interface PersistedLocalRatings {
  version: 1;
  drivers: Record<string, PersistedDriver>;
  /** Results file name to mtime ms, as last parsed. */
  files: Record<string, number>;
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

const sanitize = (value: unknown): PersistedLocalRatings => {
  if (!value || typeof value !== 'object')
    return { version: 1, drivers: {}, files: {} };
  const persisted = value as Partial<PersistedLocalRatings>;
  if (persisted.version !== 1) return { version: 1, drivers: {}, files: {} };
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
  return { version: 1, drivers, files };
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
  /** Reads the file. Resolves even when it is missing or corrupt. */
  load(): Promise<void>;
  /** Writes any pending change now. */
  flush(): Promise<void>;
  size(): number;
}

export function createLmuLocalRatingStore(
  storageDir?: string
): LmuLocalRatingStore {
  let persisted: PersistedLocalRatings = {
    version: 1,
    drivers: {},
    files: {},
  };
  let dirty = false;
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
      return persisted.drivers[driver]?.races;
    },

    recordRace(driver, outcome) {
      const existing = persisted.drivers[driver]?.races ?? [];
      const races = [...existing, outcome].slice(-RACES_KEPT);
      persisted = {
        ...persisted,
        drivers: {
          ...persisted.drivers,
          [driver]: { races, at: outcome.at },
        },
      };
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

    async load() {
      try {
        const text = await fsp.readFile(filePath(), 'utf8');
        persisted = sanitize(JSON.parse(text));
      } catch {
        // No file yet, or unreadable. Either way an empty history is
        // correct: the scan will rebuild it from the results on disk.
        persisted = { version: 1, drivers: {}, files: {} };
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

function getStorageDir(): string {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { app } = require('electron') as typeof import('electron');
  return app.getPath('userData');
}
