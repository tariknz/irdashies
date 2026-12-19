import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DashboardLayout } from '@irdashies/types';
import { DashboardView } from './DashboardView';

const dashboard = {
  widgets: [
    { id: 'carsystems', enabled: true, config: { fontSize: 14 } },
    { id: 'standings', enabled: true, scale: 125, config: {} },
    // Disabled for the desktop overlays, but still addressable by URL.
    { id: 'weather', enabled: false, config: {} },
    // A second instance: its own id, with the component named by `type`.
    {
      id: 'standings-2',
      type: 'standings',
      enabled: false,
      scale: 75,
      config: {},
    },
  ],
} as unknown as DashboardLayout;

let loadedDashboard = dashboard;
let profileId = 'default';
const updateDashboard =
  vi.fn<
    (
      update: (latest: DashboardLayout) => DashboardLayout,
      options: { profileId: string }
    ) => void
  >();

afterEach(() => {
  loadedDashboard = dashboard;
  profileId = 'default';
  updateDashboard.mockReset();
  hidden.ids = new Set();
  vi.useRealTimers();
});

const hidden = vi.hoisted(() => ({ ids: new Set<string>() }));

vi.mock('../../context/DashboardContext/DashboardContext', () => ({
  useDashboard: () => ({
    currentDashboard: loadedDashboard,
    currentProfile: { id: profileId },
    dashboardProfileId: profileId,
    onDashboardUpdated: updateDashboard,
  }),
  useDashboardBridge: () => undefined,
}));

vi.mock('../../context/shared/useHiddenWidgetIds', () => ({
  useHiddenWidgetIds: () => hidden.ids,
}));

vi.mock('../../WidgetIndex', () => ({
  getWidget: (id: string) =>
    ({
      carsystems: () => <div>car systems widget</div>,
      standings: () => <div>standings widget</div>,
      weather: () => <div>weather widget</div>,
      gantry: () => <div>gantry window</div>,
    })[id],
}));

vi.mock('../../widgetRuntime', () => ({
  WidgetRuntimeProvider: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
}));

describe('DashboardView solo widget mode', () => {
  it('draws every enabled widget when no widget is named', () => {
    render(<DashboardView />);

    expect(screen.getByText('car systems widget')).toBeInTheDocument();
    expect(screen.getByText('standings widget')).toBeInTheDocument();
  });

  it('keeps the Gantry out of the layout without shifting other overlays', () => {
    loadedDashboard = {
      widgets: [
        { ...dashboard.widgets[0], id: 'gantry' },
        ...dashboard.widgets,
      ],
    };
    const { rerender } = render(<DashboardView />);

    expect(screen.queryByText('gantry window')).not.toBeInTheDocument();
    expect(
      screen.getByText('car systems widget').closest('[data-widget-id]')
    ).toHaveStyle({ left: '20px', top: '20px' });

    rerender(<DashboardView soloWidgetId="gantry" />);
    expect(screen.getByText('gantry window')).toBeInTheDocument();
  });

  it('draws only the named widget', () => {
    render(<DashboardView soloWidgetId="carsystems" />);

    expect(screen.getByText('car systems widget')).toBeInTheDocument();
    expect(screen.queryByText('standings widget')).not.toBeInTheDocument();
  });

  it('draws a widget that is disabled for the desktop overlays', () => {
    render(<DashboardView soloWidgetId="weather" />);

    expect(screen.getByText('weather widget')).toBeInTheDocument();
  });

  it('drops the drag and resize chrome so the host window is the frame', () => {
    const { container } = render(<DashboardView soloWidgetId="carsystems" />);

    expect(container.querySelector('[data-resize-handle]')).toBeNull();
    expect(container.querySelector('.absolute')).toBeNull();
  });

  it('draws a second instance of a widget by its type', () => {
    render(<DashboardView soloWidgetId="standings-2" />);

    expect(screen.getByText('standings widget')).toBeInTheDocument();
    expect(
      screen.getByText('standings widget').closest('[data-widget-scale]')
    ).toHaveAttribute('data-widget-scale', '75');
  });

  it('uses the same saved scale in the full browser dashboard', () => {
    render(<DashboardView />);
    expect(
      screen.getByText('standings widget').closest('[data-widget-scale]')
    ).toHaveAttribute('data-widget-scale', '125');
  });

  it('says so when the profile has no such widget', () => {
    render(<DashboardView soloWidgetId="nosuchwidget" />);

    expect(screen.getByText('Unknown widget')).toBeInTheDocument();
  });

  it('hides the named widget while its hotkey has it hidden', () => {
    hidden.ids = new Set(['carsystems']);
    try {
      const { container } = render(<DashboardView soloWidgetId="carsystems" />);

      expect(screen.queryByText('car systems widget')).not.toBeInTheDocument();
      expect(
        container.querySelector('[data-widget-id="carsystems"]')
      ).not.toBeNull();
    } finally {
      hidden.ids = new Set();
    }
  });
});

