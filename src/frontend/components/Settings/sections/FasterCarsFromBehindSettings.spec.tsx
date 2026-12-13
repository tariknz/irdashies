import { mockDashboardUpdater } from '../mockDashboardUpdater';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getWidgetDefaultConfig, type DashboardLayout } from '@irdashies/types';
import { FasterCarsFromBehindSettings } from './FasterCarsFromBehindSettings';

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
  const { DEFAULT_SIM_WIDGET_SUPPORT } = await import('@irdashies/types');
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
    useSimWidgetSupport: () => DEFAULT_SIM_WIDGET_SUPPORT,
  };
});

const WIDGET_ID = 'fastercarsfrombehind';

const dashboardWith = (overrides: Record<string, unknown> = {}) => {
  mocks.dashboard = {
    widgets: [
      {
        id: WIDGET_ID,
        enabled: true,
        layout: { x: 0, y: 0, width: 405, height: 120 },
        config: {
          ...getWidgetDefaultConfig(WIDGET_ID),
          ...overrides,
        } as unknown as Record<string, unknown>,
      },
    ],
  };
};

const savedConfig = () => {
  const dashboard = mocks.onDashboardUpdated.mock.calls.at(-1)?.[0] as
    DashboardLayout | undefined;
  return dashboard?.widgets.find((widget) => widget.id === WIDGET_ID)?.config;
};

const rowLabels = () =>
  Array.from(document.querySelectorAll<HTMLElement>('[data-sortable-id]')).map(
    (row) => within(row).getAllByRole('switch')[0].getAttribute('aria-label')
  );

const itemSwitch = (name: string) => screen.getByRole('switch', { name });

const formatTrigger = () =>
  screen.queryByRole('button', { name: 'iRacing rating format' });

beforeEach(() => {
  localStorage.clear();
  mocks.onDashboardUpdated.mockClear();
  dashboardWith();
});

