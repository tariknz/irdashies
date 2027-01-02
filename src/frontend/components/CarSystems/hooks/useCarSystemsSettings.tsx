import {
  getWidgetDefaultConfig,
  type CarSystemsConfig,
} from '@irdashies/types';
import { useWidgetOfType } from '@irdashies/domain/widgetInstance';

const FALLBACK = getWidgetDefaultConfig('carsystems');

export const useCarSystemsSettings = (): CarSystemsConfig => {
  const widgetInstance = useWidgetOfType('carsystems');

  const settings = widgetInstance?.config;

  if (settings && typeof settings === 'object' && 'rows' in settings) {
    const config = settings as unknown as CarSystemsConfig;
    // A config saved before a row was added to the catalogue simply omits it,
    // so the stored list is used as-is rather than merged with the defaults.
    return { ...FALLBACK, ...config };
  }

  return FALLBACK;
};
