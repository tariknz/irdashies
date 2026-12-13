import { BattleWidgetSettings } from '@irdashies/types';
import { useWidgetOfType } from '@irdashies/domain/widgetInstance';

export const useBattleSettings = ():
  BattleWidgetSettings['config'] | undefined => {
  const widgetInstance = useWidgetOfType('battle');
  const widget = widgetInstance;
  return widget?.config as unknown as BattleWidgetSettings['config'];
};
