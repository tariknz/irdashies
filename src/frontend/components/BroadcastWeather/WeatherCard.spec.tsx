import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WeatherCard, WeatherView } from './WeatherCard';

const ctx = vi.hoisted(() => ({
  subSessionId: 1 as number | undefined,
  weather: [1, 0, 24, 18, 4, 1] as readonly number[],
}));

vi.mock('@irdashies/context', () => ({
  useDashboard: () => ({ currentDashboard: undefined }),
  useSessionBarSelector: () => ctx.weather,
  useSessionStore: (
    selector: (state: {
      session: { WeekendInfo: { SubSessionID?: number } };
    }) => unknown
  ) =>
    selector({ session: { WeekendInfo: { SubSessionID: ctx.subSessionId } } }),
}));
vi.mock('@irdashies/domain/weather/useTrackRubberedState', () => ({
  useTrackRubberedState: () => undefined,
}));

const card = () => <WeatherCard intervalMinutes={0} showSeconds={30} />;

describe('WeatherView', () => {
  it.each([
    ['Moderately High Usage', 'moderately high usage'],
    ['brand new state', 'brand new state'],
  ])('shows the rubber state %s', (rubber, text) => {
    render(
      <WeatherView
        popup={{ id: 1, headline: 'conditions' }}
        sample={{ wetness: 3, precipitation: 0 }}
        metric
        rubber={rubber}
      />
    );
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.getByText('Very Lightly Wet')).toBeInTheDocument();
  });
});

describe('WeatherCard', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    ctx.subSessionId = 1;
    ctx.weather = [1, 0, 24, 18, 4, 1];
  });
  afterEach(() => vi.useRealTimers());

  it('shows the conditions when it starts', () => {
    render(card());
    expect(screen.getByText('Conditions')).toBeInTheDocument();
    expect(screen.getByText('24°C')).toBeInTheDocument();
    expect(screen.getByText('18°C')).toBeInTheDocument();
  });

  it('pops up again when rain starts and hides after a while', () => {
    const { rerender } = render(card());
    act(() => vi.advanceTimersByTime(31_000));
    expect(screen.queryByText('Conditions')).not.toBeInTheDocument();
    ctx.weather = [1, 0.1, 24, 18, 4, 1];
    rerender(card());
    expect(screen.getByText('Rain started')).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(31_000));
    expect(screen.queryByText('Rain started')).not.toBeInTheDocument();
  });

  it('starts over in a new session instead of reporting a change', () => {
    ctx.weather = [2, 0.3, 24, 18, 4, 1];
    const { rerender } = render(card());
    ctx.subSessionId = 2;
    ctx.weather = [1, 0, 24, 18, 4, 1];
    rerender(card());
    expect(screen.queryByText('Rain stopped')).not.toBeInTheDocument();
    expect(screen.getByText('Conditions')).toBeInTheDocument();
  });
});
