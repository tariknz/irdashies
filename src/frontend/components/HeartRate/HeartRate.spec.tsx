import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WithWidgetDemo } from '@irdashies/frontend/widgetDemo/demoable';
import { HeartRate } from './HeartRate';
import { HeartRateEmbed } from './components/HeartRateEmbed';
import heartRateDemo from './widgetDemo';

vi.mock('./hooks/useHeartRateSettings', () => ({
  useHeartRateSettings: () => ({
    enabled: true,
    config: { deviceId: 'configured-session', widgetUrl: 'custom-widget' },
  }),
}));
vi.mock('./components/HeartRateEmbed', () => ({
  HeartRateEmbed: vi.fn(() => <div>Live embed</div>),
}));

afterEach(() => vi.useRealTimers());

describe('Heart Rate', () => {
  it('never loads a configured external embed with demo data', () => {
    vi.useFakeTimers();
    const { unmount } = render(
      <WithWidgetDemo demo={heartRateDemo}>
        <HeartRate />
      </WithWidgetDemo>
    );
    expect(screen.getByText('126')).toBeInTheDocument();
    expect(HeartRateEmbed).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1000));
    expect(screen.getByText('128')).toBeInTheDocument();
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('loads the configured embed live', () => {
    render(<HeartRate />);
    expect(screen.getByText('Live embed')).toBeInTheDocument();
  });
});
