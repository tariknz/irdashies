import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { WithWidgetDemo } from '@irdashies/frontend/widgetDemo/demoable';
import { FuelCalculator } from './FuelCalculator';
import { FuelCalculatorDisplay } from './FuelCalculatorDisplay';
import { useFuelLogger } from './useFuelLogger';
import { demoFuelData } from './demoData';
import fuelDemo from './widgetDemo';

vi.mock('@irdashies/context', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@irdashies/context')>()),
  useDashboard: () => ({ currentDashboard: null }),
}));
vi.mock('./useFuelLogger', () => ({ useFuelLogger: vi.fn() }));
vi.mock('./FuelCalculatorDisplay', () => ({
  FuelCalculatorDisplay: vi.fn(() => null),
}));

const lastFuelData = () =>
  vi.mocked(FuelCalculatorDisplay).mock.lastCall?.[0].fuelData;

describe('Fuel Calculator', () => {
  it('shows demo data without the live calculation or persistence', () => {
    vi.mocked(useFuelLogger).mockClear();
    render(
      <WithWidgetDemo demo={fuelDemo}>
        <FuelCalculator />
      </WithWidgetDemo>
    );
    expect(lastFuelData()).toBe(demoFuelData);
    expect(useFuelLogger).not.toHaveBeenCalled();
  });

  it('shows the live calculation outside the demo', () => {
    render(<FuelCalculator />);
    expect(lastFuelData()).not.toBe(demoFuelData);
    expect(useFuelLogger).toHaveBeenCalled();
  });
});
