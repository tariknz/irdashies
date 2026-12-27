import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  DashboardLayout,
  LapTraceBridge,
  LayoutNode,
} from '@irdashies/types';
import lapTraceManifest from '../../../../types/widgets/laptrace';
import { LapTraceSettings } from './LapTraceSettings';

const mocks = vi.hoisted(() => ({
  dashboard: undefined as DashboardLayout | undefined,
  onDashboardUpdated: undefined as
    | ((update: (dashboard: DashboardLayout) => DashboardLayout) => void)
    | undefined,
  simulator: null as 'iracing' | 'lmu' | null,
}));

vi.mock('@irdashies/context', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@irdashies/context')>();
  const { DEFAULT_SIM_WIDGET_SUPPORT } = await import('@irdashies/types');
  return {
    ...actual,
    useDashboard: () => ({
      currentDashboard: mocks.dashboard,
      onDashboardUpdated: (
        update: (dashboard: DashboardLayout) => DashboardLayout
      ) => mocks.onDashboardUpdated?.(update),
    }),
    useActiveSimulator: () => mocks.simulator,
    useSimWidgetSupport: () => DEFAULT_SIM_WIDGET_SUPPORT,
  };
});

const box = (widget: string): LayoutNode => ({
  id: `box-${widget}`,
  type: 'box',
  direction: 'col',
  widgets: [widget],
});

const withLayout = (
  layoutTree: LayoutNode,
  config: Record<string, unknown> = {}
) => {
  mocks.dashboard = {
    widgets: [
      {
        id: 'laptrace',
        enabled: true,
        layout: { x: 0, y: 0, width: 396, height: 120 },
        config: { ...lapTraceManifest.config, layoutTree, ...config },
      },
    ],
  } as unknown as DashboardLayout;
};

