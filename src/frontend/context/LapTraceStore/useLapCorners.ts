import { useMemo } from 'react';
import type { LovelyTrackSection } from '@irdashies/types';
import { keptCornerSections } from '@irdashies/domain/lapTrace/trackCorners';
import { detectedSections } from '@irdashies/domain/lapTrace/detectedCorners';
import { useLapTraceStore } from './LapTraceStore';

export interface LapCorners {
  corners: LovelyTrackSection[];
  /** Whether they were found from the driver's braking. */
  detected: boolean;
}

/**
 * The corners the Lap Trace works with: the track data's own, or the ones
 * detected from the driver's braking where the data has none. Corner Names
 * shows the track data's only.
 */
export const useLapCorners = (
  sections: readonly LovelyTrackSection[]
): LapCorners => {
  const detectedCorners = useLapTraceStore((s) => s.detectedCorners);
  const trackLengthM = useLapTraceStore((s) => s.trackLengthM);
  const fromTrackData = useMemo(
    () =>
      sections.some((section) => section.type !== 'straight')
        ? { corners: keptCornerSections(sections), detected: false }
        : null,
    [sections]
  );
  const fromBraking = useMemo(
    () => ({
      corners: detectedSections(detectedCorners, trackLengthM),
      detected: true,
    }),
    [detectedCorners, trackLengthM]
  );
  return fromTrackData ?? fromBraking;
};
