import { getWidgetDefaultConfig } from '@irdashies/types';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { TrackMap } from './TrackMap';
import { render, screen } from '@testing-library/react';

vi.mock('./hooks/useTrackId');
vi.mock('./hooks/useDriverProgress');
vi.mock('./hooks/useTrackMapSettings');
vi.mock('./hooks/useHighlightColor');
vi.mock('./hooks/useGhostSectorColors', () => ({
  useGhostSectorColors: vi.fn(() => null),
}));
vi.mock('@irdashies/domain/standings/useDriverLivePositions', () => ({
  useDriverLivePositions: vi.fn(() => ({})),
}));
vi.mock('@irdashies/context', () => {
  const useTelemetryValue = vi.fn();
  return {
    useChannelSelector: vi.fn(),
    useDashboard: vi.fn(),
    useSessionVisibility: vi.fn(),
    useTelemetryValue,
    useTrackStateSnapshot: vi.fn(() => ({
      isOnTrack: useTelemetryValue('IsOnTrack'),
    })),
    useSessionStore: vi.fn(() => []),
    useSectorColors: vi.fn(() => []),
    useSectorTimingStore: vi.fn(() => 0),
    usePitStopEstimateSnapshot: vi.fn(() => undefined),
    useDriverCarIdx: vi.fn(() => 0),
  };
});
const canvasProps = vi.hoisted(() => [] as Record<string, unknown>[]);
vi.mock('./TrackCanvas', () => ({
  TrackCanvas: (props: Record<string, unknown>) => {
    canvasProps.push(props);
    return <div>Track Canvas</div>;
  },
}));

import { useTrackId } from './hooks/useTrackId';
import { useDriverProgress } from './hooks/useDriverProgress';
import { useTrackMapSettings } from './hooks/useTrackMapSettings';
import { useHighlightColor } from './hooks/useHighlightColor';
import {
  useChannelSelector,
  useDashboard,
  useSessionVisibility,
  useTelemetryValue,
} from '@irdashies/context';

