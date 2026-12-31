import { describe, expect, it } from 'vitest';
import { COLUMN_LABEL_KEYS } from '../frontend/components/Standings/Standings';
import {
  hiddenRatingColumns,
  RATING_COLUMN_IDS,
  simulatorHasDriverRatings,
} from './simulators';

describe('simulatorHasDriverRatings', () => {
  it('reports iRacing as having ratings and LMU as not', () => {
    expect(simulatorHasDriverRatings('iracing')).toBe(true);
    expect(simulatorHasDriverRatings('lmu')).toBe(false);
  });

  it('shows ratings while no simulator has been detected', () => {
    // The active simulator is null before detection settles, and deliberately
    // outlives a disconnect. Hiding on uncertainty would blank the column
    // every time a session ends.
    expect(simulatorHasDriverRatings(null)).toBe(true);
    expect(simulatorHasDriverRatings(undefined)).toBe(true);
  });
});

describe('RATING_COLUMN_IDS', () => {
  it('names only columns that exist', () => {
    // A typo would hide nothing at all, and do it silently -- the same
    // reasoning as the widget-id assertion in simWidgetSupport.spec.ts.
    const known = new Set(Object.keys(COLUMN_LABEL_KEYS));
    for (const id of RATING_COLUMN_IDS) {
      expect(known).toContain(id);
    }
  });
});

/**
 * Which rating columns each simulator may show.
 *
 * This was one boolean per simulator, and LMU's was false because LMU had no
 * ratings. Once it did, the flag still hid the column that holds them -- so
 * the ranks were fetched, matched, published and then filtered out of the row
 * before any ordering ran. Nothing logged it, every setting looked right, and
 * the flags beside them rendered from the same object.
 */
describe('hiddenRatingColumns', () => {
  it('shows the rating and DR change columns on LMU, hiding the unavailable badge', () => {
    const hidden = hiddenRatingColumns('lmu');

    // `badge` holds the LMU rank pair and marks AI entries without it;
    // `iratingChange` is the approximate DR change. `lmuBadge` has no source
    // while RaceOS is off.
    expect([...hidden]).toEqual(['lmuBadge']);
  });

  it('hides the LMU-only column on iRacing', () => {
    const hidden = hiddenRatingColumns('iracing');

    expect([...hidden]).toEqual(['lmuBadge']);
  });

  it('hides only columns no simulator fills before one is detected', () => {
    // With no sim to be incompatible with, hiding anything else would be
    // guessing; the LMU badge has no source at all while RaceOS is off.
    for (const sim of [undefined, null]) {
      expect([...hiddenRatingColumns(sim)]).toEqual(['lmuBadge']);
    }
  });
});
