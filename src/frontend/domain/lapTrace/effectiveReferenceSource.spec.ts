import { describe, expect, it } from 'vitest';
import type { LapTraceSource } from '@irdashies/types';
import {
  effectiveReferenceSource,
  unavailableReferenceSources,
} from './effectiveReferenceSource';

const SOURCES: LapTraceSource[] = [
  'best',
  'manual',
  'garage61',
  'session',
  'optimal',
];

describe('effectiveReferenceSource', () => {
  it('falls back from the session best to the personal best under iRacing', () => {
    expect(effectiveReferenceSource('session', 'iracing')).toBe('best');
  });

  it('keeps every other source under iRacing', () => {
    for (const source of SOURCES.filter((s) => s !== 'session')) {
      expect(effectiveReferenceSource(source, 'iracing')).toBe(source);
    }
  });

  it('keeps every source under LMU, and before a sim is detected', () => {
    for (const source of SOURCES) {
      expect(effectiveReferenceSource(source, 'lmu')).toBe(source);
      expect(effectiveReferenceSource(source, null)).toBe(source);
    }
  });
});

describe('unavailableReferenceSources', () => {
  it('leaves the session best out under iRacing only', () => {
    expect(unavailableReferenceSources('iracing')).toEqual(['session']);
    expect(unavailableReferenceSources('lmu')).toEqual([]);
    expect(unavailableReferenceSources(null)).toEqual([]);
  });
});

describe('effectiveReferenceSource for the optimal lap', () => {
  it('falls back to the personal best on a track without corner data', () => {
    expect(effectiveReferenceSource('optimal', 'iracing', false)).toBe('best');
    expect(effectiveReferenceSource('optimal', 'lmu', false)).toBe('best');
  });

  it('keeps the optimal lap where the track has corners, or is not known yet', () => {
    expect(effectiveReferenceSource('optimal', 'iracing', true)).toBe(
      'optimal'
    );
    expect(effectiveReferenceSource('optimal', null)).toBe('optimal');
  });

  it('leaves every other source alone on a track without corner data', () => {
    expect(effectiveReferenceSource('garage61', 'lmu', false)).toBe('garage61');
  });
});
