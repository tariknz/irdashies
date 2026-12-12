import { renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { DashboardWidget } from '@irdashies/types';
import {
  useEnabledWidgetConfigs,
  useWidgetOfType,
  WidgetInstanceProvider,
} from './widgetInstance';

const layout = { x: 0, y: 0, width: 1, height: 1 };
const primary = { id: 'wind', enabled: true, layout, config: { a: 1 } };
const copy = {
  id: 'wind-b',
  type: 'wind',
  enabled: true,
  layout,
  config: { a: 2 },
};
const off = {
  id: 'wind-off',
  type: 'wind',
  enabled: false,
  layout,
  config: { a: 3 },
};

vi.mock('@irdashies/context', () => ({
  useDashboard: () => ({
    currentDashboard: {
      widgets: [
        { id: 'wind', enabled: true, layout, config: { a: 1 } },
        {
          id: 'wind-b',
          type: 'wind',
          enabled: true,
          layout,
          config: { a: 2 },
        },
        {
          id: 'wind-off',
          type: 'wind',
          enabled: false,
          layout,
          config: { a: 3 },
        },
      ],
    },
  }),
}));

const inside = (widget: DashboardWidget) =>
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <WidgetInstanceProvider widget={widget}>
        {children}
      </WidgetInstanceProvider>
    );
  };

describe('useWidgetOfType', () => {
  it('is the instance being drawn when it is of that type', () => {
    const { result } = renderHook(() => useWidgetOfType('wind'), {
      wrapper: inside(copy),
    });
    expect(result.current).toBe(copy);
  });

  it('is the default widget outside an instance of that type', () => {
    const { result } = renderHook(() => useWidgetOfType('wind'), {
      wrapper: inside({ id: 'relative', enabled: true, layout }),
    });
    expect(result.current).toEqual(primary);
  });
});

describe('useEnabledWidgetConfigs', () => {
  it('lists the config of every switched-on instance of the type', () => {
    const { result } = renderHook(() => useEnabledWidgetConfigs('wind'));
    expect(result.current).toEqual([primary.config, copy.config]);
    expect(result.current).not.toContainEqual(off.config);
  });
});
