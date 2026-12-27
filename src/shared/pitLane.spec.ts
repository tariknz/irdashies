import { describe, expect, it } from 'vitest';
import { resolvePitLane } from './pitLane';

describe('pit lane marker priority', () => {
  const lovely = { pitEntryPct: 0.954, pitExitPct: 0.055 };
  const legacy = { pitEntryPct: 0.998, pitExitPct: 0.054 };
  const observed = { pitEntryPct: 0.9542, pitExitPct: 0.0544 };

  it('prefers the bundled Road America layout over a complete legacy pair', () => {
    expect(resolvePitLane(lovely, legacy)).toEqual({
      ...lovely,
      pitEntrySource: 'lovely',
      pitExitSource: 'lovely',
    });
  });

  it('prefers measured crossings to the bundle but keeps each explicit calibration', () => {
    expect(
      resolvePitLane(lovely, { ...legacy, pitExitSource: 'manual' }, observed)
    ).toEqual({
      pitEntryPct: observed.pitEntryPct,
      pitExitPct: legacy.pitExitPct,
      pitEntrySource: 'observed',
      pitExitSource: 'manual',
    });
    expect(
      resolvePitLane(lovely, { ...legacy, pitEntrySource: 'confirmed' })
    ).toEqual({
      pitEntryPct: legacy.pitEntryPct,
      pitExitPct: lovely.pitExitPct,
      pitEntrySource: 'confirmed',
      pitExitSource: 'lovely',
    });
  });

  it('accepts zero at the line and uses a legacy marker only for a missing or invalid side', () => {
    expect(resolvePitLane({ pitEntryPct: -1, pitExitPct: 0 }, legacy)).toEqual({
      pitEntryPct: legacy.pitEntryPct,
      pitExitPct: 0,
      pitEntrySource: 'legacy',
      pitExitSource: 'lovely',
    });
    expect(resolvePitLane(null, null)).toEqual({
      pitEntryPct: null,
      pitExitPct: null,
      pitEntrySource: null,
      pitExitSource: null,
    });
  });
});
