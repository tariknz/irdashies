import { useMemo } from 'react';
import { useStoreWithEqualityFn } from 'zustand/traditional';
import type { LmuTrackMap, LovelyTrackSection } from '@irdashies/types';
import { bendSections, trackBends } from '@irdashies/domain/track/trackBends';
import type { TrackDrawing } from '@irdashies/domain/track/trackDrawing';
import { getTrackPathData } from '@irdashies/domain/track/trackPaths';
import { isBrokenTrack } from '@irdashies/domain/track/tracks/brokenTracks';
import {
  closeLmuTrackLoop,
  sameLmuTrackMap,
} from '@irdashies/domain/track/useSessionTrackDrawing';
import { useTrackDrawingWhenLoaded } from '@irdashies/domain/track/useTrackDrawing';
import { useSessionStore } from '../SessionStore/SessionStore';
import { useLapTraceStore } from './LapTraceStore';

/** The latest answer per map: the recorder and every part of the panel ask. */
const cache = new WeakMap<
  TrackDrawing | LmuTrackMap,
  { trackLengthM: number; corners: LovelyTrackSection[] }
>();

const cornersOf = (
  map: TrackDrawing | LmuTrackMap,
  closed: () => TrackDrawing,
  trackId: number,
  trackLengthM: number
): LovelyTrackSection[] => {
  const known = cache.get(map);
  if (known?.trackLengthM === trackLengthM) return known.corners;
  const path = isBrokenTrack(trackId)
    ? null
    : getTrackPathData(trackId, closed());
  const corners = path
    ? bendSections(trackBends(path, trackLengthM), trackLengthM)
    : [];
  cache.set(map, { trackLengthM, corners });
  return corners;
};

/**
 * The corners read from the shape of the track's map: LMU's own from the
 * session, or the drawing bundled for iRacing. Null when there is no usable
 * map, undefined until that is known. Nothing is loaded unless `enabled`.
 */
export const useMapCorners = (
  enabled: boolean
): LovelyTrackSection[] | null | undefined => {
  const trackId = useSessionStore((s) => s.session?.WeekendInfo?.TrackID);
  const lmuMap = useStoreWithEqualityFn(
    useSessionStore,
    (s) => (enabled ? s.session?.LmuTrackMap : undefined),
    sameLmuTrackMap
  );
  const drawing = useTrackDrawingWhenLoaded(
    enabled && !lmuMap ? trackId : undefined
  );
  const trackLengthM = useLapTraceStore((s) => s.trackLengthM);

  return useMemo(() => {
    const map = lmuMap ?? drawing;
    if (!map || trackId === undefined) return map === undefined ? map : null;
    if (!(trackLengthM > 0)) return undefined;
    const corners = cornersOf(
      map,
      () => (lmuMap ? closeLmuTrackLoop(lmuMap) : (map as TrackDrawing)),
      trackId,
      trackLengthM
    );
    return corners.length > 0 ? corners : null;
  }, [lmuMap, drawing, trackId, trackLengthM]);
};
