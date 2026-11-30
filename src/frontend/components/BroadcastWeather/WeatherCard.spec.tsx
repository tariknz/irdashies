import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { WeatherCard } from './WeatherCard';

const ctx = vi.hoisted(() => ({
  isDemoMode: true,
  weather: [2, 0.3, 24, 18, 4, 0] as readonly number[],
}));

vi.mock('@irdashies/context', () => ({
  useDashboard: () => ({ isDemoMode: ctx.isDemoMode }),
  useSessionBarSelector: () => ctx.weather,
  useDemoFrame: (enabled: boolean) =>
    enabled
      ? {
          wetness: 4,
          precipitation: 0.35,
          trackTemp: 20,
          airTemp: 16,
          windSpeed: 10,
        }
      : null,
}));
vi.mock('@irdashies/domain/weather/useTrackRubberedState', () => ({
  useTrackRubberedState: () => undefined,
}));

describe('WeatherCard', () => {
  it('does not report demo weather as a change when demo mode ends', () => {
    ctx.isDemoMode = true;
    ctx.weather = [2, 0.3, 24, 18, 4, 0];
    const { rerender } = render(
      <WeatherCard intervalMinutes={0} showSeconds={30} />
    );
    ctx.isDemoMode = false;
    ctx.weather = [1, 0, 24, 18, 4, 0];
    rerender(<WeatherCard intervalMinutes={0} showSeconds={30} />);
    expect(screen.queryByText('Rain stopped')).not.toBeInTheDocument();
    expect(screen.getByText('Conditions')).toBeInTheDocument();
  });
});
