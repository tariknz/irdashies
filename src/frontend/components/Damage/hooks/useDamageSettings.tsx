import {
  deepMergeConfig,
  getWidgetDefaultConfig,
  getWidgetManifest,
  isConfigValid,
  type DamageConfig,
} from '@irdashies/types';
import { useWidgetOfType } from '@irdashies/domain/widgetInstance';

const defaults = getWidgetDefaultConfig('damage') as unknown as DamageConfig;
const properties = getWidgetManifest('damage')?.properties ?? {};

export const useDamageSettings = (): DamageConfig => {
  const widgetInstance = useWidgetOfType('damage');
  const saved = widgetInstance?.config;
  const merged = deepMergeConfig(
    defaults as unknown as Record<string, unknown>,
    saved
  ) as unknown as DamageConfig;
  return isConfigValid(properties, merged) ? merged : defaults;
};
