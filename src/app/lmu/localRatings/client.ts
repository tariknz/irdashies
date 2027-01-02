import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import type { LmuDriverRating } from '@irdashies/types';
import logger from '../../logger';
import type { LmuRaceOutcome } from './model';
import { estimateLmuRating } from './model';
import { canonicalDriverName } from './parser';
import { findLmuResultsDir } from './resultsDir';
import { createLmuLocalRatingStore, storageKey } from './store';
import type { LmuLocalRatingStore } from './store';
import { parseLmuResultsXml } from './parser';

/**
 * LMU driver ratings estimated from the results on the local disk, standing
 * in for the rating service the bridge once used.
 *
 * The bridge's rating join is three calls -- names in on the session poll
 * (`request`), a rating back synchronously while a snapshot is built
 * (`get`), a reset on session change -- and this client keeps exactly that
 * contract with no service behind it. Nothing here is on a render path:
 *
 * - `request` is a nudge, not a query. It checks the results directory for
 *   files the store's ledger has not seen and returns at once; parsing happens
 *   on this client's own microtask turns, batched so a first-run backfill of
 *   hundreds of files cannot stall the session loop.
 * - `get` is a map lookup plus a mean over at most a dozen numbers.
 * - `reset` is a no-op: the history is derived from the disk, not from the
 *   session, so there is nothing session-scoped to drop.
 *
 * All IO and the clock are injected, so the whole client is testable with no
 * sim, no Steam and no real files.
 */

/** How often `request` may look at the directory. One session poll is 500 ms. */
export const SCAN_MIN_INTERVAL_MS = 30_000;

/** Files parsed between yields, so a backfill yields to the event loop. */
const SCAN_BATCH_SIZE = 20;

const yieldToLoop = () =>
  new Promise<void>((resolve) => {
    setImmediate(resolve);
  });

export interface LmuLocalRatingClientOptions {
  /** Where the history is persisted; the app's userData by default. */
  storageDir?: string;
  /**
   * The store to use. Injected by the bridge so the Settings window and the
   * session loop share one in-memory history and a joker toggle is seen.
   */
  store?: LmuLocalRatingStore;
  /**
   * LMU's results directory. Resolved from Steam by default; injected by
   * tests, which have no Steam.
   */
  resultsDir?: string;
  /** Fired when new races have been folded in, so the session republishes. */
  onResolved?: () => void;
  now?: () => number;
  /** Overridden only by tests, to avoid waiting out the real interval. */
  scanMinIntervalMs?: number;
}

export interface LmuLocalRatingClient {
  /**
   * A rating already estimated for this driver name, or undefined.
   *
   * Synchronous and allocation-light: the session mapper calls it once per
   * driver while building a snapshot and must never await. The name is
   * canonicalised here, so callers pass whatever the sim gave them.
   */
  get(driverName: string): LmuDriverRating | undefined;
  /**
   * Nudges a scan of the results directory. Returns at once; anything the
   * scan finds lands in the store and `onResolved` fires.
   */
  request(driverNames: readonly string[]): void;
  /** A no-op: the history belongs to the disk, not the session. */
  reset(): void;
  /**
   * Loads the history and starts the first scan. Awaited by the bridge
   * before the session loop starts, so the first grid is matched against
   * what the last session already learned.
   */
  load(): Promise<void>;
}

