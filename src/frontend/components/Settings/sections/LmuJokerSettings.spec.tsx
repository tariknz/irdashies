import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LmuJokerSettings } from './LmuJokerSettings';

const bridge = vi.hoisted(() => ({
  getLmuEstimatedRaces: vi.fn(),
  setLmuEstimatedJoker: vi.fn(),
}));

vi.mock('@irdashies/context', () => ({
  useDashboard: () => ({ bridge }),
}));

const race = {
  at: 1_798_000_000_000,
  classSize: 20,
  classPosition: 5,
  contacts: 2,
  trackLimitPoints: 1.5,
  laps: 30,
  joker: false,
};

describe('LmuJokerSettings', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    bridge.getLmuEstimatedRaces.mockResolvedValue([race]);
    bridge.setLmuEstimatedJoker.mockResolvedValue(undefined);
  });

  it('lists the player races and saves a joker toggle', async () => {
    render(<LmuJokerSettings />);
    const toggle = await screen.findByRole('switch');
    expect(toggle).toHaveAttribute('aria-checked', 'false');

    fireEvent.click(toggle);
    await waitFor(() =>
      expect(bridge.setLmuEstimatedJoker).toHaveBeenCalledWith(race.at, true)
    );
    expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', 'true');
  });

  it('shows the empty state when there are no races', async () => {
    bridge.getLmuEstimatedRaces.mockResolvedValue([]);
    render(<LmuJokerSettings />);
    expect(
      await screen.findByText('No LMU races found yet.')
    ).toBeInTheDocument();
  });
});
