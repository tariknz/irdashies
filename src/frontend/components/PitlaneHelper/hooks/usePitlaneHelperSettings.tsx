import type { PitlaneHelperWidgetSettings } from '@irdashies/types';
import { useWidgetOfType } from '@irdashies/domain/widgetInstance';

export const usePitlaneHelperSettings = () => {
  const widgetInstance = useWidgetOfType('pitlanehelper');

  const pitlaneSettings = widgetInstance?.config;

  return pitlaneSettings as unknown as PitlaneHelperWidgetSettings['config'];
};
