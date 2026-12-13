import { useMemo } from 'react';
import { WeatherWidgetSettings } from '@irdashies/types';
import { useWidgetOfType } from '@irdashies/domain/widgetInstance';

export const useWeatherSettings = () => {
  const widgetInstance = useWidgetOfType('weather');

  return useMemo(
    () => widgetInstance?.config as unknown as WeatherWidgetSettings['config'],
    [widgetInstance]
  );
};
