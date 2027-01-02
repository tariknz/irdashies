import { normaliseNationality } from './nationality';
import type { LmuRestTransport } from './rest/poller';

/**
 * The player's nationality offline, from the profile LMU keeps in the game.
 *
 * `/rest/multiplayer/teams` has the nationalities of an online grid; offline
 * this is the only one there is, and where LMU's own menu takes it from. It
 * is shown as LMU gives it and never saved.
 *
 * Asked through the transport directly rather than as a poller task, so the
 * replay recorder does not store it: the answer also holds the player's name.
 */
export const LMU_PROFILE_PATH = '/rest/profile/profileInfo/getProfileInfo';

/** LMU's REST server can start after its shared memory. */
export const PROFILE_RETRY_MS = 10_000;
const MAX_ATTEMPTS = 6;

export interface LmuOwnNationality {
  /** The country LMU last gave; undefined for none, or before an answer. */
  get(): string | undefined;
  /** Takes each session poll, and when offline asks LMU until it has one. */
  observe(grid: { readonly gameMode?: number }, now: number): void;
  /** Asks again, for a new session. The last answer stays until the next. */
  restart(): void;
}

const nationalityIn = (body: string): string | undefined => {
  try {
    const profile: unknown = JSON.parse(body);
    if (!profile || typeof profile !== 'object') return undefined;
    return normaliseNationality(
      (profile as Record<string, unknown>).nationality
    );
  } catch {
    return undefined;
  }
};

export const createLmuOwnNationality = ({
  transport,
  onChange,
  logger,
}: {
  transport: LmuRestTransport;
  onChange: () => void;
  logger?: { info(message: string): void };
}): LmuOwnNationality => {
  let country: string | undefined;
  let answered = false;
  let attempts = 0;
  let nextAt = Number.NEGATIVE_INFINITY;
  /** Goes up at each restart, so a late answer cannot settle the new one. */
  let round = 0;
  let lastReport: string | undefined;

  const ask = async () => {
    const startedIn = round;
    const response = await transport(LMU_PROFILE_PATH);
    if (!response.ok || startedIn !== round) return;
    const next = nationalityIn(response.body);
    // One without a country is not final: LMU can fill it in a little later.
    answered = next !== undefined;
    const report = next ?? 'none';
    if (report !== lastReport) {
      lastReport = report;
      logger?.info(`[lmuOwnNationality] In LMU's profile: ${report}`);
    }
    if (next === country) return;
    country = next;
    onChange();
  };

  return {
    get: () => country,
    observe({ gameMode }, now) {
      if ((gameMode ?? 0) !== 0) return;
      if (answered || attempts >= MAX_ATTEMPTS || now < nextAt) return;
      attempts += 1;
      nextAt = now + PROFILE_RETRY_MS;
      // The transport resolves whatever happens; a failure is just no answer.
      void ask().catch(() => undefined);
    },
    restart() {
      round += 1;
      answered = false;
      attempts = 0;
      nextAt = Number.NEGATIVE_INFINITY;
    },
  };
};
