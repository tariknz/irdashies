import { InformationBarWidgetSettings } from '@irdashies/types';
import { useWidgetOfType } from '@irdashies/domain/widgetInstance';

export const useInformationBarSettings = () => {
  const widgetInstance = useWidgetOfType('infobar');

  const infobarSettings = widgetInstance?.config;

  return infobarSettings as unknown as InformationBarWidgetSettings['config'];
};
