import { describe, expect, it } from 'vitest';
import type { LovelyTrackSection } from '@irdashies/types';
import { keptCornerSections } from './trackCorners';

const section = (
  id: string,
  start_pct: number,
  end_pct: number,
  type: LovelyTrackSection['type'] = 'corner'
): LovelyTrackSection => ({
  section_id: id,
  name: id,
  type,
  start_pct,
  end_pct,
  length_pct: end_pct - start_pct,
});

describe('keptCornerSections', () => {
  it('keeps the corners in lap order and leaves straights out', () => {
    const kept = keptCornerSections([
      section('t2', 0.5, 0.6),
      section('main', 0.9, 0.1, 'straight'),
      section('t1', 0.2, 0.3),
    ]);
    expect(kept.map((s) => s.section_id)).toEqual(['t1', 't2']);
  });

  it('drops a section that starts before the last kept one ends', () => {
    const kept = keptCornerSections([
      section('a', 0.2, 0.3),
      section('b', 0.299, 0.35),
      section('c', 0.35, 0.4),
    ]);
    expect(kept.map((s) => s.section_id)).toEqual(['a', 'c']);
  });

  it('keeps everything after a section that wraps the line', () => {
    const kept = keptCornerSections([
      section('wrap', 0.05, 0.02),
      section('next', 0.06, 0.1),
    ]);
    expect(kept.map((s) => s.section_id)).toEqual(['wrap', 'next']);
  });
});