describe('DashboardView layout editing', () => {
  const start = (name: string) =>
    fireEvent.pointerDown(screen.getByText(name), { clientX: 0, clientY: 0 });
  const move = (clientX: number) =>
    fireEvent.pointerMove(window, { clientX, clientY: 0 });
  const release = () => fireEvent.pointerUp(window);
  const positionOf = (name: string) =>
    screen.getByText(name).closest('[data-widget-id]');

  it('applies two released edits to the latest dashboard, preserving intervening settings and unedited widgets', () => {
    const view = render(<DashboardView />);
    start('car systems widget');
    move(80);
    release();
    start('standings widget');
    move(20);
    release();
    view.unmount();

    expect(updateDashboard).toHaveBeenCalledTimes(2);
    const latest = {
      ...dashboard,
      widgets: dashboard.widgets.map((widget) =>
        widget.id === 'carsystems'
          ? { ...widget, config: { fontSize: 22 } }
          : widget
      ),
    };
    const [first, second] = updateDashboard.mock.calls;
    const saved = second[0](first[0](latest));
    expect(saved.widgets[0].config).toMatchObject({
      fontSize: 22,
      browserPosition: { x: 100 },
    });
    expect(saved.widgets[1].config).toMatchObject({
      browserPosition: { x: 70 },
    });
    expect(saved.widgets.slice(2)).toEqual(dashboard.widgets.slice(2));
    expect(first[1].profileId).toBe('default');
    expect(second[1].profileId).toBe('default');
  });

  it('preserves the cascade for unsaved siblings and shows external updates before an edit is acknowledged', () => {
    const view = render(<DashboardView />);
    start('car systems widget');
    move(80);
    release();

    loadedDashboard = {
      ...dashboard,
      widgets: dashboard.widgets.map((widget) =>
        widget.id === 'carsystems'
          ? {
              ...widget,
              config: {
                browserPosition: { x: 250, y: 0, width: 400, height: 300 },
              },
            }
          : widget
      ),
    };
    view.rerender(<DashboardView />);
    expect(positionOf('car systems widget')).toHaveStyle({ left: '250px' });
    expect(positionOf('standings widget')).toHaveStyle({ left: '50px' });
  });

  it('moves the selected widget by 1px with the arrow keys and 10px with Shift, saving once the keys are released', () => {
    vi.useFakeTimers();
    render(<DashboardView />);
    fireEvent.click(screen.getByText('car systems widget'));

    fireEvent.keyDown(window, { key: 'ArrowRight' });
    act(() => vi.advanceTimersByTime(500));
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    expect(positionOf('car systems widget')).toHaveStyle({
      left: '21px',
      top: '21px',
    });

    fireEvent.keyDown(window, { key: 'ArrowLeft', shiftKey: true });
    fireEvent.keyDown(window, { key: 'ArrowUp', shiftKey: true });
    act(() => vi.advanceTimersByTime(500));
    expect(positionOf('car systems widget')).toHaveStyle({
      left: '11px',
      top: '11px',
    });
    expect(updateDashboard).not.toHaveBeenCalled();

    fireEvent.keyUp(window, { key: 'ArrowUp' });
    expect(updateDashboard).toHaveBeenCalledTimes(1);
    const saved = updateDashboard.mock.calls[0][0](dashboard);
    expect(saved.widgets[0].config).toMatchObject({
      browserPosition: { x: 11, y: 11 },
    });
    expect(positionOf('standings widget')).toHaveStyle({
      left: '50px',
      top: '50px',
    });
  });

  it('saves a held arrow move when another widget is selected, and still saves the next drag on reselection', () => {
    render(<DashboardView />);
    fireEvent.click(screen.getByText('car systems widget'));
    fireEvent.keyDown(window, { key: 'ArrowRight' });

    fireEvent.click(screen.getByText('standings widget'));
    expect(updateDashboard).toHaveBeenCalledTimes(1);
    fireEvent.keyUp(window, { key: 'ArrowRight' });

    fireEvent.click(screen.getByText('car systems widget'));
    start('car systems widget');
    move(80);
    release();

    expect(updateDashboard).toHaveBeenCalledTimes(2);
    const [first, second] = updateDashboard.mock.calls;
    expect(first[0](dashboard).widgets[0].config).toMatchObject({
      browserPosition: { x: 21 },
    });
    expect(second[0](dashboard).widgets[0].config).toMatchObject({
      browserPosition: { x: 101 },
    });
  });

  it('ends a drag when its widget is hidden, saving the position reached and ignoring later moves', () => {
    vi.useFakeTimers();
    const view = render(<DashboardView />);
    start('car systems widget');
    move(80);

    hidden.ids = new Set(['carsystems']);
    view.rerender(<DashboardView />);
    expect(updateDashboard).toHaveBeenCalledTimes(1);
    expect(
      updateDashboard.mock.calls[0][0](dashboard).widgets[0].config
    ).toMatchObject({ browserPosition: { x: 100 } });

    move(300);
    release();
    act(() => vi.advanceTimersByTime(500));
    expect(updateDashboard).toHaveBeenCalledTimes(1);

    hidden.ids = new Set();
    view.rerender(<DashboardView />);
    expect(positionOf('car systems widget')).toHaveStyle({ left: '100px' });
  });

  it('ends a resize when its widget is hidden', () => {
    vi.useFakeTimers();
    const view = render(<DashboardView />);
    const handle = positionOf('car systems widget')?.querySelector(
      '[style*="cursor"]:not(:first-child)'
    );
    if (!handle) throw new Error('resize handle not found');
    fireEvent.pointerDown(handle, { clientX: 0, clientY: 0 });
    move(40);
    hidden.ids = new Set(['carsystems']);
    view.rerender(<DashboardView />);
    expect(updateDashboard).toHaveBeenCalledTimes(1);
    move(200);
    act(() => vi.advanceTimersByTime(500));
    expect(updateDashboard).toHaveBeenCalledTimes(1);
  });

  it('leaves widgets in place on arrow keys until one is selected', () => {
    render(<DashboardView />);

    fireEvent.keyDown(window, { key: 'ArrowRight' });
    fireEvent.keyUp(window, { key: 'ArrowRight' });

    expect(positionOf('car systems widget')).toHaveStyle({ left: '20px' });
    expect(positionOf('standings widget')).toHaveStyle({ left: '50px' });
    expect(updateDashboard).not.toHaveBeenCalled();
  });

  it('drops an unfinished gesture and a released draft when another profile loads before acknowledgement', () => {
    vi.useFakeTimers();
    const view = render(<DashboardView />);
    start('car systems widget');
    move(80);
    release();
    start('standings widget');
    move(20);
    expect(updateDashboard).toHaveBeenCalledTimes(1);

    profileId = 'other';
    view.rerender(<DashboardView />);
    move(100);
    release();
    vi.runAllTimers();
    expect(updateDashboard).toHaveBeenCalledTimes(1);
    expect(positionOf('car systems widget')).toHaveStyle({ left: '20px' });
    expect(positionOf('standings widget')).toHaveStyle({ left: '50px' });
  });
});
