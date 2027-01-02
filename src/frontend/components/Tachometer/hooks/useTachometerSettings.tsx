import type { TachometerWidgetSettings } from '@irdashies/types';
import { useWidgetOfType } from '@irdashies/domain/widgetInstance';

export const useTachometerSettings = () =>
  useWidgetOfType('tachometer')?.config as
    TachometerWidgetSettings['config'] | undefined;
