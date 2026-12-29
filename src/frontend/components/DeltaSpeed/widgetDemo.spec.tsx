import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getWidgetDefaultConfig } from '@irdashies/types';
import { WithWidgetDemo } from '@irdashies/frontend/widgetDemo/demoable';
import { DeltaSpeed } from './DeltaSpeed';
import { seedTrackState } from './mockTrackState';
import deltaSpeedDemo from './widgetDemo';

vi.mock('@irdashies/context', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@irdashies/context')>()),
  useGeneralSettings: () => ({}),
  useSessionVisibility: () => true,
}));

afterEach(() => vi.useRealTimers());

describe('Delta Speed demo data', () => {
  it('animates the demo delta without a reference lap', () => {
    vi.useFakeTimers();
    seedTrackState();
    const { unmount } = render(
      <WithWidgetDemo demo={deltaSpeedDemo}>
        <DeltaSpeed {...getWidgetDefaultConfig('deltaspeed')} />
      </WithWidgetDemo>
    );
    expect(screen.getByText('+4.2')).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(100));
    expect(screen.getByText('+1.1')).toBeInTheDocument();
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('fills the corner speeds when they are turned on', () => {
    seedTrackState();
    render(
      <WithWidgetDemo demo={deltaSpeedDemo}>
        <DeltaSpeed
          {...getWidgetDefaultConfig('deltaspeed')}
          showCornerSpeeds
        />
      </WithWidgetDemo>
    );
    expect(screen.getByTestId('max-current')).toHaveTextContent('197');
  });

  it('shows live data outside the demo', () => {
    seedTrackState();
    render(<DeltaSpeed {...getWidgetDefaultConfig('deltaspeed')} />);
    expect(screen.getByText('No clean lap')).toBeInTheDocument();
  });
});
