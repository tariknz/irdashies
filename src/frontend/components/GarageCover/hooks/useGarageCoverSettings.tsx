import { GarageCoverWidgetSettings } from '@irdashies/types';
import { useMemo } from 'react';
import { useWidgetOfType } from '@irdashies/domain/widgetInstance';

const defaultConfig: GarageCoverWidgetSettings['config'] = {
  imageFilename: '',
};

export const useGarageCoverSettings = () => {
  const widgetInstance = useWidgetOfType('garagecover');

  return useMemo(() => {
    const garageCoverSettings = widgetInstance?.config;

    return {
      ...defaultConfig,
      ...(garageCoverSettings as unknown as GarageCoverWidgetSettings['config']),
    };
  }, [widgetInstance]);
};
