import { renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import {
  buildDemoRegistry,
  defineWidgetDemo,
  demoable,
  demoValue,
  WidgetDemoValuesProvider,
} from './demoable';

const useSpeed = demoable((factor: number) => 10 * factor);
const useGear = demoable(() => 3);

const withDemo =
  (...widgets: Parameters<typeof defineWidgetDemo>[1]) =>
  ({ children }: { children: ReactNode }) => (
    <WidgetDemoValuesProvider
      values={
        buildDemoRegistry([defineWidgetDemo('w', widgets)]).get('w') ?? null
      }
    >
      {children}
    </WidgetDemoValuesProvider>
  );

describe('demoable', () => {
  it('returns the live value outside a demo', () => {
    const { result } = renderHook(() => useSpeed(2));
    expect(result.current).toBe(20);
  });

  it('returns the widget demo value, with the same arguments', () => {
    const { result } = renderHook(() => useSpeed(2), {
      wrapper: withDemo(demoValue(useSpeed, (factor) => -factor)),
    });
    expect(result.current).toBe(-2);
  });

  it('keeps hooks without a demo value live inside a demo', () => {
    const { result } = renderHook(() => useGear(), {
      wrapper: withDemo(demoValue(useSpeed, () => 0)),
    });
    expect(result.current).toBe(3);
  });

  it('lets a demo value start from the live value', () => {
    const { result } = renderHook(() => useSpeed(2), {
      wrapper: withDemo(
        demoValue(useSpeed, (factor) => useSpeed.live(factor) + 1)
      ),
    });
    expect(result.current).toBe(21);
  });
});

describe('buildDemoRegistry', () => {
  it('serves one demo to every widget it names', () => {
    const registry = buildDemoRegistry([
      defineWidgetDemo(['a', 'b'], [demoValue(useGear, () => 5)]),
    ]);
    expect(registry.get('a')?.get(useGear)).toBe(
      registry.get('b')?.get(useGear)
    );
    expect(registry.has('c')).toBe(false);
  });
});
