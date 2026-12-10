import type { FuelCalculation, FuelCalculatorSettings } from './types';
import { useFuelCalculation } from './useFuelCalculation';
import { useFuelCalculatorSettings } from './useFuelCalculatorSettings';
import { FuelCalculatorDisplay } from './FuelCalculatorDisplay';

type FuelCalculatorProps = Partial<FuelCalculatorSettings> & {
  /** Storybook overrides. */
  previewData?: FuelCalculation;
  /** Embedded live copies never write lap history twice. */
  embedded?: boolean;
};

export const FuelCalculator = ({
  previewData,
  embedded,
  ...props
}: FuelCalculatorProps) => {
  const settings = useFuelCalculatorSettings(props);
  const fuelData = useFuelCalculation(
    settings.safetyMargin,
    settings,
    embedded
  );
  return (
    <FuelCalculatorDisplay {...settings} fuelData={previewData ?? fuelData} />
  );
};
