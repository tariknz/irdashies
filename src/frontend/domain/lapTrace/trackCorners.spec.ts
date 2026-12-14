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

  it('keeps a section that wraps the line when no other corner starts inside it', () => {
    const kept = keptCornerSections([
      section('t1', 0.2, 0.3),
      section('wrap', 0.95, 0.02),
    ]);
    expect(kept.map((s) => s.section_id)).toEqual(['t1', 'wrap']);
  });

  it('drops a section that wraps the line from where another corner starts', () => {
    const kept = keptCornerSections([
      section('wrap', 0.9, 0.1),
      section('t9', 0.9, 0.95),
      section('t1', 0.1, 0.2),
    ]);
    expect(kept.map((s) => s.section_id)).toEqual(['t1', 't9']);
  });

  it('drops a section that wraps the line around other corners', () => {
    const kept = keptCornerSections([
      section('rettifilo', 0.5, 0.16),
      section('t2', 0.16, 0.17),
      section('ascari', 0.68, 0.69),
    ]);
    expect(kept.map((s) => s.section_id)).toEqual(['t2', 'ascari']);
  });
});
