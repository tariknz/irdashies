import { useCallback, useMemo } from 'react';
import { useTrackLength, useTrackStateSelector } from '@irdashies/context';
import { demoable } from '@irdashies/frontend/widgetDemo/demoable';
import type { TrackStateSnapshot } from '@irdashies/types';
import {
  CornerSpeedTracker,
  NO_CORNER_SPEEDS,
  type CornerSpeeds,
} from './cornerSpeedTracker';

/** Reads every track-state sample but only re-renders when a speed changes. */
const useLiveCornerSpeeds = (enabled: boolean): CornerSpeeds => {
  const trackLengthM = useTrackLength() ?? 0;
  const tracker = useMemo(
    () => new CornerSpeedTracker(trackLengthM),
    [trackLengthM]
  );
  const select = useCallback(
    (sample: TrackStateSnapshot) => tracker.push(sample),
    [tracker]
  );
  return useTrackStateSelector(select, { enabled }) ?? NO_CORNER_SPEEDS;
};

export const useCornerSpeeds = demoable(useLiveCornerSpeeds);
