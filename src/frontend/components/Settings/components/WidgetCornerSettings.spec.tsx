import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DashboardLayout, DashboardWidget } from '@irdashies/types';
import { WidgetCornerSettings } from './WidgetCornerSettings';
import { mockDashboardUpdater } from '../mockDashboardUpdater';

const mocks = vi.hoisted(() => ({
  dashboard: undefined as DashboardLayout | undefined,
  listeners: new Set<() => void>(),
  update: vi.fn((dashboard: DashboardLayout) => {
    mocks.dashboard = dashboard;
    mocks.listeners.forEach((listener) => listener());
  }),
}));

vi.mock('@irdashies/context', async () => {
  const { useSyncExternalStore } = await import('react');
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
        mocks.update
      ),
    }),
  };
});

const layout = { x: 0, y: 0, width: 100, height: 100 };
const widget = (id: string, extra: Partial<DashboardWidget> = {}) =>
  ({
    id,
    enabled: true,
    layout,
    config: { opacity: 40 },
    ...extra,
  }) as DashboardWidget;

const savedWidget = (id: string) =>
  mocks.update.mock.lastCall?.[0].widgets.find(
    (w: DashboardWidget) => w.id === id
  );

describe('WidgetCornerSettings', () => {
  beforeEach(() => {
    mocks.update.mockClear();
    mocks.dashboard = {
      widgets: [widget('fuel'), widget('standings', { scale: 125 })],
    };
  });

  it('starts off, following the general Corner Radius', () => {
    render(<WidgetCornerSettings widgetId="standings" />);
    expect(
      screen.getByRole('switch', { name: 'Override Corner Radius' })
    ).toHaveAttribute('aria-checked', 'false');
    expect(screen.queryByRole('slider')).toBeNull();
  });

  it('turns on with 6px corners, keeping the rest of the widget', () => {
    render(<WidgetCornerSettings widgetId="standings" />);
    fireEvent.click(
      screen.getByRole('switch', { name: 'Override Corner Radius' })
    );

    expect(savedWidget('standings')).toMatchObject({
      scale: 125,
      config: { opacity: 40 },
      corners: { tl: 6, tr: 6, br: 6, bl: 6 },
    });
    expect(savedWidget('fuel')).not.toHaveProperty('corners');
    expect(screen.getAllByRole('slider')).toHaveLength(4);
  });

  it('changes one corner at a time', () => {
    mocks.dashboard = {
      widgets: [
        widget('standings', { corners: { tl: 6, tr: 6, br: 6, bl: 6 } }),
      ],
    };
    render(<WidgetCornerSettings widgetId="standings" />);
    const [topLeft] = screen.getAllByRole('slider');
    expect(topLeft).toHaveAttribute('max', '32');

    fireEvent.change(topLeft, { target: { value: '20' } });

    expect(savedWidget('standings')?.corners).toEqual({
      tl: 20,
      tr: 6,
      br: 6,
      bl: 6,
    });
    expect(screen.getByText('20px')).toBeInTheDocument();
  });

  it('turns off by removing the corners, so the general radius applies again', () => {
    mocks.dashboard = {
      widgets: [
        widget('standings', { corners: { tl: 9, tr: 9, br: 9, bl: 9 } }),
      ],
    };
    render(<WidgetCornerSettings widgetId="standings" />);
    fireEvent.click(
      screen.getByRole('switch', { name: 'Override Corner Radius' })
    );

    expect(savedWidget('standings')).not.toHaveProperty('corners');
    expect(screen.queryByRole('slider')).toBeNull();
  });

  it('draws a divider only when asked', () => {
    const { rerender } = render(
      <WidgetCornerSettings widgetId="standings" separated />
    );
    expect(screen.getByRole('group')).toHaveClass('border-b');
    rerender(<WidgetCornerSettings widgetId="standings" />);
    expect(screen.getByRole('group')).not.toHaveClass('border-b');
  });

  it('renders nothing for a widget that does not exist', () => {
    const { container } = render(<WidgetCornerSettings widgetId="nope" />);
    expect(container).toBeEmptyDOMElement();
  });
});
