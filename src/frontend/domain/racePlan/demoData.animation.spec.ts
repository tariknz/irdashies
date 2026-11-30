import { describe, expect, it } from 'vitest';
import {
  DEMO_STINT_LAPS,
  getDemoRacePlanSnapshot,
  getDemoStrategyTimelineSnapshot,
} from './demoData';

describe('animated race-plan demos', () => {
  it('advances stint laps and drift over time', () => {
    const a = getDemoRacePlanSnapshot(0);
    const b = getDemoRacePlanSnapshot(40);
    expect(a.lapsInStint).not.toBe(b.lapsInStint);
    expect(a.driftSec).not.toBe(b.driftSec);
  });

  it('moves to the next stint when the laps run out, never past them', () => {
    for (let elapsedSec = 0; elapsedSec <= 300; elapsedSec += 1) {
      const snapshot = getDemoRacePlanSnapshot(elapsedSec);
      expect(snapshot.lapsInStint).toBeLessThan(DEMO_STINT_LAPS);
      if (snapshot.fuelLevel !== null) {
        expect(snapshot.fuelLevel).toBeGreaterThanOrEqual(0);
      }
    }
    expect(getDemoRacePlanSnapshot(77).currentStintIndex).toBe(2);
    expect(getDemoRacePlanSnapshot(78).currentStintIndex).toBe(3);
    expect(getDemoRacePlanSnapshot(78).lapsInStint).toBe(0);
  });

  it('keeps a repair stop on the strategy timeline snapshot', () => {
    const snapshot = getDemoStrategyTimelineSnapshot(12);
    expect(snapshot.stops.length).toBeGreaterThan(0);
    expect(snapshot.stints.some((stint) => stint.rebuilt)).toBe(true);
  });
});

describe('demo plan drift', () => {
  it('stays within a fixed range however long the demo runs', () => {
    for (let elapsedSec = 0; elapsedSec <= 7200; elapsedSec += 7) {
      const drift = getDemoRacePlanSnapshot(elapsedSec).driftSec ?? 0;
      expect(Math.abs(drift)).toBeLessThanOrEqual(130);
    }
  });
});
