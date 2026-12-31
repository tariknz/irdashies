import { describe, expect, it } from 'vitest';
import { estimateLmuRating, RACES_KEPT, type LmuRaceOutcome } from './model';

/**
 * Every threshold in the estimate is pinned here, so a change to the model is
 * a change to these numbers and nothing hides behind an average.
 */

const at = (index: number) => 1_000 + index * 60_000;

const race = (overrides: Partial<LmuRaceOutcome>): LmuRaceOutcome => ({
  at: 0,
  classSize: 4,
  classPosition: 2,
  contacts: 0,
  trackLimitPoints: 0,
  laps: 30,
  ...overrides,
});

describe('estimateLmuRating', () => {
  it('stays silent below the minimum race count', () => {
    expect(estimateLmuRating([race({})])).toBeUndefined();
    expect(estimateLmuRating([race({}), race({})])).toBeUndefined();
  });

  it('rates a dead-centre finisher Silver 3, half a bucket below raw centre', () => {
    // Percentile 0.5 each maps to bucket 6, less the DR calibration offset
    // of 0.5, so bucket 5: Silver 3 rather than Gold 1.
    const rating = estimateLmuRating([
      race({ classSize: 3, classPosition: 2 }),
      race({ classSize: 3, classPosition: 2 }),
      race({ classSize: 3, classPosition: 2 }),
    ]);
    expect(rating).toEqual({
      driverRank: 'Silver',
      driverTier: 3,
      driverProgress: 50,
      safetyRank: 'Platinum',
      safetyTier: 3,
    });
  });

  it('rates a driver who wins every race Platinum 3', () => {
    const rating = estimateLmuRating([
      race({ classPosition: 1 }),
      race({ classPosition: 1 }),
      race({ classPosition: 1 }),
    ]);
    expect(rating?.driverRank).toBe('Platinum');
    expect(rating?.driverTier).toBe(3);
  });

  it('rates a driver who finishes last every race Bronze 1', () => {
    const rating = estimateLmuRating([
      race({ classPosition: 4 }),
      race({ classPosition: 4 }),
      race({ classPosition: 4 }),
    ]);
    expect(rating?.driverRank).toBe('Bronze');
    expect(rating?.driverTier).toBe(1);
  });

  it('keeps the driver rating out of a mostly-DNF history, but rates safety', () => {
    // Two finishes is below MIN_RACES for skill; three races with laps is
    // enough for safety. The pair is independent on purpose.
    const rating = estimateLmuRating([
      race({ classPosition: 1 }),
      race({ classPosition: 1 }),
      race({ classPosition: undefined, contacts: 1 }),
    ]);
    expect(rating?.driverRank).toBeUndefined();
    expect(rating?.safetyRank).toBe('Platinum');
  });

  it('treats a win over a class of one as no signal', () => {
    const rating = estimateLmuRating([
      race({ classSize: 1, classPosition: 1 }),
      race({ classSize: 1, classPosition: 1 }),
      race({ classSize: 1, classPosition: 1 }),
    ]);
    expect(rating?.driverRank).toBeUndefined();
    expect(rating?.safetyRank).toBe('Platinum');
  });

  it('drops a race with no laps from the safety rating, not from the driver rating', () => {
    const rating = estimateLmuRating([
      race({ classPosition: 1, laps: 0 }),
      race({ classPosition: 1, laps: 0 }),
      race({ classPosition: 1, laps: 0 }),
    ]);
    expect(rating?.driverRank).toBe('Platinum');
    expect(rating?.safetyRank).toBeUndefined();
  });

  it('loses 15% of safety per contact episode, board Gold 3 at two a race', () => {
    // One contact a race: score 0.85, bucket 10, Platinum 2.
    const dirty = estimateLmuRating([
      race({ contacts: 1 }),
      race({ contacts: 1 }),
      race({ contacts: 1 }),
    ]);
    expect(dirty?.safetyRank).toBe('Platinum');
    expect(dirty?.safetyTier).toBe(2);

    // Two contacts a race: score 0.70, bucket 8, Gold 3.
    const worse = estimateLmuRating([
      race({ contacts: 2 }),
      race({ contacts: 2 }),
      race({ contacts: 2 }),
    ]);
    expect(worse?.safetyRank).toBe('Gold');
    expect(worse?.safetyTier).toBe(3);
  });

  it('sees only the newest races, so history the window dropped cannot weigh', () => {
    // RACES_KEPT stale last places, then RACES_KEPT fresh wins: everything
    // the estimate can see is a win, and that is the whole claim.
    const stale = Array.from({ length: RACES_KEPT }, (_, index) =>
      race({ at: at(index), classPosition: 4 })
    );
    const improved = [
      ...stale,
      ...Array.from({ length: RACES_KEPT }, (_, index) =>
        race({ at: at(RACES_KEPT + index), classPosition: 1 })
      ),
    ];
    const rating = estimateLmuRating(improved);
    expect(rating?.driverRank).toBe('Platinum');
    expect(rating?.driverTier).toBe(3);
  });

  it('needs only MIN_RACES finished races out of a longer history', () => {
    const rating = estimateLmuRating([
      race({ at: at(0), classPosition: undefined }),
      race({ at: at(1), classPosition: undefined }),
      race({ at: at(2), classPosition: undefined }),
      race({ at: at(3), classPosition: 1 }),
      race({ at: at(4), classPosition: 1 }),
      race({ at: at(5), classPosition: 1 }),
    ]);
    expect(rating?.driverRank).toBe('Platinum');
  });
});
