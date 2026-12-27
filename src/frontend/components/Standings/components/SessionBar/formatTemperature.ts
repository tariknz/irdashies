import type { Translate } from '@irdashies/i18n';

export const formatTemperature = (
  tempC: number | undefined,
  unit: 'Metric' | 'Imperial',
  t: Translate
): string => {
  if (tempC === undefined) return '';
  return unit === 'Imperial'
    ? t('common:measure.fahrenheit', {
        value: ((tempC * 9) / 5 + 32).toFixed(0),
      })
    : t('common:measure.celsius', { value: tempC.toFixed(0) });
};