describe('FasterCarsFromBehindSettings display order', () => {
  it('lists Class, Driver Name, Rating, Relative and Position in the default order', () => {
    render(<FasterCarsFromBehindSettings />);

    expect(screen.getByRole('heading', { name: 'Display Order' })).toBeTruthy();
    expect(rowLabels()).toEqual([
      'Class',
      'Driver Name',
      'Rating',
      'Relative',
      'Position',
    ]);
    expect(screen.queryByText('Show Driver Badge')).toBeNull();
    expect(screen.queryByText('Distance')).toBeNull();
  });

  it.each([
    ['Class', 'showClass', true],
    ['Driver Name', 'showName', true],
    ['Rating', 'showBadge', false],
    ['Relative', 'showDistance', true],
    ['Position', 'showPosition', false],
  ] as const)('toggling %s writes %s', (label, configKey, initiallyEnabled) => {
    render(<FasterCarsFromBehindSettings />);
    expect(itemSwitch(label)).toHaveAttribute(
      'aria-checked',
      String(initiallyEnabled)
    );

    fireEvent.click(itemSwitch(label));

    expect(savedConfig()?.[configKey]).toBe(!initiallyEnabled);
    expect(itemSwitch(label)).toHaveAttribute(
      'aria-checked',
      String(!initiallyEnabled)
    );
  });

  it('offers the class position only while Class is on', () => {
    render(<FasterCarsFromBehindSettings />);
    const classPosition = () =>
      screen.queryByRole('switch', { name: 'Show Position' });

    expect(classPosition()).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(classPosition() as HTMLElement);
    expect(savedConfig()?.showClassPosition).toBe(false);
    expect(savedConfig()?.showPosition).toBe(false);

    fireEvent.click(itemSwitch('Class'));
    expect(classPosition()).toBeNull();
  });

  it('offers Remove Numbers From Names only while Driver Name is on', () => {
    render(<FasterCarsFromBehindSettings />);
    const removeNumbers = () =>
      screen.queryByRole('switch', { name: 'Remove Numbers From Names' });

    expect(removeNumbers()).not.toBeNull();
    fireEvent.click(removeNumbers() as HTMLElement);
    expect(savedConfig()?.removeNumbersFromName).toBe(true);

    fireEvent.click(itemSwitch('Driver Name'));
    expect(removeNumbers()).toBeNull();
  });

  it('hides Remove Numbers From Names when Driver Name is saved off', () => {
    dashboardWith({ showName: false });
    render(<FasterCarsFromBehindSettings />);

    expect(
      screen.queryByRole('switch', { name: 'Remove Numbers From Names' })
    ).toBeNull();
  });

  it('offers the iRacing rating formats only while Rating is on', () => {
    render(<FasterCarsFromBehindSettings />);
    expect(formatTrigger()).toBeNull();

    fireEvent.click(itemSwitch('Rating'));
    fireEvent.click(formatTrigger() as HTMLElement);

    const options = within(
      screen.getByRole('listbox', { name: 'iRacing rating formats' })
    ).getAllByRole('option');
    expect(options).toHaveLength(12);
    expect(options[4]).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(options[10]);
    expect(savedConfig()?.badgeFormat).toBe('rating-bw-no-license');
    expect(savedConfig()?.showBadge).toBe(true);

    fireEvent.click(itemSwitch('Rating'));
    expect(formatTrigger()).toBeNull();
  });

  it('respects a saved display order and writes a new one on reorder', () => {
    dashboardWith({ displayOrder: ['distance', 'driverName', 'badge'] });
    render(<FasterCarsFromBehindSettings />);

    expect(rowLabels()).toEqual([
      'Class',
      'Relative',
      'Driver Name',
      'Rating',
      'Position',
    ]);

    fireEvent.click(screen.getByRole('button', { name: 'Move Relative down' }));

    expect(savedConfig()?.displayOrder).toEqual([
      'class',
      'driverName',
      'distance',
      'badge',
      'position',
    ]);
    expect(rowLabels()).toEqual([
      'Class',
      'Driver Name',
      'Relative',
      'Rating',
      'Position',
    ]);
  });

  it('resets to the default order', () => {
    dashboardWith({ displayOrder: ['badge', 'distance', 'driverName'] });
    render(<FasterCarsFromBehindSettings />);

    fireEvent.click(
      screen.getByRole('button', { name: 'Reset to Default Order' })
    );

    expect(savedConfig()?.displayOrder).toEqual([
      'class',
      'driverName',
      'badge',
      'distance',
      'position',
    ]);
    expect(rowLabels()).toEqual([
      'Class',
      'Driver Name',
      'Rating',
      'Relative',
      'Position',
    ]);
  });
});

describe('FasterCarsFromBehindSettings for an instance', () => {
  it('shows and saves the settings of the instance being edited', () => {
    mocks.dashboard?.widgets.push({
      id: 'fastercarsfrombehind-b',
      type: WIDGET_ID,
      enabled: true,
      layout: { x: 0, y: 0, width: 405, height: 120 },
      config: {
        ...getWidgetDefaultConfig(WIDGET_ID),
        showName: false,
      } as unknown as Record<string, unknown>,
    });
    render(<FasterCarsFromBehindSettings widgetId="fastercarsfrombehind-b" />);

    expect(itemSwitch('Driver Name')).toHaveAttribute('aria-checked', 'false');

    fireEvent.click(itemSwitch('Relative'));

    const dashboard = mocks.onDashboardUpdated.mock.calls.at(-1)?.[0] as
      DashboardLayout | undefined;
    const config = (id: string) =>
      dashboard?.widgets.find((widget) => widget.id === id)?.config;
    expect(config('fastercarsfrombehind-b')).toMatchObject({
      showName: false,
      showDistance: false,
    });
    expect(config(WIDGET_ID)).toMatchObject({
      showName: true,
      showDistance: true,
    });
  });
});
