import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PitStopsView } from './GantryPitStops';
import { samplePitStopData } from './pitStopsSample';

const renderView = (
  overrides: Partial<Parameters<typeof PitStopsView>[0]> = {}
) => {
  const props = {
    data: samplePitStopData(),
    followedCarIdx: null,
    classFilter: null,
    onClassFilterChange: vi.fn(),
    mode: 'stops' as const,
    onModeChange: vi.fn(),
    teamFilter: null,
    onTeamFilterChange: vi.fn(),
    ...overrides,
  };
  render(<PitStopsView {...props} />);
  return props;
};

const bodyRows = () =>
  within(screen.getAllByRole('table')[0]).getAllByRole('row').slice(1);

describe('PitStopsView', () => {
  it("starts on the player's class", () => {
    renderView();
    // Twelve Clios with three stops each, plus one still in the pits.
    expect(bodyRows()).toHaveLength(37);
    expect(screen.queryByText('GT4', { selector: 'td' })).toBeNull();
  });

  it('lists every class with All', () => {
    renderView({ classFilter: 'all' });
    expect(bodyRows()).toHaveLength(37 + 13);
    expect(
      screen.getAllByText('GT4', { selector: 'td' }).length
    ).toBeGreaterThan(0);
  });

  it('shows cars still in the pit lane', () => {
    renderView();
    expect(screen.getByText('In pit lane')).toBeTruthy();
    expect(screen.getAllByText('In pits').length).toBeGreaterThan(0);
  });

  it("filters to one team's stops", () => {
    renderView({ teamFilter: 2 });
    expect(bodyRows()).toHaveLength(3);
  });

  it('marks a drive-through', () => {
    renderView({ classFilter: '2' });
    expect(screen.getByText('Drive-through')).toBeTruthy();
  });

  it('does not call a visit the end of the session cut short a drive-through', () => {
    const data = samplePitStopData();
    const rows = data.rows.map((row) =>
      row.stop.stallTime === null
        ? { ...row, stop: { ...row.stop, endedWithSession: true } }
        : row
    );
    renderView({ data: { ...data, rows }, classFilter: '2' });
    expect(bodyRows()).toHaveLength(13);
    expect(screen.queryByText('Drive-through')).toBeNull();
  });

  it('expands a team to its stops', () => {
    renderView({ mode: 'teams' });
    const team = screen.getByText('Team D');
    fireEvent.click(team);
    expect(screen.getAllByRole('table')).toHaveLength(2);
  });

  it('expands a team from its caret button with the keyboard', async () => {
    const user = userEvent.setup();
    renderView({ mode: 'teams' });
    const show = screen.getAllByRole('button', { name: /^Show stops for/ })[0];
    expect(show.getAttribute('aria-expanded')).toBe('false');
    expect(show.tabIndex).toBe(0);
    show.focus();
    await user.keyboard('{Enter}');
    expect(screen.getAllByRole('table')).toHaveLength(2);
    const hide = screen.getByRole('button', { name: /^Hide stops for/ });
    expect(hide.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(hide);
    await user.keyboard(' ');
    expect(screen.getAllByRole('table')).toHaveLength(1);
  });

  it('asks the Gantry to switch view', () => {
    const props = renderView();
    fireEvent.click(screen.getByRole('button', { name: 'Teams' }));
    expect(props.onModeChange).toHaveBeenCalledWith('teams');
  });

  it('does not show an estimated service', () => {
    renderView();
    expect(screen.queryByText(/estimate/i)).toBeNull();
    expect(screen.queryByText(/tyres/i)).toBeNull();
  });

  it('disables the replay buttons while the sim is live', () => {
    renderView();
    const buttons = screen.getAllByRole('button', { name: '-5s' });
    buttons.forEach((button) =>
      expect(button).toHaveProperty('disabled', true)
    );
  });

  it('jumps the replay to 5s before the car reached its pit box', () => {
    const replayPitStop = vi.fn(() => Promise.resolve());
    Object.defineProperty(window, 'raceControlBridge', {
      configurable: true,
      value: { replayPitStop },
    });
    renderView({ teamFilter: 2, isReplayPlaying: true });
    // Newest first: car 2's third stop, on lap 56.
    fireEvent.click(screen.getAllByRole('button', { name: '-5s' })[0]);
    expect(replayPitStop).toHaveBeenCalledWith(
      {
        sessionNum: 2,
        sessionTime: 56 * 136 + 2 * 3 + 11,
        carNumber: '12',
        carIdx: 2,
        driverName: 'Driver 2-3',
      },
      5
    );
  });

  it('says when there are no stops', () => {
    renderView({ data: samplePitStopData({ empty: true }) });
    expect(screen.getByText('No pit stops yet.')).toBeTruthy();
  });
});
