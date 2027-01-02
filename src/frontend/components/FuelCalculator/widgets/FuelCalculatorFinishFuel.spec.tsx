import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { defaultFuelCalculatorSettings } from '../defaults';
import { demoFuelData } from '../demoData';
import { FuelCalculatorFinishFuel } from './FuelCalculatorFinishFuel';

const renderWidget = (
  data: Partial<typeof demoFuelData>,
  settings = defaultFuelCalculatorSettings
) => {
  const value = { ...demoFuelData, ...data };
  return render(
    <FuelCalculatorFinishFuel
      fuelData={value}
      displayData={value}
      settings={settings}
    />
  );
};

describe('FuelCalculatorFinishFuel', () => {
  it('shows only fuel at end for cars without virtual energy', () => {
    renderWidget({ fuelAtFinish: 12.3 });
    expect(screen.getByText('+12.3 L')).toBeInTheDocument();
    expect(screen.queryByText('VE')).toBeNull();
  });

  it('shows remaining virtual energy at end alongside fuel in LMU', () => {
    renderWidget({
      fuelAtFinish: -42.3,
      isEnergyLimited: true,
      virtualEnergy: 80,
      avgVirtualEnergyPerLap: 4.1,
      lapsRemaining: 10,
    });
    expect(screen.getByText('-42.3 L')).toHaveClass('text-red-400');
    expect(screen.getByText('VE')).toBeInTheDocument();
    expect(screen.getByText('+39.0%')).toHaveClass('text-emerald-400');
  });

  it('colours a virtual energy deficit independently of fuel', () => {
    renderWidget({
      fuelAtFinish: 10,
      isEnergyLimited: true,
      virtualEnergy: 20,
      avgVirtualEnergyPerLap: 5,
      lapsRemaining: 10,
    });
    expect(screen.getByText('+10.0 L')).toHaveClass('text-emerald-400');
    expect(screen.getByText('-30.0%')).toHaveClass('text-red-400');
  });

  it('lets the fuel and virtual-energy values wrap in a narrow split layout', () => {
    renderWidget({
      fuelAtFinish: -42.3,
      isEnergyLimited: true,
      virtualEnergy: 80,
      avgVirtualEnergyPerLap: 4.1,
      lapsRemaining: 10,
    });
    const values = screen.getByText('-42.3 L').parentElement;
    expect(values).toHaveClass('flex-wrap', 'min-w-0');
    expect(values).not.toHaveClass('shrink-0');
  });

  it('hides virtual energy when its display setting is off', () => {
    renderWidget(
      {
        isEnergyLimited: true,
        virtualEnergy: 80,
        avgVirtualEnergyPerLap: 4.1,
        lapsRemaining: 10,
      },
      { ...defaultFuelCalculatorSettings, showVirtualEnergy: false }
    );
    expect(screen.queryByText('VE')).toBeNull();
  });

  it('does not invent a virtual energy projection without measured usage', () => {
    renderWidget({
      isEnergyLimited: true,
      virtualEnergy: 80,
      avgVirtualEnergyPerLap: undefined,
      lapsRemaining: 10,
    });
    expect(screen.queryByText('VE')).toBeNull();
  });
});
