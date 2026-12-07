import { demoable } from '@irdashies/frontend/widgetDemo/demoable';
import { useHeartRateSettings } from './useHeartRateSettings';

export type HeartRateSource =
  | { kind: 'embed'; deviceId: string; widgetUrl: string }
  | { kind: 'sample'; bpm: number };

const useLiveHeartRateSource = (): HeartRateSource | null => {
  const { enabled, config } = useHeartRateSettings();
  if (!enabled || !config.deviceId.trim()) return null;
  return {
    kind: 'embed',
    deviceId: config.deviceId,
    widgetUrl: config.widgetUrl,
  };
};

export const useHeartRateSource = demoable(useLiveHeartRateSource);
