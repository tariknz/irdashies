import { useMemo } from 'react';
import type { DetectedCorner, LapTraceView } from '@irdashies/types';
import { useLapTraceStore } from '@irdashies/context';
import {
  CONFIRM_LAPS,
  cornersFromLap,
} from '../../../domain/lapTrace/detectedCorners';

/**
 * How far an imported lap's length may be from the track's. An import is not
 * tied to a track: one left over from another circuit is stretched to fit, and
 * its corners would sit anywhere. The length of a Garage 61 lap comes from its
 * GPS data, and was up to 2% off on the laps measured.
 */
const MAX_LENGTH_DIFFERENCE = 0.04;

const fitsTrack = ({ storedTrackLengthM, trackLengthM }: LapTraceView) =>
  storedTrackLengthM === undefined ||
  Math.abs(storedTrackLengthM / trackLengthM - 1) <= MAX_LENGTH_DIFFERENCE;

/** The latest answer per lap: the panel, its labels and its notice all ask. */
const cache = new WeakMap<
  LapTraceView,
  { minPeak: number; corners: DetectedCorner[] }
>();

const cornersOf = (lap: LapTraceView, minPeak: number): DetectedCorner[] => {
  const known = cache.get(lap);
  if (known?.minPeak === minPeak) return known.corners;
  const corners = fitsTrack(lap) ? cornersFromLap(lap, minPeak) : [];
  cache.set(lap, { minPeak, corners });
  return corners;
};

/**
 * The corners the imported reference lap brakes for, to list until the driver
 * has driven enough clean laps to detect their own; null when there is no such
 * lap, it is from another track, or it is no longer needed. Only the Last Corner panel uses them. They are
 * worked out from the lap each time and never saved, so removing or replacing
 * the lap leaves nothing behind.
 */
export const useImportedLapCorners = (
  enabled: boolean,
  minPeak: number
): DetectedCorner[] | null => {
  const lap = useLapTraceStore((s) => {
    const kind = s.referenceLap?.source.kind;
    return enabled &&
      s.detectionLaps < CONFIRM_LAPS &&
      (kind === 'garage61' || kind === 'manual')
      ? s.referenceLap
      : null;
  });
  return useMemo(() => {
    const corners = lap ? cornersOf(lap, minPeak) : [];
    return corners.length > 0 ? corners : null;
  }, [lap, minPeak]);
};
