import { getWidgetDefaultConfig } from '@irdashies/types';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { FlatTrackMapCanvasProps } from './FlatTrackMapCanvas';
import { FlatTrackMap } from './FlatTrackMap';
import { render, screen } from '@testing-library/react';

vi.mock('./hooks/useTrackId');
vi.mock('./hooks/useDriverProgress');
vi.mock('@irdashies/domain/standings/useDriverLivePositions');
vi.mock('./hooks/useFlatTrackMapSettings');
vi.mock('./hooks/useHighlightColor');
vi.mock('@irdashies/context', () => {
  const useTelemetryValue = vi.fn();
  return {
    useSessionVisibility: vi.fn(),
    useTelemetryValue,
    useTrackStateSnapshot: vi.fn(() => ({
      isOnTrack: useTelemetryValue('IsOnTrack'),
    })),
    usePitStopEstimateSnapshot: vi.fn(() => undefined),
    useDriverCarIdx: vi.fn(() => 0),
  };
});
vi.mock('./FlatTrackMapCanvas', () => ({
  FlatTrackMapCanvas: ({ displayMode }: FlatTrackMapCanvasProps) => (
    <canvas aria-label="Flat track map" data-display-mode={displayMode} />
  ),
}));
vi.mock('@irdashies/domain/track', () => ({
  useSessionTrackDrawing: vi.fn(),
}));

import { useTrackId } from './hooks/useTrackId';
import { useDriverProgress } from './hooks/useDriverProgress';
import { useDriverLivePositions } from '@irdashies/domain';
import { useSessionTrackDrawing } from '@irdashies/domain/track';
import { useFlatTrackMapSettings } from './hooks/useFlatTrackMapSettings';
import { useHighlightColor } from './hooks/useHighlightColor';
import { useSessionVisibility, useTelemetryValue } from '@irdashies/context';

describe('FlatTrackMap', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(useTrackId).mockReturnValue(1);
    vi.mocked(useSessionTrackDrawing).mockReturnValue({
      active: { inside: '', outside: '' },
      startFinish: {},
    });
    vi.mocked(useDriverProgress).mockReturnValue({
      drivers: [],
      identities: [],
    });
    vi.mocked(useHighlightColor).mockReturnValue(undefined);
    vi.mocked(useDriverLivePositions).mockReturnValue([0, 0]);
    vi.mocked(useSessionVisibility).mockReturnValue(true);
  });

  it('should render when all conditions are met', () => {
    vi.mocked(useFlatTrackMapSettings).mockReturnValue({
      ...getWidgetDefaultConfig('flatmap'),
      showOnlyWhenOnTrack: false,
      displayMode: 'carNumber',
    });
    vi.mocked(useTelemetryValue).mockReturnValue(true);

    render(<FlatTrackMap />);

    expect(screen.getByLabelText('Flat track map')).toBeInTheDocument();
  });

  it('should hide when showOnlyWhenOnTrack is true and player is not on track', () => {
    vi.mocked(useFlatTrackMapSettings).mockReturnValue({
      ...getWidgetDefaultConfig('flatmap'),
      showOnlyWhenOnTrack: true,
      displayMode: 'carNumber',
    });
    vi.mocked(useTelemetryValue).mockReturnValue(false);

    const { container } = render(<FlatTrackMap />);

    expect(container.firstChild).toBeNull();
  });

  it('should show when showOnlyWhenOnTrack is true and player is on track', () => {
    vi.mocked(useFlatTrackMapSettings).mockReturnValue({
      ...getWidgetDefaultConfig('flatmap'),
      showOnlyWhenOnTrack: true,
      displayMode: 'carNumber',
    });
    vi.mocked(useTelemetryValue).mockReturnValue(true);

    render(<FlatTrackMap />);

    expect(screen.getByLabelText('Flat track map')).toBeInTheDocument();
  });

  it('should hide when session visibility is false', () => {
    vi.mocked(useFlatTrackMapSettings).mockReturnValue({
      ...getWidgetDefaultConfig('flatmap'),
      showOnlyWhenOnTrack: false,
      displayMode: 'carNumber',
    });
    vi.mocked(useSessionVisibility).mockReturnValue(false);
    vi.mocked(useTelemetryValue).mockReturnValue(true);

    const { container } = render(<FlatTrackMap />);

    expect(container.firstChild).toBeNull();
  });

  it('should hide when trackId is not available', () => {
    vi.mocked(useFlatTrackMapSettings).mockReturnValue({
      ...getWidgetDefaultConfig('flatmap'),
      showOnlyWhenOnTrack: false,
      displayMode: 'carNumber',
    });
    vi.mocked(useTrackId).mockReturnValue(undefined);
    vi.mocked(useTelemetryValue).mockReturnValue(true);

    render(<FlatTrackMap />);

    expect(screen.queryByLabelText('Flat track map')).not.toBeInTheDocument();
  });

  it.each(['sessionPosition', 'carNumber', 'livePosition'] as const)(
    'draws the map using the configured %s labels',
    (displayMode) => {
      vi.mocked(useFlatTrackMapSettings).mockReturnValue({
        ...getWidgetDefaultConfig('flatmap'),
        showOnlyWhenOnTrack: false,
        displayMode,
      });
      render(<FlatTrackMap />);
      expect(screen.getByLabelText('Flat track map')).toHaveAttribute(
        'data-display-mode',
        displayMode
      );
    }
  );
});
