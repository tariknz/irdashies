import { memo } from 'react';
import { useChannelSelector } from '@irdashies/context';
import type { DriverControlsSnapshot, InputConfig } from '@irdashies/types';
import { resolveSpeedUnit } from '@irdashies/utils/units';
import { InputCornerSpeedsDisplay } from './InputCornerSpeedsDisplay';
import { useCornerSpeeds } from './useCornerSpeeds';

export interface InputCornerSpeedsProps {
  unit: InputConfig['gear']['unit'];
  colorComparison?: boolean;
}

const selectDisplayUnits = (snapshot: DriverControlsSnapshot) =>
  snapshot.displayUnits;

/** Reads its own data, so layouts without it pay nothing for it. */
export const InputCornerSpeeds = memo(
  ({ unit, colorComparison }: InputCornerSpeedsProps) => {
    const speeds = useCornerSpeeds();
    const displayUnits = useChannelSelector(
      'driver-controls.snapshot',
      selectDisplayUnits
    );
    return (
      <InputCornerSpeedsDisplay
        speeds={speeds}
        unit={resolveSpeedUnit(unit, displayUnits)}
        colorComparison={colorComparison}
      />
    );
  }
);
InputCornerSpeeds.displayName = 'InputCornerSpeeds';
