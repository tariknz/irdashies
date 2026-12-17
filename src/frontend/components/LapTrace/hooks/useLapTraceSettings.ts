import { useMemo } from 'react';
import {
  getWidgetDefaultConfig,
  type LapTraceWidgetSettings,
} from '@irdashies/types';
import { useWidgetOfType } from '@irdashies/domain/widgetInstance';

const defaultConfig = getWidgetDefaultConfig('laptrace');

const isObjectRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isLapTraceConfig = (
  config: object | undefined
): config is LapTraceWidgetSettings['config'] => {
  if (!isObjectRecord(config)) return false;

  const { referenceSource, metersBehind, metersAhead, showGhost } = config;

  return (
    (referenceSource === 'best' ||
      referenceSource === 'manual' ||
      referenceSource === 'garage61' ||
      referenceSource === 'session' ||
      referenceSource === 'optimal') &&
    typeof metersBehind === 'number' &&
    typeof metersAhead === 'number' &&
    typeof showGhost === 'boolean'
  );
};

export const useLapTraceSettings = (): LapTraceWidgetSettings['config'] => {
  const widgetInstance = useWidgetOfType('laptrace');

  return useMemo(() => {
    const config = widgetInstance?.config;

    return isLapTraceConfig(config)
      ? { ...defaultConfig, ...config }
      : defaultConfig;
  }, [widgetInstance]);
};