export function createLmuLocalRatingClient({
  storageDir,
  store: injectedStore,
  resultsDir,
  onResolved,
  now = Date.now,
  scanMinIntervalMs = SCAN_MIN_INTERVAL_MS,
}: LmuLocalRatingClientOptions): LmuLocalRatingClient {
  const store = injectedStore ?? createLmuLocalRatingStore(storageDir);
  let dir: string | undefined = resultsDir;
  /** Undefined until the first scan has been asked for. */
  let lastScanAt = 0;
  let scanning: Promise<void> | undefined;

  const scan = async (): Promise<void> => {
    lastScanAt = now();
    if (!dir) return;
    let entries;
    try {
      entries = await fsp.readdir(dir);
    } catch (e) {
      logger.warn('[localRatings] Cannot read the results directory', e);
      return;
    }
    const xmlNames = entries.filter((name) => name.endsWith('.xml'));
    if (xmlNames.length === 0) return;

    // Stats before parses: a file is only read when its mtime is new to the
    // ledger, so an unchanged history costs one stat per file and no parsing.
    const changed: { name: string; mtimeMs: number }[] = [];
    for (const name of xmlNames) {
      try {
        const stat = await fsp.stat(path.join(dir, name));
        if (stat.mtimeMs > (store.fileMtime(name) ?? -1)) {
          changed.push({ name, mtimeMs: stat.mtimeMs });
        }
      } catch {
        // Deleted between readdir and stat; nothing to do about it.
      }
    }
    if (changed.length === 0) return;

    // Oldest first, so a driver's kept races stay in the order they happened.
    changed.sort((a, b) => a.mtimeMs - b.mtimeMs);
    let folded = 0;
    for (let index = 0; index < changed.length; index += 1) {
      const { name, mtimeMs } = changed[index];
      try {
        const text = await fsp.readFile(path.join(dir, name), 'utf8');
        const race = parseLmuResultsXml(text);
        if (race) {
          for (const driver of race.drivers) {
            const outcome: LmuRaceOutcome = {
              at: mtimeMs,
              classSize: driver.classSize,
              classPosition: driver.classPosition,
              contacts: driver.contacts,
              trackLimitPoints: driver.trackLimitPoints,
              laps: driver.laps,
            };
            store.recordRace(driver.name, outcome);
            if (driver.isPlayer) store.setPlayer(driver.name);
          }
          folded += 1;
        }
        // Marked whether parsed or not: a file this build cannot read will
        // not become readable, and re-reading it every scan would only log.
        store.markFile(name, mtimeMs);
      } catch (e) {
        logger.warn(`[localRatings] Failed to read results file ${name}`, e);
      }
      if (index % SCAN_BATCH_SIZE === SCAN_BATCH_SIZE - 1) {
        await yieldToLoop();
      }
    }

    if (folded > 0) {
      // Persisted now rather than left to the debounce: a scan is rare and
      // its work is expensive enough to be worth keeping on a crash.
      await store.flush();
      onResolved?.();
    }
  };

  const startScan = () => {
    if (scanning) return;
    scanning = scan()
      .catch((e) => {
        logger.warn('[localRatings] Scan failed', e);
      })
      .finally(() => {
        scanning = undefined;
      });
  };

  const requestScan = () => {
    if (scanning) return;
    if (now() - lastScanAt < scanMinIntervalMs) return;
    startScan();
  };

  return {
    get(driverName) {
      const name = canonicalDriverName(driverName);
      const outcomes = store.outcomes(name);
      if (!outcomes) return undefined;
      const isPlayer =
        store.playerKey() !== undefined &&
        store.playerKey() === storageKey(name);
      const counted = isPlayer
        ? outcomes.filter((outcome) => !store.isJoker(outcome.at))
        : outcomes;
      return estimateLmuRating(counted);
    },

    request() {
      requestScan();
    },

    // Nothing to drop: the history belongs to the disk, not the session.
    reset() {
      // Deliberately empty; see the comment above.
    },

    async load() {
      await store.load();
      if (!dir) dir = await findLmuResultsDir();
      if (dir) {
        logger.info(
          `[localRatings] Estimating LMU ranks from results in ${dir}`
        );
      } else {
        logger.info(
          '[localRatings] No LMU results directory found; no estimated ranks'
        );
        return;
      }
      // The first scan runs behind load() rather than delaying it: a first
      // backfill can read hundreds of files, and the standings should not
      // wait for it. It shares the in-flight guard so a session poll cannot
      // start a second scan over the same files before this one marks them.
      startScan();
    },
  };
}