describe('LapTraceSettings', () => {
  async function startSessionBestReset() {
    const reset = screen.getByRole('button', { name: 'Reset session best' });
    await waitFor(() => expect(reset).toBeEnabled());
    fireEvent.click(reset);
  }

  beforeEach(() => {
    localStorage.setItem('lapTraceTab', 'corner');
  });

  afterEach(() => {
    localStorage.removeItem('lapTraceTab');
    mocks.dashboard = undefined;
    mocks.simulator = null;
    mocks.onDashboardUpdated = undefined;
  });

  const savedConfig = () => {
    let saved: Record<string, unknown> | undefined;
    mocks.onDashboardUpdated = (update) => {
      const next = update(mocks.dashboard as DashboardLayout);
      saved = next.widgets.find((widget) => widget.id === 'laptrace')
        ?.config as Record<string, unknown>;
    };
    return () => saved;
  };

  const cornersBesidePlot: LayoutNode = {
    id: 'root',
    type: 'split',
    direction: 'row',
    children: [box('plot'), box('corners')],
  };

  it('switches the corner time column on from the column list', () => {
    withLayout(cornersBesidePlot);
    const saved = savedConfig();
    render(<LapTraceSettings />);

    const toggle = screen.getByRole('switch', { name: 'Corner Time' });
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(toggle);

    expect(saved()?.showLastCornerTotalTime).toBe(true);
  });

  it('switches on the flash for corners faster than the reference', () => {
    withLayout(cornersBesidePlot);
    const saved = savedConfig();
    render(<LapTraceSettings />);

    fireEvent.click(
      screen.getByRole('switch', { name: 'Flash Faster Corners' })
    );

    expect(saved()?.lastCornerFlashFaster).toBe(true);
  });

  it('offers the corner speed settings only while they are in the layout', () => {
    const name = 'Color by Previous Lap';
    withLayout(cornersBesidePlot);
    const { unmount } = render(<LapTraceSettings />);
    expect(screen.queryByRole('switch', { name })).toBeNull();
    unmount();

    withLayout({
      id: 'root',
      type: 'split',
      direction: 'row',
      children: [box('plot'), box('cornerSpeeds')],
    });
    const saved = savedConfig();
    render(<LapTraceSettings />);
    expect(screen.getByText('Min Speed Unit')).toBeTruthy();
    fireEvent.click(screen.getByRole('switch', { name }));
    expect(saved()?.cornerSpeedsColorComparison).toBe(true);
  });

  it('adds the corner time at the end of a column order saved before it existed', () => {
    withLayout(cornersBesidePlot, {
      lastCornerDisplayOrder: [
        'corner',
        'cornerTimeDelta',
        'brakePointDelta',
        'apexSpeedDelta',
      ],
    });
    render(<LapTraceSettings />);

    const switches = screen
      .getAllByRole('switch')
      .map((toggle) => toggle.getAttribute('aria-label'));
    expect(switches.slice(0, 4)).toEqual([
      'Corner Time Delta',
      'Brake Point Delta',
      'Min Speed Delta',
      'Corner Time',
    ]);
  });

  it('lists the corner time first for a new widget', () => {
    withLayout(cornersBesidePlot);
    render(<LapTraceSettings />);

    expect(screen.getAllByRole('switch')[0]).toHaveAccessibleName(
      'Corner Time'
    );
  });

  it('offers how many corners to show whether the panel is beside, above or below the trace', () => {
    // Above or below the trace a tall enough widget shows every requested
    // row, so the count matters in every placement.
    for (const layoutTree of [
      {
        id: 'root',
        type: 'split',
        direction: 'row',
        children: [box('plot'), box('corners')],
      },
      {
        id: 'root',
        type: 'split',
        direction: 'col',
        children: [box('plot'), box('corners')],
      },
      {
        id: 'root',
        type: 'split',
        direction: 'col',
        children: [box('corners'), box('plot')],
      },
    ] as LayoutNode[]) {
      withLayout(layoutTree);
      const { unmount } = render(<LapTraceSettings />);
      expect(screen.getByText('Corners Shown')).toBeInTheDocument();
      unmount();
    }
  });

  it('lets the groups of the layout be resized, as in the Input widget', () => {
    localStorage.setItem('lapTraceTab', 'layout');
    withLayout(lapTraceManifest.config.layoutTree as LayoutNode);
    render(<LapTraceSettings />);
    expect(screen.getAllByRole('separator').length).toBeGreaterThan(0);
    expect(
      screen.getByText(/Drag the lines between groups to resize them/)
    ).toBeInTheDocument();
  });

  it('offers the session best under LMU only, showing the personal best under iRacing', () => {
    localStorage.setItem('lapTraceTab', 'reference');
    const sessionOption = () =>
      screen.queryByRole('option', { name: 'Session best, same car (LMU)' });

    mocks.simulator = 'lmu';
    withLayout(lapTraceManifest.config.layoutTree as LayoutNode, {
      referenceSource: 'session',
    });
    const { unmount } = render(<LapTraceSettings />);
    expect(sessionOption()).toBeInTheDocument();
    expect(screen.getByText(/Drivers Observed/)).toBeInTheDocument();
    unmount();

    mocks.simulator = 'iracing';
    render(<LapTraceSettings />);
    expect(sessionOption()).toBeNull();
    expect(
      screen.getByDisplayValue('My best lap', { exact: true })
    ).toBeInTheDocument();
    expect(screen.queryByText(/Drivers Observed/)).toBeNull();
    expect(screen.queryByText('Reset session best')).toBeNull();
  });

  it('chooses the reference lap on its own tab, and the window on the Trace tab', () => {
    withLayout(lapTraceManifest.config.layoutTree as LayoutNode);
    localStorage.setItem('lapTraceTab', 'reference');
    const { unmount } = render(<LapTraceSettings />);
    expect(screen.getByText('Reference Lap')).toBeInTheDocument();
    expect(screen.getByText('Import Garage 61 Lap')).toBeInTheDocument();
    expect(screen.queryByText('Distance Behind')).not.toBeInTheDocument();
    unmount();

    localStorage.setItem('lapTraceTab', 'trace');
    render(<LapTraceSettings />);
    expect(screen.getByText('Distance')).toBeInTheDocument();
    expect(screen.getByText('Distance Behind')).toBeInTheDocument();
    expect(screen.queryByText('Reference Lap')).not.toBeInTheDocument();
    expect(screen.queryByText('Import Garage 61 Lap')).not.toBeInTheDocument();
  });

  it('offers a forced line for the countdown, and the final bar only for bars', () => {
    localStorage.setItem('lapTraceTab', 'braking');
    const alone: LayoutNode = {
      id: 'root',
      type: 'split',
      direction: 'col',
      children: [box('brakeCue')],
    };

    withLayout(alone);
    const { unmount } = render(<LapTraceSettings />);
    expect(screen.getByText('Force Horizontal Line')).toBeInTheDocument();
    expect(screen.getByText('Final Bar')).toBeInTheDocument();
    unmount();

    withLayout(alone, { brakeCueForceLine: true });
    const { unmount: unmountForced } = render(<LapTraceSettings />);
    expect(screen.getByText('Force Horizontal Line')).toBeInTheDocument();
    expect(screen.queryByText('Final Bar')).not.toBeInTheDocument();
    unmountForced();

    withLayout({ ...alone, children: [box('plot')] });
    render(<LapTraceSettings />);
    expect(screen.queryByText('Force Horizontal Line')).not.toBeInTheDocument();
  });

  it('indents the settings of each countdown sound under its heading', () => {
    localStorage.setItem('lapTraceTab', 'braking');
    withLayout(lapTraceManifest.config.layoutTree as LayoutNode, {
      brakeCueAudio: true,
    });
    render(<LapTraceSettings />);
    for (const label of [
      'Sound at 3 seconds',
      'Sound at 2 seconds',
      'Sound at 1 second',
      'Sound at brake point',
    ]) {
      const legend = screen.getByText(label);
      const content = legend.nextElementSibling;
      expect(content?.className).toContain('pl-4');
      expect(content).toHaveTextContent('Frequency');
    }
  });

  it('says so when the optimal lap could not be deleted, and keeps Reset', async () => {
    localStorage.setItem('lapTraceTab', 'reference');
    const requestClearOptimalLap = vi.fn().mockResolvedValue(false);
    window.lapTraceBridge = {
      getCurrentBestLapInfo: vi.fn().mockResolvedValue({
        trackId: 12,
        carPath: 'ferrari296gt3',
        trackName: 'Imola',
        carName: 'Ferrari 296',
        hasBest: true,
        hasSessionBest: false,
        sessionBestKey: null,
        hasOptimal: true,
      }),
      getGarage61SearchInfo: vi.fn().mockResolvedValue(null),
      getLapTrace: vi.fn().mockResolvedValue(null),
      requestClearOptimalLap,
    } as unknown as LapTraceBridge;
    withLayout(lapTraceManifest.config.layoutTree as LayoutNode, {
      referenceSource: 'optimal',
    });

    render(<LapTraceSettings />);
    fireEvent.click(await screen.findByText('Reset my optimal lap'));
    fireEvent.click(screen.getByText('Delete'));

    expect(
      await screen.findByText(
        'Could not delete your optimal lap for Imola — Ferrari 296. Try again.'
      )
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Reset my optimal lap' })
    ).toBeEnabled();
  });

  it('asks about an optimal lap reset in a dialog that Escape dismisses', async () => {
    localStorage.setItem('lapTraceTab', 'reference');
    const requestClearOptimalLap = vi.fn().mockResolvedValue(true);
    window.lapTraceBridge = {
      getCurrentBestLapInfo: vi.fn().mockResolvedValue({
        trackId: 12,
        carPath: 'ferrari296gt3',
        trackName: 'Imola',
        carName: 'Ferrari 296',
        hasBest: true,
        hasSessionBest: false,
        sessionBestKey: null,
        hasOptimal: true,
      }),
      getGarage61SearchInfo: vi.fn().mockResolvedValue(null),
      getLapTrace: vi.fn().mockResolvedValue(null),
      requestClearOptimalLap,
    } as unknown as LapTraceBridge;
    withLayout(lapTraceManifest.config.layoutTree as LayoutNode, {
      referenceSource: 'optimal',
    });

    render(<LapTraceSettings />);
    fireEvent.click(await screen.findByText('Reset my optimal lap'));

    const dialog = screen.getByRole('dialog', { name: 'Delete optimal lap' });
    expect(dialog).toHaveAccessibleDescription(
      'Delete your optimal lap for Imola — Ferrari 296? This cannot be undone.'
    );
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(requestClearOptimalLap).not.toHaveBeenCalled();
  });

  it('deletes the optimal lap it asked about, even if the car changes meanwhile', async () => {
    localStorage.setItem('lapTraceTab', 'reference');
    const requestClearOptimalLap = vi.fn().mockResolvedValue(true);
    const info = (trackId: number, carPath: string, carName: string) => ({
      trackId,
      carPath,
      trackName: 'Imola',
      carName,
      hasBest: true,
      hasSessionBest: false,
      sessionBestKey: null,
      hasOptimal: true,
    });
    window.lapTraceBridge = {
      getCurrentBestLapInfo: vi
        .fn()
        .mockResolvedValueOnce(info(12, 'ferrari296gt3', 'Ferrari 296'))
        .mockResolvedValue(info(12, 'porsche992gt3r', 'Porsche 911')),
      getGarage61SearchInfo: vi.fn().mockResolvedValue(null),
      getLapTrace: vi.fn().mockResolvedValue(null),
      requestClearOptimalLap,
    } as unknown as LapTraceBridge;
    withLayout(lapTraceManifest.config.layoutTree as LayoutNode, {
      referenceSource: 'optimal',
    });

    render(<LapTraceSettings />);
    fireEvent.click(await screen.findByText('Reset my optimal lap'));
    await new Promise((resolve) => setTimeout(resolve, 2200));

    expect(
      screen.getByText(
        'Delete your optimal lap for Imola — Ferrari 296? This cannot be undone.'
      )
    ).toBeInTheDocument();
    fireEvent.click(screen.getByText('Delete'));
    expect(requestClearOptimalLap).toHaveBeenCalledWith({
      trackId: 12,
      carPath: 'ferrari296gt3',
    });
  });

  it('offers the optimal lap and resets it for the current track and car after confirming', async () => {
    localStorage.setItem('lapTraceTab', 'reference');
    const requestClearOptimalLap = vi.fn().mockResolvedValue(true);
    window.lapTraceBridge = {
      getCurrentBestLapInfo: vi.fn().mockResolvedValue({
        trackId: 12,
        carPath: 'ferrari296gt3',
        trackName: 'Imola',
        carName: 'Ferrari 296',
        hasBest: true,
        hasSessionBest: false,
        sessionBestKey: null,
        hasOptimal: true,
      }),
      getGarage61SearchInfo: vi.fn().mockResolvedValue(null),
      getLapTrace: vi.fn().mockResolvedValue(null),
      requestClearOptimalLap,
    } as unknown as LapTraceBridge;
    withLayout(lapTraceManifest.config.layoutTree as LayoutNode, {
      referenceSource: 'optimal',
    });

    render(<LapTraceSettings />);
    expect(
      screen.getByRole('option', { name: 'My optimal lap (corner by corner)' })
    ).toBeInTheDocument();
    expect(
      screen.getByText(/My best lap is shown instead/)
    ).toBeInTheDocument();

    fireEvent.click(await screen.findByText('Reset my optimal lap'));
    expect(
      screen.getByText(
        'Delete your optimal lap for Imola — Ferrari 296? This cannot be undone.'
      )
    ).toBeInTheDocument();
    fireEvent.click(screen.getByText('Delete'));

    expect(requestClearOptimalLap).toHaveBeenCalledOnce();
    expect(requestClearOptimalLap).toHaveBeenCalledWith({
      trackId: 12,
      carPath: 'ferrari296gt3',
    });
    expect(
      await screen.findByText(
        'No optimal lap built yet for Imola — Ferrari 296.'
      )
    ).toBeInTheDocument();
    delete window.lapTraceBridge;
  });

  it('shows the optimal lap controls only while it is the source', () => {
    localStorage.setItem('lapTraceTab', 'reference');
    withLayout(lapTraceManifest.config.layoutTree as LayoutNode, {
      referenceSource: 'best',
    });
    render(<LapTraceSettings />);
    expect(screen.queryByText('Reset my optimal lap')).toBeNull();
  });

  it('resets the session best for the current track and car after confirming', async () => {
    localStorage.setItem('lapTraceTab', 'reference');
    const clearSessionBest = vi.fn().mockResolvedValue(true);
    window.lapTraceBridge = {
      getCurrentBestLapInfo: vi.fn().mockResolvedValue({
        trackName: 'Imola',
        carName: 'Ferrari 296',
        hasBest: false,
        hasSessionBest: true,
        sessionBestKey: '7:model:Ferrari 296@',
      }),
      getGarage61SearchInfo: vi.fn().mockResolvedValue(null),
      getLapTrace: vi.fn().mockResolvedValue(null),
      clearSessionBest,
    } as unknown as LapTraceBridge;
    withLayout(lapTraceManifest.config.layoutTree as LayoutNode, {
      referenceSource: 'session',
    });

    render(<LapTraceSettings />);
    await startSessionBestReset();
    expect(
      screen.getByText(
        'Delete the session best for Imola — Ferrari 296? This cannot be undone.'
      )
    ).toBeInTheDocument();
    fireEvent.click(screen.getByText('Delete'));

    expect(
      await screen.findByText('No session best stored for Imola — Ferrari 296.')
    ).toBeInTheDocument();
    expect(clearSessionBest).toHaveBeenCalledWith('7:model:Ferrari 296@');
    delete window.lapTraceBridge;
  });

  it.each([
    [
      'the live key changed',
      vi.fn().mockResolvedValue(false),
      'Nothing was deleted. Check the track and car above and try again.',
    ],
    [
      'the request fails',
      vi.fn().mockRejectedValue(new Error('ipc')),
      'Could not delete the session best.',
    ],
  ])(
    'keeps the session best status and shows an error when %s',
    async (_case, clearSessionBest, message) => {
      localStorage.setItem('lapTraceTab', 'reference');
      window.lapTraceBridge = {
        getCurrentBestLapInfo: vi.fn().mockResolvedValue({
          trackName: 'Imola',
          carName: 'Ferrari 296',
          hasBest: false,
          hasSessionBest: true,
          sessionBestKey: '7:model:Ferrari 296@',
        }),
        getGarage61SearchInfo: vi.fn().mockResolvedValue(null),
        getLapTrace: vi.fn().mockResolvedValue(null),
        clearSessionBest,
      } as unknown as LapTraceBridge;
      withLayout(lapTraceManifest.config.layoutTree as LayoutNode, {
        referenceSource: 'session',
      });

      render(<LapTraceSettings />);
      await startSessionBestReset();
      fireEvent.click(screen.getByText('Delete'));

      expect(await screen.findByRole('alert')).toHaveTextContent(message);
      expect(
        screen.queryByText('No session best stored for Imola — Ferrari 296.')
      ).not.toBeInTheDocument();
      expect(screen.getByText('Reset session best')).toBeInTheDocument();
      delete window.lapTraceBridge;
    }
  );

  it('shows the session best as gone, without an error, when another window already deleted it', async () => {
    localStorage.setItem('lapTraceTab', 'reference');
    const stored = {
      trackName: 'Imola',
      carName: 'Ferrari 296',
      hasBest: false,
      hasSessionBest: true,
      sessionBestKey: '7:model:Ferrari 296@',
    };
    const getCurrentBestLapInfo = vi.fn().mockResolvedValue(stored);
    window.lapTraceBridge = {
      getCurrentBestLapInfo,
      getGarage61SearchInfo: vi.fn().mockResolvedValue(null),
      getLapTrace: vi.fn().mockResolvedValue(null),
      clearSessionBest: vi.fn().mockResolvedValue(false),
    } as unknown as LapTraceBridge;
    withLayout(lapTraceManifest.config.layoutTree as LayoutNode, {
      referenceSource: 'session',
    });

    render(<LapTraceSettings />);
    await startSessionBestReset();
    getCurrentBestLapInfo.mockResolvedValue({
      ...stored,
      hasSessionBest: false,
    });
    fireEvent.click(screen.getByText('Delete'));

    expect(
      await screen.findByText('No session best stored for Imola — Ferrari 296.')
    ).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    delete window.lapTraceBridge;
  });
});
