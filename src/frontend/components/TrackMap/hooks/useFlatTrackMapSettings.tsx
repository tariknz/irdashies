import { useMemo } from 'react';
import { FlatTrackMapWidgetSettings } from '@irdashies/types';
import { useWidgetOfType } from '@irdashies/domain/widgetInstance';

export const useFlatTrackMapSettings = ():
  FlatTrackMapWidgetSettings['config'] | undefined => {
  const widgetInstance = useWidgetOfType('flatmap');

  return useMemo(() => {
    const widget = widgetInstance;
    return widget?.config as unknown as FlatTrackMapWidgetSettings['config'];
  }, [widgetInstance]);
};
