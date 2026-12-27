import { useCallback, useMemo } from 'react';
import { useLapTraceSampleSelector, useTrackLength } from '@irdashies/context';
import type { LapTraceSampleSnapshot } from '@irdashies/types';
import {
  CornerSpeedTracker,
  NO_CORNER_SPEEDS,
  type CornerSpeeds,
} from './cornerSpeedTracker';

/** Samples every frame but only re-renders when one of the speeds changes. */
export const useCornerSpeeds = (enabled = true): CornerSpeeds => {
  const trackLengthM = useTrackLength() ?? 0;
  const tracker = useMemo(
    () => new CornerSpeedTracker(trackLengthM),
    [trackLengthM]
  );
  const select = useCallback(
    (sample: LapTraceSampleSnapshot) => tracker.push(sample),
    [tracker]
  );
  return useLapTraceSampleSelector(select, { enabled }) ?? NO_CORNER_SPEEDS;
};
