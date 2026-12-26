import { useMemo } from 'react';
import type { SessionBarSnapshot } from '@irdashies/types';
import { shallow } from 'zustand/shallow';
import { useSessionBarSelector } from '@irdashies/context';
import { useT, type Translate } from '@irdashies/i18n';

interface UseTrackTemperatureOptions {
  airTempUnit?: 'Metric' | 'Imperial';
  trackTempUnit?: 'Metric' | 'Imperial';
}

const EMPTY_TEMPERATURES: readonly [number | undefined, number | undefined] = [
  undefined,
  undefined,
];

const selectTemperatures = (snapshot: SessionBarSnapshot) =>
  [snapshot.trackTemp, snapshot.airTemp] as const;

const formatTemperature = (
  t: Translate,
  celsius: number,
  unit: 'Metric' | 'Imperial'
) =>
  unit === 'Imperial'
    ? t('common:measure.fahrenheit', {
        value: Math.round((celsius * 9) / 5 + 32),
      })
    : t('common:measure.celsius', { value: Math.round(celsius) });

export const useTrackTemperature = (
  options: UseTrackTemperatureOptions = {}
) => {
  const t = useT('widgets/weather');
  const { airTempUnit = 'Metric', trackTempUnit = 'Metric' } = options;
  const [trackTempVal, airTempVal] =
    useSessionBarSelector(selectTemperatures, { equality: shallow }) ??
    EMPTY_TEMPERATURES;

  const trackTemp = useMemo(() => {
    if (trackTempVal === undefined) return '';
    return formatTemperature(t, trackTempVal, trackTempUnit);
  }, [t, trackTempVal, trackTempUnit]);

  const airTemp = useMemo(() => {
    if (airTempVal === undefined) return '';
    return formatTemperature(t, airTempVal, airTempUnit);
  }, [t, airTempVal, airTempUnit]);

  return { trackTemp, airTemp };
};
