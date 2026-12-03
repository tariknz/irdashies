import { fireEvent, render, screen } from '@testing-library/react';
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
}));

vi.mock('@irdashies/context', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@irdashies/context')>();
  const { DEFAULT_SIM_WIDGET_SUPPORT } = await import('@irdashies/types');
  return {
    ...actual,
    useDashboard: () => ({
      currentDashboard: mocks.dashboard,
      onDashboardUpdated: vi.fn(),
    }),
    useActiveSimulator: () => null,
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
  beforeEach(() => {
    localStorage.setItem('lapTraceTab', 'corner');
  });

  afterEach(() => {
    localStorage.removeItem('lapTraceTab');
    mocks.dashboard = undefined;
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

  it('resets the session best for the current track and car after confirming', async () => {
    localStorage.setItem('lapTraceTab', 'trace');
    const clearSessionBest = vi.fn().mockResolvedValue(true);
    window.lapTraceBridge = {
      getCurrentBestLapInfo: vi.fn().mockResolvedValue({
        trackName: 'Imola',
        carName: 'Ferrari 296',
        hasBest: false,
        hasSessionBest: true,
      }),
      getGarage61SearchInfo: vi.fn().mockResolvedValue(null),
      getLapTrace: vi.fn().mockResolvedValue(null),
      clearSessionBest,
    } as unknown as LapTraceBridge;
    withLayout(lapTraceManifest.config.layoutTree as LayoutNode, {
      referenceSource: 'session',
    });

    render(<LapTraceSettings />);
    fireEvent.click(await screen.findByText('Reset session best'));
    expect(
      screen.getByText(
        'Delete the session best for Imola — Ferrari 296? This cannot be undone.'
      )
    ).toBeInTheDocument();
    fireEvent.click(screen.getByText('Delete'));

    expect(clearSessionBest).toHaveBeenCalledTimes(1);
    expect(
      screen.getByText('No session best stored for Imola — Ferrari 296.')
    ).toBeInTheDocument();
    delete window.lapTraceBridge;
  });
});
