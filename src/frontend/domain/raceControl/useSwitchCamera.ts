import { useCallback } from 'react';
import logger from '@irdashies/utils/logger';

/**
 * Switches the sim to a session camera group, keeping the watched car. Only
 * meaningful in a replay or when spectating; iRacing ignores it while driving.
 */
export const useSwitchCamera = () =>
  useCallback((groupNum: number) => {
    window.raceControlBridge
      ?.switchCamera(groupNum)
      .catch((err) => logger.warn('[Gantry] switchCamera failed:', err));
  }, []);
