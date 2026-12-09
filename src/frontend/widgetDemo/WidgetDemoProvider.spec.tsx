import { render, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { DemoModeContext } from './demoable';
import { loadDemoRegistry, WidgetDemoProvider } from './WidgetDemoProvider';
import { useGarageState } from '../components/GarageCover/hooks/useGarageState';

const host =
  (widgetType: string, isDemoMode: boolean) =>
  ({ children }: { children: ReactNode }) => (
    <DemoModeContext.Provider value={isDemoMode}>
      <WidgetDemoProvider widgetType={widgetType}>
        {children}
      </WidgetDemoProvider>
    </DemoModeContext.Provider>
  );

const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

describe('WidgetDemoProvider', () => {
  beforeAll(async () => {
    await loadDemoRegistry();
  }, 30_000);

  it('feeds a widget its own demo data in demo mode', async () => {
    const { result } = renderHook(() => useGarageState(), {
      wrapper: host('garagecover', true),
    });
    await waitFor(() => expect(result.current).toEqual([true, true, false]));
  });

  it('keeps live data outside demo mode', async () => {
    const { result } = renderHook(() => useGarageState(), {
      wrapper: host('garagecover', false),
    });
    await settle();
    expect(result.current).toEqual([false, false, false]);
  });

  it('keeps live data for a widget without that demo value', async () => {
    const { result } = renderHook(() => useGarageState(), {
      wrapper: host('damage', true),
    });
    await settle();
    expect(result.current).toEqual([false, false, false]);
  });

  it('renders nothing in demo mode until the demo data has loaded', async () => {
    vi.resetModules();
    const fresh = await import('./WidgetDemoProvider');
    const freshDemoable = await import('./demoable');
    const rendered = vi.fn();
    const Child = () => {
      rendered();
      return null;
    };
    render(
      <freshDemoable.DemoModeContext.Provider value>
        <fresh.WidgetDemoProvider widgetType="garagecover">
          <Child />
        </fresh.WidgetDemoProvider>
      </freshDemoable.DemoModeContext.Provider>
    );
    expect(rendered).not.toHaveBeenCalled();
    await waitFor(() => expect(rendered).toHaveBeenCalled(), {
      timeout: 30_000,
    });
  }, 60_000);
});
