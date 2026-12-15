import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { RunningStateProvider } from '@irdashies/context';
import { getWidgetDefaultConfig } from '@irdashies/types';
import gantry from './widget';

vi.mock('../../context/DashboardContext/DashboardContext', () => ({
  useDashboard: () => ({ currentDashboard: { widgets: [] } }),
  useDashboardBridge: () => undefined,
  useGeneralSettings: () => undefined,
}));

it('renders the standalone Gantry with saved standings and dock settings', async () => {
  const Widget = gantry.component;
  const config = getWidgetDefaultConfig('gantry');
  render(
    <RunningStateProvider bridge={{ onRunningState: () => undefined }}>
      <Widget {...config} />
    </RunningStateProvider>
  );

  expect(
    await screen.findByRole('heading', { name: 'Gantry' }, { timeout: 5000 })
  ).toBeInTheDocument();
});
