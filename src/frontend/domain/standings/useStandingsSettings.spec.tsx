import { renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { DashboardWidget } from '@irdashies/types';
import { WidgetInstanceProvider } from '../widgetInstance';
import { useStandingsSettings } from './useStandingsSettings';

const overlayConfig = { background: { opacity: 10 } };

vi.mock('@irdashies/context', () => ({
  useDashboard: () => ({
    currentDashboard: {
      widgets: [
        { id: 'standings-g1', config: { background: { opacity: 99 } } },
        { id: 'standings', config: overlayConfig },
      ],
    },
  }),
}));

const layout = { x: 0, y: 0, width: 1, height: 1 };

const inside = (widget: DashboardWidget) =>
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <WidgetInstanceProvider widget={widget}>
        {children}
      </WidgetInstanceProvider>
    );
  };

describe('useStandingsSettings', () => {
  it('reads the overlay Standings widget outside a widget', () => {
    const { result } = renderHook(() => useStandingsSettings());
    expect(result.current).toBe(overlayConfig);
  });

  it('reads the config of the Standings copy being drawn', () => {
    const config = { background: { opacity: 55 } };
    const { result } = renderHook(() => useStandingsSettings(), {
      wrapper: inside({
        id: 'standings-x',
        type: 'standings',
        enabled: true,
        layout,
        config,
      }),
    });
    expect(result.current).toBe(config);
  });

  it('reads the overlay Standings widget inside another widget type', () => {
    const { result } = renderHook(() => useStandingsSettings(), {
      wrapper: inside({
        id: 'relative',
        enabled: true,
        layout,
        config: { background: { opacity: 1 } },
      }),
    });
    expect(result.current).toBe(overlayConfig);
  });
});
