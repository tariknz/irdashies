import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { AboutSettings } from './AboutSettings';

const bridge = vi.hoisted(() => ({
  getAnalyticsOptOut: vi.fn(),
  setAnalyticsOptOut: vi.fn(),
  getPitTimingSharing: vi.fn(),
  setPitTimingSharing: vi.fn(),
}));
vi.mock('@irdashies/context', () => ({
  useDashboard: () => ({ bridge, version: 'test' }),
}));
const timing = () =>
  screen.getByRole('checkbox', { name: /Share iRacing pit stop times/ });

beforeEach(() => {
  vi.clearAllMocks();
  bridge.getAnalyticsOptOut.mockResolvedValue(false);
  bridge.getPitTimingSharing.mockResolvedValue(true);
});

it('shows the default and lets drivers turn off timing sharing independently', async () => {
  render(<AboutSettings />);
  await waitFor(() => expect(timing()).toBeChecked());
  expect(bridge.setPitTimingSharing).not.toHaveBeenCalled();
  fireEvent.click(timing());
  await waitFor(() => expect(timing()).not.toBeChecked());
  expect(bridge.setPitTimingSharing).toHaveBeenCalledWith(false);
  expect(bridge.setAnalyticsOptOut).not.toHaveBeenCalled();
});

it('preserves a saved opt-out until explicitly re-enabled', async () => {
  bridge.getPitTimingSharing.mockResolvedValue(false);
  render(<AboutSettings />);
  await waitFor(() => expect(timing()).toBeEnabled());
  expect(timing()).not.toBeChecked();
  expect(bridge.setPitTimingSharing).not.toHaveBeenCalled();
  fireEvent.click(timing());
  await waitFor(() => expect(timing()).toBeChecked());
  expect(bridge.setPitTimingSharing).toHaveBeenCalledWith(true);
  expect(bridge.setAnalyticsOptOut).not.toHaveBeenCalled();
});

it('can revoke a saved choice while analytics is off but cannot enable sharing', async () => {
  bridge.getAnalyticsOptOut.mockResolvedValue(true);
  bridge.getPitTimingSharing.mockResolvedValue(true);
  render(<AboutSettings />);
  await waitFor(() => expect(timing()).toBeChecked());
  fireEvent.click(timing());
  await waitFor(() => expect(timing()).toBeDisabled());
  expect(bridge.setPitTimingSharing).toHaveBeenCalledWith(false);
  expect(timing()).not.toBeChecked();
});
