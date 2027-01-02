import type { ShiftLightWidgetSettings } from '@irdashies/types';
import { useWidgetOfType } from '@irdashies/domain/widgetInstance';

export const useShiftLightSettings = () =>
  useWidgetOfType('shiftlight')?.config as
    ShiftLightWidgetSettings['config'] | undefined;
