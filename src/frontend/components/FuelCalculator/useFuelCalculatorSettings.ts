import { useWidgetOfType } from '@irdashies/domain/widgetInstance';
import { defaultFuelCalculatorSettings } from './defaults';
import type { FuelCalculatorSettings } from './types';

export function useFuelCalculatorSettings(
  props: Partial<FuelCalculatorSettings>
) {
  const saved = useWidgetOfType('fuel')?.config as
    Partial<FuelCalculatorSettings> | undefined;
  return { ...defaultFuelCalculatorSettings, ...saved, ...props };
}
