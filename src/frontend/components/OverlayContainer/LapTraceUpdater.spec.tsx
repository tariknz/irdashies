import { render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const profile = vi.hoisted(() => ({ widgets: [] as unknown[] }));

vi.mock('@irdashies/context', () => ({
  useDashboard: () => ({ currentDashboard: { widgets: profile.widgets } }),
  useLapTraceRecorder: vi.fn(),
  useWidgetsForThisDisplay: vi.fn(() => []),
}));

import {
  useLapTraceRecorder,
  useWidgetsForThisDisplay,
} from '@irdashies/context';
import { LapTraceUpdater } from './LapTraceUpdater';

const layout = { x: 0, y: 0, width: 100, height: 100 };

const mockWidgets = (widgets: unknown[], everywhere = widgets) => {
  profile.widgets = everywhere;
  vi.mocked(useWidgetsForThisDisplay).mockReturnValue(
    widgets as ReturnType<typeof useWidgetsForThisDisplay>
  );
};

/**
 * The recorder is the single entry point for the lap trace feature's telemetry
 * subscription, its read on initialize, and its write when a lap is promoted.
 * If it does not run, the widget costs nothing at all.
 */
describe('LapTraceUpdater', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockWidgets([]);
  });

  it('does not run the recorder when the widget is absent', () => {
    render(<LapTraceUpdater />);

    expect(useLapTraceRecorder).not.toHaveBeenCalled();
  });

  it('does not run the recorder when the widget is on another display', () => {
    // The hook already filters by display; a recorder per window would have
    // every window writing the same lap to disk.
    mockWidgets([]);

    render(<LapTraceUpdater />);

    expect(useLapTraceRecorder).not.toHaveBeenCalled();
  });

  it('runs the recorder in the browser view, unscoped by display', () => {
    // The OBS/browser source has no display bounds of its own, and nothing
    // else there mounts the recorder — without it the widget draws no trace
    // however many laps are driven.
    mockWidgets([{ id: 'laptrace', enabled: true, layout, config: {} }]);

    render(<LapTraceUpdater browser />);

    expect(useWidgetsForThisDisplay).toHaveBeenCalledWith(true);
    expect(useLapTraceRecorder).toHaveBeenCalledWith('best', true);
  });

  it('runs the recorder for the configured reference source', () => {
    mockWidgets([
      {
        id: 'laptrace',
        enabled: true,
        layout,
        config: { referenceSource: 'garage61' },
      },
    ]);

    render(<LapTraceUpdater />);

    expect(useLapTraceRecorder).toHaveBeenCalledTimes(1);
    expect(useLapTraceRecorder).toHaveBeenCalledWith('garage61', true);
  });

  it('falls back to the best lap when no reference source is configured', () => {
    mockWidgets([{ id: 'laptrace', enabled: true, layout, config: {} }]);

    render(<LapTraceUpdater />);

    expect(useLapTraceRecorder).toHaveBeenCalledWith('best', true);
  });

  it('records without saving where only another instance is shown', () => {
    // Another window shows the default Lap Trace and saves the laps; this one
    // needs the recorder to draw its instance but must not save them again.
    const primary = { id: 'laptrace', enabled: true, layout, config: {} };
    const instance = {
      id: 'laptrace-b',
      type: 'laptrace',
      enabled: true,
      layout,
      config: { referenceSource: 'session' },
    };
    mockWidgets([instance], [primary, instance]);

    render(<LapTraceUpdater />);

    expect(useLapTraceRecorder).toHaveBeenCalledWith('session', false);
  });

  it('saves from an instance while the default Lap Trace is off', () => {
    const primary = { id: 'laptrace', enabled: false, layout, config: {} };
    const instance = {
      id: 'laptrace-b',
      type: 'laptrace',
      enabled: true,
      layout,
      config: {},
    };
    mockWidgets([instance], [primary, instance]);

    render(<LapTraceUpdater />);

    expect(useLapTraceRecorder).toHaveBeenCalledWith('best', true);
  });

  it('renders nothing at all', () => {
    mockWidgets([{ id: 'laptrace', enabled: true, layout, config: {} }]);

    // It is mounted outside the hide wrapper, so anything it drew would stay
    // on screen through Alt+H.
    const { container } = render(<LapTraceUpdater />);

    expect(container).toBeEmptyDOMElement();
  });
});
