import type { ReactNode } from 'react';
import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { GantryContent } from './GantryWindow';

const { sim, passThrough } = vi.hoisted(() => ({
  sim: { notInSession: false },
  passThrough: ({ children }: { children?: ReactNode }) => children,
}));

vi.mock('@irdashies/context', () => ({
  useRunningState: () => ({ running: true }),
  useResetOnDisconnect: vi.fn(),
  useTrackStateSelector: (
    select: (state: { notInSession: boolean }) => unknown
  ) => select(sim),
  useDashboard: () => ({
    currentDashboard: {
      widgets: [
        {
          id: 'gantry',
          enabled: true,
          layout: { x: 0, y: 0, width: 800, height: 600 },
          scale: 120,
          corners: { tl: 12, tr: 0, br: 12, bl: 0 },
        },
      ],
    },
  }),
}));
vi.mock('../components/Gantry/Gantry', () => ({
  Gantry: () => <div>Gantry body</div>,
}));
vi.mock('../components/GantryDock/GantryDockHost', () => ({
  GantryDockHost: () => null,
  useGantryDock: () => ({ panels: [] }),
}));
vi.mock('../components/GantryStandingsHost/GantryStandingsHost', () => ({
  GantryStandingsHost: () => null,
  useGantryStandings: () => ({ status: 'loading' }),
}));
vi.mock('../components/Gantry/hooks/useGantrySessionHold', () => ({
  GantrySessionHoldProvider: ({
    running,
    children,
  }: {
    running: boolean;
    children?: ReactNode;
  }) => <div data-testid="hold" data-running={running} children={children} />,
}));
vi.mock('../components/ThemeManager/ThemeManager', () => ({
  ThemeManager: passThrough,
}));
vi.mock('../widgetRuntime', () => ({ WidgetRuntimeProvider: passThrough }));

it("applies the Gantry's own corners in its standalone window", () => {
  render(<GantryContent />);
  const corners = screen
    .getByText('Gantry body')
    .closest('[data-widget-corners]') as HTMLElement;
  expect(corners).not.toBeNull();
  expect(corners.style.getPropertyValue('--corner-tl')).toBe('12px');
  expect(corners.style.getPropertyValue('--corner-tr')).toBe('0px');
  expect(
    screen.getByText('Gantry body').closest('[data-widget-scale]')
  ).toHaveAttribute('data-widget-scale', '120');
});

it('holds the last session once LMU has left it, though LMU is still open', () => {
  const { rerender } = render(<GantryContent />);
  expect(screen.getByTestId('hold').dataset.running).toBe('true');

  sim.notInSession = true;
  rerender(<GantryContent />);
  expect(screen.getByTestId('hold').dataset.running).toBe('false');
  sim.notInSession = false;
});
