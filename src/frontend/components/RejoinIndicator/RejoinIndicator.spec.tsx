import { act, render, screen } from '@testing-library/react';
import { Profiler } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CarLeftRight,
  getWidgetDefaultConfig,
  TrackLocation,
  type RejoinIndicatorConfig,
  type RelativeGapsSnapshot,
  type TrackStateSnapshot,
} from '@irdashies/types';
import { trackStateStorySnapshot } from '../../../../.storybook/trackStateSnapshot';
import { WidgetRuntimeProvider } from '../../widgetRuntime';
import { RejoinIndicator } from './RejoinIndicator';
import { useRejoinSettings } from './hooks/useRejoinSettings';

vi.mock('./hooks/useRejoinSettings', () => ({
  useRejoinSettings: vi.fn(),
}));

function mountIndicator(displayMode?: RejoinIndicatorConfig['displayMode']) {
  vi.mocked(useRejoinSettings).mockReturnValue({
    enabled: true,
    config: { ...getWidgetDefaultConfig('rejoin'), displayMode },
  });
  let track: (state: TrackStateSnapshot) => void;
  let gaps: (state: RelativeGapsSnapshot) => void;
  let now = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  const unsubscribe = vi.fn();
  const subscribe = vi.fn((channel: string, fn: typeof track & typeof gaps) => {
    if (channel === 'track-state.snapshot') track = fn;
    if (channel === 'relative-gaps.snapshot') {
      gaps = fn;
      return unsubscribe;
    }
    return () => undefined;
  });
  vi.stubGlobal('channelBridge', { subscribe });
  const onRender = vi.fn();
  const { container } = render(
    <Profiler id="rejoin" onRender={onRender}>
      <WidgetRuntimeProvider widgetType="rejoin">
        <RejoinIndicator />
      </WidgetRuntimeProvider>
    </Profiler>
  );
  return {
    container,
    onRender,
    subscribe,
    unsubscribe,
    sendTrack: (changes: Partial<TrackStateSnapshot> = {}, elapsedMs = 200) =>
      act(() => {
        now += elapsedMs;
        track({
          ...trackStateStorySnapshot,
          focusCarIdx: 0,
          carIdxTrackSurface: Array(5).fill(TrackLocation.OnTrack),
          carIdxOnPitRoad: Array(5).fill(false),
          ...changes,
        });
      }),
    sendGaps: (times: (number | null)[], sessionNum = 0, elapsedMs = 200) =>
      act(() => {
        now += elapsedMs;
        gaps({
          sessionNum,
          version: 1,
          focusCarIdx: 0,
          relativePcts: [0, ...times.map((t) => (t === null ? null : t / 100))],
          deltas: [0, ...times],
        });
      }),
  };
}

