import { act, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useSectorTimingStore } from '@irdashies/context';
import { getWidgetDefaultConfig } from '@irdashies/types';
import { WithWidgetDemo } from '@irdashies/frontend/widgetDemo/demoable';
import { SectorDelta } from './SectorDelta';
import { SectorDeltaDisplay } from './SectorDeltaDisplay';
import type { SectorDeltaData } from './SectorDeltaDisplay';
import sectorDeltaDemo from './widgetDemo';

vi.mock('@irdashies/context', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@irdashies/context')>()),
  useSessionStore: () => [
    { SectorNum: 0, SectorStartPct: 0 },
    { SectorNum: 1, SectorStartPct: 0.5 },
  ],
}));
vi.mock('./SectorDeltaDisplay', () => ({
  SectorDeltaDisplay: vi.fn((props: { data: SectorDeltaData }) => (
    <div>{props.data.currentSectorIdx}</div>
  )),
}));

afterEach(() => vi.useRealTimers());

const lastProps = () => vi.mocked(SectorDeltaDisplay).mock.lastCall?.[0];

describe('Sector Delta demo data', () => {
  it('animates sample data without overwriting shared timing', () => {
    vi.useFakeTimers();
    useSectorTimingStore.getState().reset();
    const before = useSectorTimingStore.getState();
    const { unmount } = render(
      <WithWidgetDemo demo={sectorDeltaDemo}>
        <SectorDelta {...getWidgetDefaultConfig('sectordelta')} />
      </WithWidgetDemo>
    );
    expect(lastProps()?.sample).toBe(true);
    expect(lastProps()?.data.currentLapSectorTimes).toEqual([17.85, 19.62]);
    act(() => vi.advanceTimersByTime(3000));
    expect(lastProps()?.data.currentSectorIdx).toBe(1);
    expect(useSectorTimingStore.getState()).toBe(before);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('shows live sector timing outside the demo', () => {
    render(<SectorDelta {...getWidgetDefaultConfig('sectordelta')} />);
    expect(lastProps()?.sample).toBe(false);
    expect(lastProps()?.data.sectors).toEqual([]);
  });
});
