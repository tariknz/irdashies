import {
  sessionBarSelectors,
  useSessionBarSelector,
  useThrottledWeather,
  type WeatherData,
} from '@irdashies/context';
import { useDemoWindWeather } from '@irdashies/domain/weather/windDemo';
import {
  defineWidgetDemo,
  demoValue,
} from '@irdashies/frontend/widgetDemo/demoable';
import { useWindSettings } from './hooks/useWindSettings';

const useDemoWeather = (): WeatherData => {
  const unitSetting = useWindSettings()?.units ?? 'auto';
  const displayUnits = useSessionBarSelector(sessionBarSelectors.displayUnits);
  const metric =
    unitSetting === 'auto'
      ? displayUnits === undefined || displayUnits === 1
      : unitSetting === 'Metric';
  return useDemoWindWeather(metric);
};

export default defineWidgetDemo('wind', [
  demoValue(useThrottledWeather, useDemoWeather),
]);
