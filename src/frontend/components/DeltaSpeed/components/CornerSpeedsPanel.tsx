import { memo } from 'react';
import { speedFromMs, type SpeedUnit } from '@irdashies/utils/units';
import type {
  CornerSpeedPair,
  CornerSpeeds,
} from '../hooks/cornerSpeedTracker';

export interface CornerSpeedsPanelProps {
  speeds: CornerSpeeds;
  unit: SpeedUnit;
  /** Colour the latest speeds green or red against the previous lap. */
  colorComparison?: boolean;
}

/**
 * Top speed before braking over lowest speed in the corner. The latest values
 * are on the outside and bright, the previous lap's are inside and dim.
 */
export const CornerSpeedsPanel = memo(
  ({ speeds, unit, colorComparison }: CornerSpeedsPanelProps) => {
    const format = (speedMs: number | null) =>
      speedMs === null ? '–' : speedFromMs(speedMs, unit).toFixed(0);

    // Compares what is shown, so two equal numbers never look different.
    const latestColor = (pair: CornerSpeedPair, base: string) => {
      if (!colorComparison || pair.current === null || pair.previous === null)
        return base;
      const change =
        Number(format(pair.current)) - Number(format(pair.previous));
      if (change === 0) return base;
      return change > 0 ? 'text-green-400' : 'text-red-400';
    };

    const { max, min } = speeds;
    return (
      <div
        data-testid="corner-speeds-panel"
        className="@container-size flex min-h-0 min-w-0 flex-1 self-stretch items-center justify-center"
      >
        <div
          className={[
            'flex flex-col items-end font-mono font-bold leading-none tabular-nums',
            'text-[length:min(24cqh,45cqw)]',
            // Too short to stack, as above or below the trace: one line.
            '[@container(max-height:40px)]:flex-row',
            '[@container(max-height:40px)]:gap-[1em]',
            '[@container(max-height:40px)]:text-[length:min(80cqh,8cqw)]',
          ].join(' ')}
        >
          <span
            data-testid="max-current"
            className={latestColor(max, 'text-purple-400')}
          >
            {format(max.current)}
          </span>
          <span data-testid="max-previous" className="text-purple-400/50">
            {format(max.previous)}
          </span>
          <span data-testid="min-previous" className="text-pink-400/50">
            {format(min.previous)}
          </span>
          <span
            data-testid="min-current"
            className={latestColor(min, 'text-pink-400')}
          >
            {format(min.current)}
          </span>
        </div>
      </div>
    );
  }
);
CornerSpeedsPanel.displayName = 'CornerSpeedsPanel';
