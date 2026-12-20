import { mockDashboardUpdater } from '../mockDashboardUpdater';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getWidgetDefaultConfig,
  type DashboardLayout,
  type DashboardWidget,
} from '@irdashies/types';
import { StandingsSettings } from './StandingsSettings';

const mocks = vi.hoisted(() => ({
  dashboard: undefined as DashboardLayout | undefined,
  listeners: new Set<() => void>(),
  onDashboardUpdated: vi.fn((dashboard: DashboardLayout) => {
    mocks.dashboard = dashboard;
    mocks.listeners.forEach((listener) => listener());
  }),
}));

vi.mock('@irdashies/context', async () => {
  const { useSyncExternalStore } = await import('react');
  const { DEFAULT_SIM_WIDGET_SUPPORT: support } =
    await import('@irdashies/types');
  return {
    useDashboard: () => ({
      currentDashboard: useSyncExternalStore(
        (onChange) => {
          mocks.listeners.add(onChange);
          return () => mocks.listeners.delete(onChange);
        },
        () => mocks.dashboard
      ),
      onDashboardUpdated: mockDashboardUpdater(
        () => mocks.dashboard,
        mocks.onDashboardUpdated
      ),
    }),
    useActiveSimulator: () => null,
    useSimWidgetSupport: () => support,
  };
});

const layout = { x: 0, y: 0, width: 100, height: 100 };
const config = (opacity: number) => ({
  ...getWidgetDefaultConfig('standings'),
  background: { opacity },
});

const overlay: DashboardWidget = {
  id: 'standings',
  enabled: true,
  layout,
  config: config(80) as unknown as Record<string, unknown>,
};
const gantryLayout: DashboardWidget = {
  id: 'standings-g1',
  type: 'standings',
  enabled: true,
  layout,
  placement: 'gantry',
  config: config(20) as unknown as Record<string, unknown>,
};

const tab = (name: string) => screen.queryByRole('button', { name });

describe('StandingsSettings', () => {
  beforeEach(() => {
    mocks.onDashboardUpdated.mockClear();
    localStorage.clear();
    mocks.dashboard = { widgets: [overlay, gantryLayout] };
  });

  it('indents the manufacturer count options under a bar, like the estimated laps one', () => {
    const defaults = getWidgetDefaultConfig('standings');
    const withManufacturers = (enabled: boolean): DashboardWidget => ({
      ...overlay,
      config: {
        ...config(80),
        classHeaderStyle: {
          ...defaults.classHeaderStyle,
          manufacturerStats: { enabled, cap: 5, showPlayerManufacturer: false },
        },
      } as unknown as Record<string, unknown>,
    });

    mocks.dashboard = { widgets: [withManufacturers(true)] };
    const { unmount } = render(<StandingsSettings />);
    fireEvent.click(screen.getByRole('button', { name: 'Styling' }));
    const options = screen.getByTestId('manufacturer-counts-options');
    for (const indent of ['ml-2', 'pl-4', 'border-l-2']) {
      expect(options.classList).toContain(indent);
    }
    expect(within(options).getByText('Max manufacturers to show')).toBeTruthy();
    expect(
      within(options).getByText('Always show your manufacturer')
    ).toBeTruthy();
    unmount();

    // Switched off: no sub-options.
    mocks.dashboard = { widgets: [withManufacturers(false)] };
    render(<StandingsSettings />);
    fireEvent.click(screen.getByRole('button', { name: 'Styling' }));
    expect(screen.queryByTestId('manufacturer-counts-options')).toBeNull();
    expect(screen.queryByText('Max manufacturers to show')).toBeNull();
  });

  it('turns a column Reactive and back, with no column reactive by default', () => {
    render(<StandingsSettings />);
    const reactive = screen.getByRole('switch', {
      name: 'Pit Status reactive',
    });
    expect(reactive).toHaveAttribute('aria-checked', 'false');
    // Badge width only matters once some column is reactive.
    expect(
      screen.queryByRole('switch', { name: 'Badges Add Width' })
    ).toBeNull();

    fireEvent.click(reactive);

    const saved = () =>
      (
        mocks.onDashboardUpdated.mock.calls.at(-1)?.[0] as DashboardLayout
      ).widgets.find((widget) => widget.id === 'standings')?.config;
    expect(saved()?.reactiveColumns).toEqual(['pitStatus']);
    expect(
      screen.getByRole('switch', { name: 'Badges Add Width' })
    ).toHaveAttribute('aria-checked', 'true');

    fireEvent.click(
      screen.getByRole('switch', { name: 'Pit Status reactive' })
    );
    expect(saved()?.reactiveColumns).toEqual([]);
  });

  it('offers Reactive only for columns that can be reactive', () => {
    render(<StandingsSettings />);
    expect(
      screen.getByRole('switch', { name: 'Last Time reactive' })
    ).toBeTruthy();
    expect(
      screen.queryByRole('switch', { name: 'Position reactive' })
    ).toBeNull();
  });

  it('is the overlay page by default', () => {
    render(<StandingsSettings />);

    expect(tab('Visibility')).not.toBeNull();
    expect(screen.queryByText('Gantry')).toBeNull();
    expect(screen.queryByText('Copy settings from overlay')).toBeNull();
  });

  it('shows the rendered default name format and saves a new explicit selection', () => {
    render(<StandingsSettings />);
    const defaultFormat = screen.getByRole('button', {
      name: 'Max Emilian Verstappen',
    });
    expect(defaultFormat).toHaveAttribute('aria-pressed', 'true');
    expect(mocks.onDashboardUpdated).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Max Verstappen' }));
    expect(
      screen.getByRole('button', { name: 'Max Verstappen' })
    ).toHaveAttribute('aria-pressed', 'true');
    const next = mocks.onDashboardUpdated.mock.calls.at(
      -1
    )?.[0] as DashboardLayout;
    expect(
      next.widgets.find((widget) => widget.id === 'standings')?.config
        ?.driverName
    ).toMatchObject({ nameFormat: 'name-surname' });
  });

  it('edits the Gantry-only layout it is given and marks it', () => {
    render(<StandingsSettings widgetId="standings-g1" />);

    expect(screen.getByText('Gantry')).toBeTruthy();
    expect(tab('Visibility')).toBeNull();
    expect(screen.queryByText('Reset Position')).toBeNull();
  });

  it('copies the overlay settings into the layout', () => {
    render(<StandingsSettings widgetId="standings-g1" />);

    fireEvent.click(screen.getByText('Copy settings from overlay'));

    const next = mocks.onDashboardUpdated.mock.calls.at(-1)?.[0] as
      DashboardLayout | undefined;
    expect(
      next?.widgets.find((w) => w.id === 'standings-g1')?.config
    ).toMatchObject({ background: { opacity: 80 } });
  });

  it('has no enabled switch on a Gantry-only layout', () => {
    const headerSwitch = () =>
      screen
        .getByRole('heading', { level: 2 })
        .parentElement?.querySelector('[role="switch"]') ?? null;
    mocks.dashboard = {
      widgets: [overlay, { ...gantryLayout, placement: undefined }],
    };
    const { unmount } = render(<StandingsSettings widgetId="standings-g1" />);
    expect(headerSwitch()).not.toBeNull();
    unmount();

    mocks.dashboard = { widgets: [overlay, gantryLayout] };
    render(<StandingsSettings widgetId="standings-g1" />);
    expect(headerSwitch()).toBeNull();
  });
});
