import type { PitLaneBridge } from '@irdashies/types';
import { usePitLaneDetection } from './usePitLaneDetection';

export interface PitLaneProviderProps {
  bridge: PitLaneBridge | Promise<PitLaneBridge>;
}

/**
 * Shares pit lane positions across widgets in this window.
 * Should be mounted once at the app level.
 */
export const PitLaneProvider = ({ bridge }: PitLaneProviderProps) => {
  usePitLaneDetection(bridge);
  return null;
};
