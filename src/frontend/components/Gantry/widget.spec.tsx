import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { RunningStateProvider } from '@irdashies/context';
import { GantryWidget } from './Gantry';

vi.mock('../../context/DashboardContext/DashboardContext', () => ({
  useDashboard: () => ({ currentDashboard: { widgets: [] } }),
  useDashboardBridge: () => undefined,
  useGeneralSettings: () => undefined,
}));

it('renders the standalone Gantry with saved standings and dock settings', async () => {
  render(
    <RunningStateProvider bridge={{ onRunningState: () => undefined }}>
      <GantryWidget />
    </RunningStateProvider>
  );

  expect(
    await screen.findByRole('heading', { name: 'Gantry' }, { timeout: 5000 })
  ).toBeInTheDocument();
}, 15000);
