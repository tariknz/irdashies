import type { LmuDriverRating, LmuTieredRank } from '@irdashies/types';
import { LMU_TIERED_RANKS } from '@irdashies/types';

/**
 * Estimates an LMU rank pair from the races on the local disk.
 *
 * **An estimate, not the official figure.** The game's DR and SR are computed
 * server-side from a formula Studio 397 has not published, over results no
 * local file carries. What the local results do carry is each driver's class
 * finishing position, their contacts and their track-limit points, and from
 * those this model produces the same named ranks the renderer already draws:
 *
 * - Driver rating: the mean of the driver's finishing *percentile* within
 *   their class over their recent races -- 1 for winning a full grid, 0 for
 *   last, 0.5 for dead centre. The mean over the last `RACES_KEPT` races is
 *   the whole signal; no recency weighting, because a 12-race window is
 *   already short enough for an improving driver to show.
 * - Safety rating: the same mean, over a per-race cleanliness score that
 *   starts at 1 for an untouched race and loses 15% per contact episode and
 *   5% per track-limit point. Contact-based, because a race's results XML
 *   reports contacts but not the consequences the officials weigh, so a
 *   light rub and a crash cost the same.
 *
 * Both are mapped onto the 12 buckets Bronze..Platinum x 3 tiers linearly,
 * with one half-bucket downward shift on driver rating. That shift is
 * calibration against a known player -- finish percentiles read Silver 1
 * where the official DR was Bronze 3 -- and reflects that finishing
 * percentile overstates DR: Elo head-to-head already parks you among
 * drivers of your own strength, so a mid-pack finish there is not evidence
 * of a mid-pack rank overall.
 *
 * Kept as one pure function over a small immutable record so every threshold
 * is testable and nothing here touches IO, the clock or the logger.
 */

/** Races per driver held in the store and seen by this model. */
export const RACES_KEPT = 12;

/** Races before a driver is rated at all. Fewer carry more noise than signal. */
export const MIN_RACES = 3;

/** One race as this driver lived it, already canonicalised by name. */
export interface LmuRaceOutcome {
  /** Epoch ms, used only to keep the newest `RACES_KEPT` races. */
  at: number;
  /** Drivers in the driver's class, themselves included. */
  classSize: number;
  /** 1-based class finishing position; absent for a DNF. */
  classPosition?: number;
  contacts: number;
  trackLimitPoints: number;
  laps: number;
}

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

/**
 * The finishing percentile a race is worth, or undefined when the race
 * carries no ordering signal: a DNF, or a class the driver had to themselves.
 */
const finishPercentile = (outcome: LmuRaceOutcome): number | undefined => {
  if (outcome.classPosition === undefined) return undefined;
  if (outcome.classSize < 2 || outcome.classPosition < 1) return undefined;
  if (outcome.classPosition > outcome.classSize) return undefined;
  return (outcome.classSize - outcome.classPosition) / (outcome.classSize - 1);
};

/**
 * How clean a race was, 0 to 1.
 *
 * One contact episode costs 15% of the range and a track-limit point 5%.
 * Calibrated against a known player's official SR (Gold 3) whose recent
 * races had a contact in most of them: the first version, at a third of the
 * range per incident, read Silver 1. A contact is usually a rub, not a
 * crash, and the parser now counts each collision once rather than once per
 * report, so the weight has to be gentler to match.
 */
const cleanliness = (outcome: LmuRaceOutcome): number => {
  const penalty = 0.15 * outcome.contacts + 0.05 * outcome.trackLimitPoints;
  return clamp01(1 - penalty);
};

/**
 * Half-bucket downward shift on driver rating; see the header comment for
 * why. Safety rating needs none: its score is already the calibrated one.
 */
const DR_BUCKET_OFFSET = 0.5;

/** Maps a 0..1 score onto the 12 buckets Bronze 1 .. Platinum 3. */
const rankFromScore = (
  score: number,
  bucketOffset = 0
): {
  driverRank: LmuTieredRank;
  driverTier: number;
  progress: number;
} => {
  const scaled = clamp01(score) * 12 - bucketOffset;
  const bucket = Math.min(11, Math.max(0, Math.floor(scaled)));
  return {
    driverRank: LMU_TIERED_RANKS[Math.floor(bucket / 3)],
    driverTier: (bucket % 3) + 1,
    progress: Math.min(100, Math.max(0, (scaled - bucket) * 100)),
  };
};

/**
 * The estimated rank pair for a driver's recent races, or undefined when
 * there is not enough history to say anything.
 *
 * Driver rating needs `MIN_RACES` finished races and safety rating needs
 * `MIN_RACES` races with laps; the two are independent, so a driver who has
 * finished twice and DNFed once has a safety rating and no driver rating.
 */
export function estimateLmuRating(
  outcomes: readonly LmuRaceOutcome[]
): LmuDriverRating | undefined {
  const recent = outcomes.slice(-RACES_KEPT);

  const percentiles = recent
    .map(finishPercentile)
    .filter((value): value is number => value !== undefined);
  const skills = recent.filter((outcome) => outcome.laps > 0).map(cleanliness);

  const driver =
    percentiles.length >= MIN_RACES
      ? rankFromScore(
          percentiles.reduce((sum, value) => sum + value, 0) /
            percentiles.length,
          DR_BUCKET_OFFSET
        )
      : undefined;
  const safety =
    skills.length >= MIN_RACES
      ? rankFromScore(
          skills.reduce((sum, value) => sum + value, 0) / skills.length
        )
      : undefined;

  if (!driver && !safety) return undefined;
  return {
    driverRank: driver?.driverRank,
    driverTier: driver?.driverTier,
    driverProgress: driver?.progress,
    safetyRank: safety?.driverRank,
    safetyTier: safety?.driverTier,
  };
}
