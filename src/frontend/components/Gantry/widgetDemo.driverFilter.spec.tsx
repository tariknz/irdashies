import type { ReactNode } from 'react';
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { useRaceControlStore } from '@irdashies/context';
import { WithWidgetDemo } from '@irdashies/frontend/widgetDemo/demoable';
import { useIncidentFeed } from './components/GantryIncidents/useIncidentFeed';
import gantryDemo from './widgetDemo';

const InDemo = ({ children }: { children: ReactNode }) => (
  <WithWidgetDemo demo={gantryDemo}>{children}</WithWidgetDemo>
);

describe('Gantry incident demo driver filter', () => {
  beforeEach(() => {
    useRaceControlStore.getState().resetForSession();
  });

  it('drops a live driver filter when the demo feed starts', () => {
    useRaceControlStore.getState().setDriverFilter(4);
    const { result } = renderHook(() => useIncidentFeed(), {
      wrapper: InDemo,
    });
    expect(useRaceControlStore.getState().driverFilter).toBeNull();
    expect(result.current.incidents.length).toBeGreaterThan(0);
  });

  it('drops a demo driver filter when the demo feed ends', () => {
    const { unmount } = renderHook(() => useIncidentFeed(), {
      wrapper: InDemo,
    });
    useRaceControlStore.getState().setDriverFilter(2);
    unmount();
    expect(useRaceControlStore.getState().driverFilter).toBeNull();
  });
});
