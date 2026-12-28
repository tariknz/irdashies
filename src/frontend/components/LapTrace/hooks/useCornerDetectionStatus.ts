import { useMemo } from 'react';
import { useLapTraceStore } from '@irdashies/context';
import { useT } from '@irdashies/i18n';
import { CONFIRM_LAPS } from '../../../domain/lapTrace/detectedCorners';
import { useImportedLapCorners } from './useImportedLapCorners';
import { useTrackHasCorners } from '../../../domain/lapTrace/useTrackHasCorners';

export interface CornerDetectionStatus {
  /** `none`: enough clean laps, and no braking to find a corner from. */
  state: 'detecting' | 'detected' | 'none';
  /** What the Last Corner panel says about it. */
  notice: string;
  /** Every notice it can show, so the panel keeps one size through them. */
  notices: string[];
}

/** How far corner detection is, or null on a track with corner data. */
export const useCornerDetectionStatus = (
  brakeCueMinPeak: number
): CornerDetectionStatus | null => {
  const t = useT('widgets/laptrace');
  const trackHasCorners = useTrackHasCorners();
  const hasDetected = useLapTraceStore((s) => s.detectedCorners.length > 0);
  const laps = useLapTraceStore((s) => s.detectionLaps);
  const imported =
    useImportedLapCorners(trackHasCorners === false, brakeCueMinPeak) !== null;

  return useMemo(() => {
    if (trackHasCorners !== false) return null;
    const texts = {
      detecting: t('lastCorner.detecting', { laps, total: CONFIRM_LAPS }),
      detected: t('lastCorner.detected'),
      none: t('lastCorner.notAvailable'),
    };
    const importedText = t('lastCorner.detectedImported');
    const state = hasDetected
      ? 'detected'
      : laps >= CONFIRM_LAPS
        ? 'none'
        : 'detecting';
    return {
      state,
      notice: imported ? importedText : texts[state],
      notices: [...Object.values(texts), importedText],
    };
  }, [trackHasCorners, hasDetected, laps, imported, t]);
};
