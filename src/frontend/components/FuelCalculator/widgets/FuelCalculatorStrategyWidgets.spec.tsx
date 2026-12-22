import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { defaultFuelCalculatorSettings } from '../defaults';
import { demoFuelData } from '../demoData';
import { FuelCalculatorPitScenarios } from './FuelCalculatorPitScenarios';
import { FuelCalculatorTargetMessage } from './FuelCalculatorTargetMessage';

vi.mock('@irdashies/context', () => ({
  useFuelProjectionSnapshot: () => ({ sessionType: 'Race' }),
}));

const settings = {
  ...defaultFuelCalculatorSettings,
  enableTargetPitLap: true,
  targetPitLap: 15,
};

describe('energy-aware pit strategy widgets', () => {
  it('hides the target fuel need when the configured pit lap is unreachable', () => {
    const displayData = { ...demoFuelData, lapsWithBudget: 10 };
    const view = render(
      <FuelCalculatorTargetMessage
        fuelData={demoFuelData}
        displayData={displayData}
        settings={settings}
      />
    );
    expect(screen.getByText('--')).toBeInTheDocument();

    view.rerender(
      <FuelCalculatorTargetMessage
        fuelData={demoFuelData}
        displayData={{ ...displayData, lapsWithBudget: 12 }}
        settings={settings}
      />
    );
    expect(screen.queryByText('--')).toBeNull();
  });

  it('labels pit scenarios against the combined reachability bound', () => {
    const displayData = {
      ...demoFuelData,
      lapsWithBudget: 4,
      targetScenarios: [
        { laps: 3, fuelPerLap: 2, isCurrentTarget: false },
        { laps: 4, fuelPerLap: 2, isCurrentTarget: true },
        { laps: 5, fuelPerLap: 2, isCurrentTarget: false },
      ],
    };
    render(
      <FuelCalculatorPitScenarios
        fuelData={demoFuelData}
        displayData={displayData}
        settings={settings}
      />
    );

    expect(screen.getByText('Ideal')).toBeInTheDocument();
    expect(screen.getByText('-1 Lap')).toBeInTheDocument();
    expect(screen.getByText('+1 Lap')).toBeInTheDocument();
  });
});
