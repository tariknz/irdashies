import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { defaultFuelCalculatorSettings } from '../defaults';
import { demoFuelData } from '../demoData';
import { FuelCalculatorConsumptionGrid } from './FuelCalculatorConsumptionGrid';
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
  it('hides the target fuel need when verified virtual energy cannot reach it', () => {
    const displayData = {
      ...demoFuelData,
      isEnergyLimited: true,
      lapsWithEnergy: 10,
    };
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
        displayData={{ ...displayData, lapsWithEnergy: 13 }}
        settings={settings}
      />
    );
    expect(screen.queryByText('--')).toBeNull();
  });

  it('keeps fuel-only target estimates beyond current fuel reach', () => {
    render(
      <FuelCalculatorTargetMessage
        fuelData={demoFuelData}
        displayData={{ ...demoFuelData, isEnergyLimited: false }}
        settings={{ ...settings, targetPitLap: 17 }}
      />
    );

    expect(screen.queryByText('--')).toBeNull();
  });

  it('uses the selected consumption basis for energy-limited reachability', () => {
    const displayData = {
      ...demoFuelData,
      isEnergyLimited: true,
      lapsWithEnergy: 20,
    };
    const view = render(
      <FuelCalculatorTargetMessage
        fuelData={demoFuelData}
        displayData={displayData}
        settings={{ ...settings, targetPitLap: 17 }}
      />
    );
    expect(screen.getByText('--')).toBeInTheDocument();

    view.rerender(
      <FuelCalculatorTargetMessage
        fuelData={demoFuelData}
        displayData={displayData}
        settings={{
          ...settings,
          targetPitLap: 17,
          targetPitLapBasis: 'min',
        }}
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

  it('checks tank capacity at the planned stop instead of the window open', () => {
    const fuelData = { ...demoFuelData, fuelTankCapacity: 100 };
    const displayData = {
      ...demoFuelData,
      fuelLevel: 100,
      lapsWithFuel: 20,
      lapsWithEnergy: 25,
      avgLaps: 5,
      avg10Laps: 5,
      fuelToAdd: 75,
      plannedStopFuel: 25,
      currentLap: 9,
      pitWindowOpen: 10,
      pitWindowClose: 25,
      isEnergyLimited: true,
    };

    render(
      <FuelCalculatorConsumptionGrid
        fuelData={fuelData}
        displayData={displayData}
        settings={defaultFuelCalculatorSettings}
      />
    );

    expect(screen.getByText('+75.00 L')).toHaveClass('text-emerald-400');
  });
});

it('distinguishes unknown energy refill from a verified zero', () => {
  const data = {
    ...demoFuelData,
    isEnergyLimited: true,
    virtualEnergy: 40,
    avgVirtualEnergyPerLap: 5,
    lapsWithEnergy: 8,
    energyToAdd: 0,
  };
  const grid = (rangeOnly: boolean) => (
    <FuelCalculatorConsumptionGrid
      fuelData={data}
      displayData={{ ...data, rangeOnly }}
    />
  );
  const view = render(grid(true));
  expect(
    screen.getByText('5.0%').parentElement?.lastElementChild
  ).toHaveTextContent('--');
  view.rerender(grid(false));
  expect(screen.getByText('+0%')).toBeInTheDocument();
});
