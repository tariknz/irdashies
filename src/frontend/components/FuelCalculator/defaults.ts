import { getWidgetDefaultConfig } from '@irdashies/types';
import type { FuelCalculatorSettings } from './types';

const manifestDefaults = getWidgetDefaultConfig('fuel');

export const defaultFuelCalculatorSettings: FuelCalculatorSettings = {
  ...manifestDefaults,
  layoutTree: undefined,
  fuelStatusThresholds: { green: 35, amber: 15, red: 10 },
  widgetStyles: {
    ...manifestDefaults.widgetStyles,
    fuelAtFinish: { labelFontSize: 10, valueFontSize: 14 },
  },
};