describe('RejoinIndicator', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('skips invisible timing changes but updates across the unrounded threshold', () => {
    const { sendTrack, sendGaps, onRender } = mountIndicator();
    sendTrack();
    sendGaps([-2.02]);
    onRender.mockClear();
    sendGaps([-2.01]);
    expect(onRender).not.toHaveBeenCalled();
    sendGaps([-1.99]);
    expect(onRender).toHaveBeenCalledOnce();
    expect(screen.getByText('Caution · 1 car')).toBeTruthy();
  });

  it('requests the faster cadence for both timing and overlap while counting down', () => {
    const { sendTrack, sendGaps, subscribe, container, onRender } =
      mountIndicator();
    expect(subscribe).toHaveBeenCalledWith(
      'track-state.snapshot',
      expect.any(Function),
      5
    );
    sendTrack();
    expect(subscribe).toHaveBeenCalledWith(
      'track-state.snapshot',
      expect.any(Function),
      25
    );
    expect(subscribe).toHaveBeenCalledWith(
      'relative-gaps.snapshot',
      expect.any(Function),
      5
    );
    sendGaps([]);
    expect(container).toBeEmptyDOMElement();
    expect(subscribe).not.toHaveBeenCalledWith(
      'relative-gaps.snapshot',
      expect.any(Function),
      25
    );

    sendGaps([-0.6, -1.5, -2.8, -7]);
    expect(subscribe).toHaveBeenLastCalledWith(
      'relative-gaps.snapshot',
      expect.any(Function),
      25
    );
    expect(screen.getByText('2.8s')).toBeTruthy();
    sendGaps([-0.56, -1.46, -2.76, -6.96], 0, 40);
    expect(screen.getByText('2.8s')).toBeTruthy();
    sendGaps([-0.52, -1.42, -2.72, -6.92], 0, 40);
    expect(screen.getByText('2.7s')).toBeTruthy();
    onRender.mockClear();
    sendGaps([-0.52, -1.42, -2.72, -6.92], 0, 120);
    expect(onRender).not.toHaveBeenCalled();

    sendTrack({ carLeftRight: CarLeftRight.CarLeft }, 40);
    sendGaps([-1.2, -2.1, -4.5]);
    expect(screen.getByText('Hold · 2 cars')).toBeTruthy();

    sendTrack({}, 40);
    subscribe.mockClear();
    sendGaps([]);
    expect(container).toBeEmptyDOMElement();
    expect(subscribe).toHaveBeenCalledExactlyOnceWith(
      'relative-gaps.snapshot',
      expect.any(Function),
      5
    );

    subscribe.mockClear();
    sendTrack({ isReplayPlaying: true });
    expect(subscribe).toHaveBeenCalledExactlyOnceWith(
      'track-state.snapshot',
      expect.any(Function),
      5
    );
  });

  it('fills both bars as the countdown drops, even between visible tenths', () => {
    const { container, onRender, sendTrack, sendGaps } =
      mountIndicator('closing-bar');
    sendTrack();
    sendGaps([-4.5]);
    const bars = container.querySelectorAll('[aria-hidden="true"] > div');
    expect(bars).toHaveLength(2);
    for (const bar of bars) expect(bar).toHaveStyle({ width: '0%' });
    expect(container.textContent).toBe('Clear');

    sendGaps([-1.24]);
    for (const bar of bars) expect(bar).toHaveStyle({ width: '69%' });
    expect(screen.getByText('1.2s')).toBeTruthy();
    onRender.mockClear();
    sendGaps([-1.23]);
    expect(onRender).not.toHaveBeenCalled();
    sendGaps([-1.21]);
    for (const bar of bars) expect(bar).toHaveStyle({ width: '70%' });
    expect(screen.getByText('1.2s')).toBeTruthy();

    sendTrack({ carLeftRight: CarLeftRight.CarLeft });
    sendGaps([0.1, -4.5]);
    for (const bar of bars) expect(bar).toHaveStyle({ width: '100%' });
    expect(container.textContent).toBe('Hold');
  });

  it('mirrors each car on both bars while the pack countdown holds steady', () => {
    const { container, onRender, sendTrack, sendGaps, subscribe } =
      mountIndicator('closing-bar');
    const markerPositions = (rail: Element) =>
      Array.from(rail.querySelectorAll('span'), (marker) => marker.style.left);
    sendTrack();
    sendGaps([-0.65, -1.5, -2.8, -7]);
    expect(subscribe).toHaveBeenLastCalledWith(
      'relative-gaps.snapshot',
      expect.any(Function),
      25
    );
    const [left, right] = container.querySelectorAll('[aria-hidden="true"]');
    expect(markerPositions(left)).toEqual([
      expect.stringContaining('84%'),
      expect.stringContaining('63%'),
      expect.stringContaining('30%'),
    ]);
    expect(markerPositions(right)).toEqual(markerPositions(left));
    expect(container.textContent).toBe('2.8s');
    expect(screen.getByRole('img')).toHaveAccessibleName('Hold · 3 cars, 2.8s');

    onRender.mockClear();
    sendGaps([-0.6, -1.5, -2.8, -7], 0, 40);
    expect(markerPositions(left)[0]).toContain('85%');
    expect(markerPositions(right)).toEqual(markerPositions(left));
    expect(screen.getByText('2.8s')).toBeTruthy();
    expect(onRender).toHaveBeenCalledOnce();

    onRender.mockClear();
    sendGaps([-0.61, -1.5, -2.8, -7], 0, 40);
    expect(onRender).not.toHaveBeenCalled();
  });

  it('counts down to the tail and waits for overlap to end before showing the opening', () => {
    const { sendTrack, sendGaps, container, onRender } = mountIndicator();
    sendTrack();
    sendGaps([-0.6, -1.5, -2.8, -7]);
    expect(screen.getByText('2.8s')).toAppearBefore(
      screen.getByText('Hold · 3 cars')
    );
    sendGaps([0.1, -0.8, -2.1, -6.3]);
    expect(screen.getByText('Hold · 2 cars')).toBeTruthy();
    expect(screen.getByText('2.1s')).toBeTruthy();
    sendGaps([1, 0.1, -1.2, -5.4]);
    expect(screen.getByText('Caution · 1 car')).toBeTruthy();
    sendTrack({ carLeftRight: CarLeftRight.CarLeft });
    sendGaps([2.2, 1.3, -0.01, -4.2]);
    expect(container.textContent).toBe('Hold · 1 car');
    onRender.mockClear();
    sendGaps([2.2, 1.3, 0.01, -4.2]);
    expect(onRender).not.toHaveBeenCalled();
    expect(container.textContent).toBe('Hold · 1 car');
    sendTrack();
    expect(screen.getByText('4.2s gap')).toAppearBefore(
      screen.getByText('Clear')
    );
  });

  it('keeps static Clear and unknown at 5 Hz', () => {
    const { sendTrack, sendGaps, subscribe, container } = mountIndicator();
    sendTrack();
    sendGaps([1]);
    expect(container.textContent).toBe('Clear');
    sendGaps([null]);
    expect(container.textContent).toBe('Hold');
    expect(subscribe).not.toHaveBeenCalledWith(
      'relative-gaps.snapshot',
      expect.any(Function),
      25
    );

    sendGaps([-2.5]);
    expect(screen.getByText('2.5s gap')).toBeTruthy();
    expect(subscribe).toHaveBeenLastCalledWith(
      'relative-gaps.snapshot',
      expect.any(Function),
      25
    );
    sendGaps([0.1], 0, 40);
    expect(container.textContent).toBe('Clear');
    expect(subscribe).toHaveBeenLastCalledWith(
      'relative-gaps.snapshot',
      expect.any(Function),
      5
    );
  });

  it('uses the new session gaps when its track snapshot arrives second', () => {
    const { sendTrack, sendGaps, container, subscribe } = mountIndicator();
    sendTrack();
    sendGaps([-4]);
    expect(screen.getByText('4.0s gap')).toBeTruthy();

    sendGaps([-2.2], 1, 40);
    expect(container).toBeEmptyDOMElement();
    sendTrack({ sessionNum: 1 }, 40);
    expect(screen.getByText('2.2s gap')).toBeTruthy();
    expect(subscribe).toHaveBeenLastCalledWith(
      'relative-gaps.snapshot',
      expect.any(Function),
      25
    );
  });

  it('drops hidden demand and waits for matching snapshots after a session change or reconnect', () => {
    const { container, subscribe, unsubscribe, sendTrack, sendGaps } =
      mountIndicator();
    sendTrack({ speed: 20 });
    sendTrack({ sessionTime: 2 });
    sendTrack({ playerCarInPitStall: true });
    expect(subscribe).toHaveBeenCalledTimes(1);
    sendTrack();
    expect(subscribe).toHaveBeenCalledTimes(3);
    sendGaps([-4]);
    expect(screen.getByText('Clear')).toBeTruthy();
    sendTrack({ sessionNum: 1 });
    expect(container).toBeEmptyDOMElement();
    sendGaps([-1], 1);
    expect(screen.getByText('Caution · 1 car')).toBeTruthy();
    unsubscribe.mockClear();
    sendTrack({ isReplayPlaying: true });
    expect(unsubscribe).toHaveBeenCalledOnce();
    sendTrack({ dataStale: true });
    sendTrack();
    expect(container).toBeEmptyDOMElement();
    sendGaps([-0.5, -1]);
    expect(screen.getByText('Hold · 2 cars')).toBeTruthy();
  });
});
