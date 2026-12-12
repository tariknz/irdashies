import { describe, expect, it } from 'vitest';
import type { LapTraceSource } from '@irdashies/types';
import {
  effectiveReferenceSource,
  unavailableReferenceSources,
} from './effectiveReferenceSource';

const SOURCES: LapTraceSource[] = ['best', 'manual', 'garage61', 'session'];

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
