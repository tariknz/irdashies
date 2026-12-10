import { describe, expect, it } from 'vitest';
import { getDemoIncidents } from './components/GantryIncidents/incidentsDemo';
import { demoPitStopFrame, demoPitStopPhaseStart } from './widgetDemo';

describe('getDemoIncidents', () => {
  it('grows the feed over time', () => {
    expect(getDemoIncidents(0)).toHaveLength(1);
    expect(getDemoIncidents(12).length).toBeGreaterThan(
      getDemoIncidents(0).length
    );
  });
});

describe('demoPitStopFrame', () => {
  it('keeps the same timestamp through a phase so running timers count up', () => {
    const first = demoPitStopFrame(1, 101_000);
    const later = demoPitStopFrame(6, 106_000);
    expect(later.receivedAt).toBe(first.receivedAt);
    expect(first.receivedAt).toBe(100_000);
  });

  it('starts a new timestamp when the phase changes', () => {
    const inProgress = demoPitStopFrame(9, 109_000);
    const finished = demoPitStopFrame(11, 111_000);
    expect(finished.receivedAt).toBe(110_000);
    expect(finished.receivedAt).not.toBe(inProgress.receivedAt);
  });
});

describe('demoPitStopPhaseStart', () => {
  it('names the start of the in-progress and finished phases of each cycle', () => {
    expect(demoPitStopPhaseStart(0)).toBe(0);
    expect(demoPitStopPhaseStart(9.9)).toBe(0);
    expect(demoPitStopPhaseStart(10)).toBe(10);
    expect(demoPitStopPhaseStart(15.9)).toBe(10);
    expect(demoPitStopPhaseStart(16)).toBe(16);
  });
});
