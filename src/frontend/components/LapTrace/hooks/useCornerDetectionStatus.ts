import { useMemo } from 'react';
import {
  useLapCorners,
  useLapTraceStore,
  useLovelyTrackData,
} from '@irdashies/context';
import { useT } from '@irdashies/i18n';
import { CONFIRM_LAPS } from '../../../domain/lapTrace/detectedCorners';
import { useImportedLapCorners } from './useImportedLapCorners';

export interface CornerDetectionStatus {
  /** `none`: enough clean laps, and no braking to find a corner from. */
  state: 'detecting' | 'detected' | 'none';
  /** What the Last Corner panel says about it. */
  notice: string;
  /** Every notice it can show, so the panel keeps one size through them. */
  notices: string[];
}

/**
 * Where the corners come from on a track without corner data: its map, or the
 * driver's braking and how far that is. Null on a track with corner data, and
 * until it is known.
 */
export const useCornerDetectionStatus = (
  brakeCueMinPeak: number
): CornerDetectionStatus | null => {
  const t = useT('widgets/laptrace');
  const { sections } = useLovelyTrackData();
  const { source } = useLapCorners(sections);
  const hasDetected = useLapTraceStore((s) => s.detectedCorners.length > 0);
  const laps = useLapTraceStore((s) => s.detectionLaps);
  const imported =
    useImportedLapCorners(source === 'braking', brakeCueMinPeak) !== null;

  return useMemo(() => {
    if (source === 'map') {
      const notice = t('lastCorner.fromTrackMap');
      return { state: 'detected', notice, notices: [notice] };
    }
    if (source !== 'braking') return null;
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
  }, [source, hasDetected, laps, imported, t]);
};
