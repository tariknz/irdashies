import { BlindSpotMonitorWidgetSettings } from '@irdashies/types';
import { useWidgetOfType } from '@irdashies/domain/widgetInstance';

export const useBlindSpotMonitorSettings = () => {
  const widgetInstance = useWidgetOfType('blindspotmonitor');

  const settings = widgetInstance?.config;

  if (
    settings &&
    typeof settings === 'object' &&
    'distAhead' in settings &&
    'distBehind' in settings
  ) {
    return settings as unknown as BlindSpotMonitorWidgetSettings['config'];
  }

  return undefined;
};
