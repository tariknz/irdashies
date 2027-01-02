import { renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { DemoModeContext } from '@irdashies/frontend/widgetDemo/demoable';
import { useWidgetVisibility } from './useWidgetVisibility';

const session = vi.hoisted(() => ({ visible: true }));
vi.mock('@irdashies/context', () => ({
  useSessionVisibility: () => session.visible,
}));

const demo = ({ children }: { children: ReactNode }) => (
  <DemoModeContext.Provider value>{children}</DemoModeContext.Provider>
);

describe('useWidgetVisibility', () => {
  it('shows when the session and every condition allow it', () => {
    session.visible = true;
    const { result } = renderHook(() =>
      useWidgetVisibility(undefined, true, true)
    );
    expect(result.current).toBe(true);
  });

  it('hides when a condition fails', () => {
    session.visible = true;
    const { result } = renderHook(() =>
      useWidgetVisibility(undefined, true, false)
    );
    expect(result.current).toBe(false);
  });

  it('hides when the session is hidden', () => {
    session.visible = false;
    const { result } = renderHook(() => useWidgetVisibility(undefined, true));
    expect(result.current).toBe(false);
  });

  it('always shows in demo', () => {
    session.visible = false;
    const { result } = renderHook(() => useWidgetVisibility(undefined, false), {
      wrapper: demo,
    });
    expect(result.current).toBe(true);
  });
});
