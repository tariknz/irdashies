import { TrackMapWidgetSettings } from '@irdashies/types';
import { useWidgetOfType } from '@irdashies/domain/widgetInstance';

export const useTrackMapSettings = () => {
  const widgetInstance = useWidgetOfType('map');

  const settings = widgetInstance?.config;
  return settings as unknown as TrackMapWidgetSettings['config'];
};
