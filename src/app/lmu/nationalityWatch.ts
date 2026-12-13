import { isLmuAiEntry, lmuPlayerSlot } from './aiControl';

/**
 * When to ask LMU for the grid's nationalities, and when the asking is done.
 *
 * The sim lists a driver in `/rest/multiplayer/teams` before it has their
 * country: the nationality arrives empty and is filled in a little later. So
 * the payload is worth asking for only around a driver arriving, and only
 * until every driver has a flag. This watches the grid for the first half and
 * answers the second; the REST poller does the asking, in a burst the bridge
 * starts. See the teams task in rest/tasks.ts.
 *
 * Online only. An offline session has no nationalities to fetch, and its AI
 * are named after real people, so a flag found for one would be a stranger's.
 */

/**
 * How long after a driver appears before asking. The teams payload trails the
 * grid, and a grid filling in admits one driver per session poll, so a burst
 * started at once would be started over with every arrival.
 */
export const NATIONALITY_JOIN_DELAY_MS = 1000;

interface GridDriver {
  readonly id: number;
  readonly name: string;
  readonly control?: number;
  readonly isPlayer?: boolean;
}

export interface LmuNationalityGrid {
  /** `mGameMode`: 0 offline, non-zero in multiplayer. */
  readonly gameMode?: number;
  readonly drivers: readonly GridDriver[];
  readonly playerHasVehicle?: boolean;
  readonly playerVehicleIdx?: number;
}

export interface LmuNationalityWatch {
  /**
   * Takes a session poll's grid, and returns true when it holds a driver who
   * was not on the last one -- the cue to start a burst. Always false
   * offline.
   */
  observe(grid: LmuNationalityGrid): boolean;
  /** Whether every driver on the last online grid has a flag in `codes`. */
  complete(codes: Readonly<Record<string, string>> | undefined): boolean;
  /**
   * Whether the last online grid still has a driver without a flag, so an
   * ended burst is worth asking again for. False with no grid to wait on:
   * `complete` is false there too, and asking for nothing would never stop.
   */
  incomplete(codes: Readonly<Record<string, string>> | undefined): boolean;
  /** Forgets every driver, for a new event or a disconnect. */
  reset(): void;
}

export const lmuNationalityFor = (
  codes: Readonly<Record<string, string>> | undefined,
  name: string
): string | undefined => {
  if (!codes) return undefined;
  if (Object.hasOwn(codes, name)) return codes[name];
  const folded = name.toLowerCase();
  const matches = Object.entries(codes).filter(
    ([key]) => key.toLowerCase() === folded
  );
  return matches.length === 1 ? matches[0][1] : undefined;
};

export const createLmuNationalityWatch = (): LmuNationalityWatch => {
  let names: string[] = [];

  const allFlagged = (codes: Readonly<Record<string, string>> | undefined) =>
    names.every((name) => lmuNationalityFor(codes, name) !== undefined);

  return {
    /** True when the grid names a driver the last one did not; false offline. */
    observe(grid) {
      if ((grid.gameMode ?? 0) === 0) {
        // Leaving multiplayer forgets the grid, so joining another server
        // asks again even if the same people are on it.
        names = [];
        return false;
      }
      // Against the last grid, not every driver ever seen: a driver whose
      // flag was still missing when a burst ran out, and who then left, would
      // otherwise never be asked about again on coming back.
      const previous = new Set(names);
      const ownSlot = lmuPlayerSlot(grid);
      names = grid.drivers
        .filter(
          (driver) =>
            driver.name.length > 0 &&
            // The same test the rating lookup uses: an AI entry has no
            // nationality to wait for. See gridUsernames in lmuSdkBridge.ts.
            !isLmuAiEntry({
              control: driver.control,
              isPlayer: driver.isPlayer || driver.id === ownSlot,
            })
        )
        .map((driver) => driver.name);
      return names.some((name) => !previous.has(name));
    },

    /** Whether every driver on the last online grid has a flag. */
    complete(codes) {
      return names.length > 0 && allFlagged(codes);
    },

    /** Whether any driver on the last online grid is still without one. */
    incomplete(codes) {
      return names.length > 0 && !allFlagged(codes);
    },

    reset() {
      names = [];
    },
  };
};
