import { useLapTraceStore } from '@irdashies/context';
import { useTrackHasCorners } from './useTrackHasCorners';

/**
 * Whether the optimal lap can be the reference: undefined until the track is
 * known. With corner data it can from the start. On a track whose corners are
 * detected it can once a whole optimal lap exists, so the personal best stays
 * on screen while the corners, and then the lap, are being built.
 */
export const useOptimalLapAvailable = (): boolean | undefined => {
  const trackHasCorners = useTrackHasCorners();
  const optimalComplete = useLapTraceStore((s) => s.optimalComplete);
  return trackHasCorners === false ? optimalComplete : trackHasCorners;
};
