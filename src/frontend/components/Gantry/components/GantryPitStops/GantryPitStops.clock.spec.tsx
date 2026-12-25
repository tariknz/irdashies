import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { PitStopData } from './usePitStopData';
import { GantryPitStops } from './GantryPitStops';
import { samplePitStopData } from './pitStopsSample';

const mocks = vi.hoisted(() => ({ data: null as PitStopData | null }));

vi.mock('@irdashies/context', () => ({
  useReplayContextSnapshot: () => ({ mode: 'live' }),
  useTrackStateSelector: () => false,
}));
vi.mock('./usePitStopData', () => ({ usePitStopData: () => mocks.data }));

const view = (
  <GantryPitStops
    followedCarIdx={null}
    classFilter={null}
    onClassFilterChange={vi.fn()}
    mode="stops"
    onModeChange={vi.fn()}
    teamFilter={null}
    onTeamFilterChange={vi.fn()}
  />
);
const pitLane = () =>
  screen.getByText('In pit lane').parentElement?.textContent;

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it.each([
  ['count while the session clock runs', undefined, true],
  ['stand still while the session clock does', true, false],
])('timers %s', (_, clockStopped, counts) => {
  mocks.data = {
    ...samplePitStopData(),
    receivedAt: performance.now(),
    clockStopped,
  };
  render(view);
  const before = pitLane();
  act(() => vi.advanceTimersByTime(5000));
  expect(pitLane() !== before).toBe(counts);
});