describe('TrackMap', () => {
  beforeEach(() => {
    canvasProps.length = 0;
    vi.resetAllMocks();
    vi.mocked(useDashboard).mockReturnValue({
      isDemoMode: false,
    } as ReturnType<typeof useDashboard>);
    vi.mocked(useTrackId).mockReturnValue(1);
    vi.mocked(useDriverProgress).mockReturnValue({
      drivers: [],
      identities: [],
    });
    vi.mocked(useHighlightColor).mockReturnValue(undefined);
    vi.mocked(useSessionVisibility).mockReturnValue(true);
  });

  it('should render when all conditions are met', () => {
    vi.mocked(useTrackMapSettings).mockReturnValue({
      ...getWidgetDefaultConfig('map'),
      showOnlyWhenOnTrack: false,
      displayMode: 'carNumber',
    });
    vi.mocked(useTelemetryValue).mockReturnValue(true);

    render(<TrackMap />);

    expect(screen.getByText('Track Canvas')).toBeInTheDocument();
  });

  it('should hide when showOnlyWhenOnTrack is true and player is not on track', () => {
    vi.mocked(useTrackMapSettings).mockReturnValue({
      ...getWidgetDefaultConfig('map'),
      showOnlyWhenOnTrack: true,
      displayMode: 'carNumber',
    });
    vi.mocked(useTelemetryValue).mockReturnValue(false);

    const { container } = render(<TrackMap />);

    expect(container.firstChild).toBeNull();
  });

  it('should show when showOnlyWhenOnTrack is true and player is on track', () => {
    vi.mocked(useTrackMapSettings).mockReturnValue({
      ...getWidgetDefaultConfig('map'),
      showOnlyWhenOnTrack: true,
      displayMode: 'carNumber',
    });
    vi.mocked(useTelemetryValue).mockReturnValue(true);

    render(<TrackMap />);

    expect(screen.getByText('Track Canvas')).toBeInTheDocument();
  });

  it('should hide when session visibility is false', () => {
    vi.mocked(useTrackMapSettings).mockReturnValue({
      ...getWidgetDefaultConfig('map'),
      showOnlyWhenOnTrack: false,
      displayMode: 'carNumber',
    });
    vi.mocked(useSessionVisibility).mockReturnValue(false);
    vi.mocked(useTelemetryValue).mockReturnValue(true);

    const { container } = render(<TrackMap />);

    expect(container.firstChild).toBeNull();
  });

  it('should hide when trackId is not available', () => {
    vi.mocked(useTrackMapSettings).mockReturnValue({
      ...getWidgetDefaultConfig('map'),
      showOnlyWhenOnTrack: false,
      displayMode: 'carNumber',
    });
    vi.mocked(useTrackId).mockReturnValue(undefined);
    vi.mocked(useTelemetryValue).mockReturnValue(true);

    const { container } = render(<TrackMap />);

    expect(container.firstChild).toBeNull();
  });

  it('should pass displayMode setting to TrackCanvas', () => {
    vi.mocked(useTrackMapSettings).mockReturnValue({
      ...getWidgetDefaultConfig('map'),
      showOnlyWhenOnTrack: false,
      displayMode: 'sessionPosition',
    });
    vi.mocked(useTelemetryValue).mockReturnValue(true);

    render(<TrackMap />);

    expect(canvasProps.at(-1)?.displayMode).toBe('sessionPosition');
  });

  it('opts in to the pit-road drawing and leaves it off with older saved settings', () => {
    const saved = { ...getWidgetDefaultConfig('map') };
    delete saved.showPitRoad;
    vi.mocked(useTrackMapSettings).mockReturnValue(saved);
    const view = render(<TrackMap />);
    expect(canvasProps.at(-1)?.showPitRoad).toBe(false);

    vi.mocked(useTrackMapSettings).mockReturnValue({
      ...saved,
      showPitRoad: true,
    });
    view.rerender(<TrackMap />);
    expect(canvasProps.at(-1)?.showPitRoad).toBe(true);
  });

  describe('canvas props', () => {
    beforeEach(() => {
      vi.mocked(useTrackMapSettings).mockReturnValue({
        turnLabels: {
          enabled: true,
          labelType: 'both',
          highContrast: true,
          labelFontSize: 100,
        },
        showOnlyWhenOnTrack: false,
      } as ReturnType<typeof useTrackMapSettings>);
    });

    it('keeps turnLabels and sectors stable across position updates', () => {
      const view = render(<TrackMap />);
      vi.mocked(useDriverProgress).mockReturnValue({
        drivers: [],
        identities: [],
      });
      view.rerender(<TrackMap />);

      expect(canvasProps).toHaveLength(2);
      expect(canvasProps[1].turnLabels).toBe(canvasProps[0].turnLabels);
      expect(canvasProps[1].sectors).toBe(canvasProps[0].sectors);
    });

    it('caps redraws only when embedded', () => {
      render(<TrackMap />);
      render(<TrackMap embedded />);

      expect(canvasProps[0].maxFps).toBeUndefined();
      expect(canvasProps[1].maxFps).toBe(30);
    });

    it('leaves status delivery off for default and legacy configurations', () => {
      const view = render(<TrackMap />);
      expect(getWidgetDefaultConfig('map').showDriverStatus).toBe(false);
      expect(useChannelSelector).toHaveBeenLastCalledWith(
        'map-driver-status.snapshot',
        expect.any(Function),
        { enabled: false }
      );
      expect(canvasProps.at(-1)?.driverStatus).toBeUndefined();

      vi.mocked(useTrackMapSettings).mockReturnValue(
        getWidgetDefaultConfig('map')
      );
      view.rerender(<TrackMap />);
      expect(useChannelSelector).toHaveBeenLastCalledWith(
        'map-driver-status.snapshot',
        expect.any(Function),
        { enabled: false }
      );
    });

    it.each([false, true])(
      'renders the configured statuses with embedded=%s',
      (embedded) => {
        const driverStatus = { 95: 'penalty' };
        vi.mocked(useTrackMapSettings).mockReturnValue({
          ...getWidgetDefaultConfig('map'),
          showDriverStatus: true,
        });
        vi.mocked(useChannelSelector).mockReturnValue(driverStatus);
        render(<TrackMap embedded={embedded} />);

        expect(useChannelSelector).toHaveBeenLastCalledWith(
          'map-driver-status.snapshot',
          expect.any(Function),
          { enabled: true }
        );
        expect(canvasProps.at(-1)?.driverStatus).toBe(driverStatus);
      }
    );
  });
});
