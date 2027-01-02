import { RelativeWidgetSettings } from '@irdashies/types';
import { useWidgetOfType } from '@irdashies/domain/widgetInstance';

export const useRelativeSettings = (): RelativeWidgetSettings['config'] => {
  const widgetInstance = useWidgetOfType('relative');
  const widget = widgetInstance?.config;
  return widget as unknown as RelativeWidgetSettings['config'];
};
