import {
  useLapCorners,
  useLapTraceStore,
  useLovelyTrackData,
} from '@irdashies/context';

/**
 * Whether the optimal lap can be the reference: undefined until the track's
 * corners are known. With corners from the track data or its map it can from
 * the start. Where they are detected from braking it can once a whole optimal
 * lap exists, so the personal best stays on screen while the corners, and then
 * the lap, are being built.
 */
export const useOptimalLapAvailable = (): boolean | undefined => {
  const { sections } = useLovelyTrackData();
  const { source } = useLapCorners(sections);
  const optimalComplete = useLapTraceStore((s) => s.optimalComplete);
  if (source === 'unknown') return undefined;
  return source === 'braking' ? optimalComplete : true;
};
