import { memo } from 'react';
import { speedFromMs, type SpeedUnit } from '@irdashies/utils/units';
import type { CornerSpeedPair, CornerSpeeds } from './cornerSpeedTracker';

export interface InputCornerSpeedsDisplayProps {
  speeds: CornerSpeeds;
  unit: SpeedUnit;
  /** Colour the latest speeds green or red against the previous lap. */
  colorComparison?: boolean;
}

/**
 * Top speed before braking over lowest speed in the corner. The latest values
 * are on the outside and bright, the previous lap's are inside and dim.
 */
export const InputCornerSpeedsDisplay = memo(
  ({ speeds, unit, colorComparison }: InputCornerSpeedsDisplayProps) => {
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
      <div className="@container-size flex w-full h-full items-center justify-center">
        <div
          className="flex flex-col items-end font-mono font-bold leading-none tabular-nums"
          style={{ fontSize: 'min(24cqh, 45cqw)' }}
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
InputCornerSpeedsDisplay.displayName = 'InputCornerSpeedsDisplay';
