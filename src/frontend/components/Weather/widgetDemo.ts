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
import { useWeatherSettings } from './hooks/useWeatherSettings';

const useDemoWeather = (): WeatherData => {
  const unitSetting = useWeatherSettings()?.units ?? 'auto';
  const displayUnits = useSessionBarSelector(sessionBarSelectors.displayUnits);
  const metric =
    unitSetting === 'auto' ? displayUnits === 1 : unitSetting === 'Metric';
  return useDemoWindWeather(metric);
};

export default defineWidgetDemo('weather', [
  demoValue(useThrottledWeather, useDemoWeather),
]);
