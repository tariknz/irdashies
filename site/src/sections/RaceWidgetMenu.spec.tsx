import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { RaceWidgetMenu } from './RaceWidgetMenu';

it('groups iRacing widgets alphabetically and lets visitors filter and toggle them', () => {
  const onToggle = vi.fn();
  render(
    <RaceWidgetMenu
      activeWidgets={new Set(['standings'])}
      onToggle={onToggle}
    />
  );
  fireEvent.click(screen.getByText('All widgets'));
  expect(screen.queryByText('Tyre Panel')).not.toBeInTheDocument();
  const groups = screen.getAllByRole('group', { name: /.+/ });
  expect(groups.length).toBeGreaterThan(1);
  for (const group of groups) {
    const names = within(group)
      .getAllByRole('button')
      .map((button) => button.textContent.trim());
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
  }

  const search = screen.getByRole('searchbox');
  fireEvent.change(search, { target: { value: ' StandINGS ' } });
  const standings = screen.getByRole('button', { name: 'Standings' });
  expect(standings).toHaveAttribute('aria-pressed', 'true');
  expect(screen.queryByText('Radar')).not.toBeInTheDocument();
  fireEvent.click(standings);
  expect(onToggle).toHaveBeenCalledWith('standings');
  fireEvent.keyDown(search, { key: 'Escape' });
  expect(
    screen.getByText('All widgets').closest('details')
  ).not.toHaveAttribute('open');
});
