import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultFuelCalculatorSettings } from './defaults';
import { demoFuelData } from './demoData';
import { FuelCalculatorDisplay } from './FuelCalculatorDisplay';

const projection = vi.hoisted(() => ({ isOnTrack: false }));

vi.mock('@irdashies/context', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@irdashies/context')>()),
  useDashboard: () => ({ editMode: false, currentDashboard: null }),
  useFuelProjectionSnapshot: () => projection,
}));

const settings = {
  ...defaultFuelCalculatorSettings,
  layoutTree: {
    id: 'root',
    type: 'box' as const,
    direction: 'col' as const,
    widgets: ['fuelAtFinish'],
  },
};

const display = (
  fuelLevel: number,
  lap: { currentLap?: number; lapsRemaining?: number } = {}
) => (
  <FuelCalculatorDisplay
    {...settings}
    fuelUnits="L"
    showOnlyWhenOnTrack={false}
    fuelData={{
      ...demoFuelData,
      currentLap: 5,
      avgLaps: 2,
      lapsRemaining: 10,
      ...lap,
      fuelLevel,
    }}
  />
);

describe('Fuel at End', () => {
  beforeEach(() => {
    projection.isOnTrack = false;
  });

  it('follows the fuel level set in the garage', () => {
    const view = render(display(30));
    expect(screen.getByText('+10.0 L')).toBeInTheDocument();

    view.rerender(display(50));
    expect(screen.getByText('+30.0 L')).toBeInTheDocument();

    view.rerender(display(15));
    expect(screen.getByText('-5.0 L')).toBeInTheDocument();
  });

  it('keeps the garage fuel level after the driver gets in the car', () => {
    const view = render(display(30));
    view.rerender(display(50));

    projection.isOnTrack = true;
    view.rerender(display(50));
    expect(screen.getByText('+30.0 L')).toBeInTheDocument();
  });

  it('holds steady on track until the lap changes', () => {
    projection.isOnTrack = true;
    const view = render(display(30));

    view.rerender(display(29));
    expect(screen.getByText('+10.0 L')).toBeInTheDocument();

    view.rerender(display(27, { currentLap: 6, lapsRemaining: 9 }));
    expect(screen.getByText('+9.0 L')).toBeInTheDocument();
  });
});
