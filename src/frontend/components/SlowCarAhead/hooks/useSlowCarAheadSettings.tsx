import { useWidgetOfType } from '@irdashies/domain/widgetInstance';
import type { SlowCarAheadWidgetSettings } from '@irdashies/types';

export const useSlowCarAheadSettings = () => {
  const widgetInstance = useWidgetOfType('slowcarahead');

  const settings = widgetInstance?.config;

  return settings as unknown as SlowCarAheadWidgetSettings['config'];
};
