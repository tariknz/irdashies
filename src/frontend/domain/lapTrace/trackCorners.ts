import type { LovelyTrackSection } from '@irdashies/types';

/**
 * The corners of a track's bundled sections, in lap order.
 *
 * Straights are left out. Sections very occasionally overlap — 7 of 131
 * tracks, always a metre-scale start offset between two halves of one corner
 * (Virginia's T19a/T19b, Barcelona's Seat/T6). Two overlapping ranges would
 * cover one stretch of road twice, so the first is kept and whatever starts
 * before it ends is dropped. Comparing against the last section *kept* rather
 * than the last one seen matters if a chain ever overlaps: the one before may
 * itself have been dropped.
 */
export const keptCornerSections = (
  sections: readonly LovelyTrackSection[]
): LovelyTrackSection[] => {
  const corners = sections.filter((s) => s.type !== 'straight');
  const wrapsAround = (wrap: LovelyTrackSection) =>
    wrap.end_pct < wrap.start_pct &&
    corners.some(
      (other) =>
        other !== wrap &&
        (other.start_pct >= wrap.start_pct || other.start_pct < wrap.end_pct)
    );
  const sorted = corners
    .filter((s) => !wrapsAround(s))
    .sort((a, b) => a.start_pct - b.start_pct);

  const kept: LovelyTrackSection[] = [];
  for (const section of sorted) {
    const last = kept[kept.length - 1];
    // A kept section that wraps the start/finish line has end < start;
    // nothing later in a start_pct-sorted list can overlap it.
    if (
      !last ||
      last.end_pct < last.start_pct ||
      section.start_pct >= last.end_pct
    ) {
      kept.push(section);
    }
  }
  return kept;
};
