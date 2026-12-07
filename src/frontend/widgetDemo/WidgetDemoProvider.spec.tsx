import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeAll, describe, expect, it } from 'vitest';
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
});
