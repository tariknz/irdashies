import {
  defineWidgetDemo,
  demoValue,
} from '@irdashies/frontend/widgetDemo/demoable';
import { useWeatherPopup, type WeatherPopup } from './hooks/useWeatherPopup';
import type { WeatherSample } from './weatherChange';

const useDemoWeatherPopup = (
  sample: WeatherSample | undefined
): WeatherPopup | null => ({
  headline: 'Conditions',
  id: Math.floor((sample?.wetness ?? 0) + 1),
});

export default defineWidgetDemo('broadcastweather', [
  demoValue(useWeatherPopup, useDemoWeatherPopup),
]);
