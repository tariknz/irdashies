import { useMemo } from 'react';
import type { LovelyTrackSection } from '@irdashies/types';
import { keptCornerSections } from '@irdashies/domain/lapTrace/trackCorners';
import { detectedSections } from '@irdashies/domain/lapTrace/detectedCorners';
import { useSessionStore } from '../SessionStore/SessionStore';
import { useLapTraceStore } from './LapTraceStore';
import { useMapCorners } from './useMapCorners';

/**
 * Where the corners come from: the track data, the shape of the track's map,
 * or the driver's braking. `unknown` until the session names its track and its
 * map, if it needs one, has loaded.
 */
export type LapCornerSource = 'data' | 'map' | 'braking' | 'unknown';

export interface LapCorners {
  corners: LovelyTrackSection[];
  source: LapCornerSource;
}

const UNKNOWN: LapCorners = { corners: [], source: 'unknown' };

/**
 * The corners the Lap Trace works with: the track data's own; where it has
 * none, the bends of the track's map; and without a map, the ones detected from
 * the driver's braking. Corner Names shows the track data's only.
 */
export const useLapCorners = (
  sections: readonly LovelyTrackSection[]
): LapCorners => {
  const trackIsKnown = useSessionStore(
    (s) => !!s.session?.WeekendInfo?.TrackName
  );
  const detectedCorners = useLapTraceStore((s) => s.detectedCorners);
  const trackLengthM = useLapTraceStore((s) => s.trackLengthM);
  const hasData = sections.some((section) => section.type !== 'straight');
  const mapCorners = useMapCorners(trackIsKnown && !hasData);

  return useMemo((): LapCorners => {
    if (hasData) {
      return { corners: keptCornerSections(sections), source: 'data' };
    }
    if (!trackIsKnown || mapCorners === undefined) return UNKNOWN;
    return mapCorners
      ? { corners: mapCorners, source: 'map' }
      : {
          corners: detectedSections(detectedCorners, trackLengthM),
          source: 'braking',
        };
  }, [
    hasData,
    sections,
    trackIsKnown,
    mapCorners,
    detectedCorners,
    trackLengthM,
  ]);
};
