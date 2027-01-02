import type { LapTimeLogWidgetSettings } from '@irdashies/types';
import { useWidgetOfType } from '@irdashies/domain/widgetInstance';

export const useLapTimeLogSettings = () => {
  const widgetInstance = useWidgetOfType('laptimelog');

  const standingsSettings = widgetInstance?.config;

  return standingsSettings as unknown as LapTimeLogWidgetSettings['config'];
};
