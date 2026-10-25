import { memo } from 'react';
import { PLOT_RADIUS } from './gripPaths';

interface GripGridProps {
  maxG: number;
}

/** Reference rings (every whole g), the outer rim and the two axes. */
export const GripGrid = memo(({ maxG }: GripGridProps) => {
  const rings = Array.from({ length: Math.floor(maxG) }, (_, i) => i + 1);

  return (
    <g className="fill-none stroke-slate-400/25" strokeWidth={1}>
      {rings.map((g) => (
        <circle
          key={g}
          r={(g / maxG) * PLOT_RADIUS}
          vectorEffect="non-scaling-stroke"
        />
      ))}
      <circle r={PLOT_RADIUS} vectorEffect="non-scaling-stroke" />
      <path
        d={`M${-PLOT_RADIUS} 0H${PLOT_RADIUS}M0 ${-PLOT_RADIUS}V${PLOT_RADIUS}`}
        vectorEffect="non-scaling-stroke"
      />
      {rings.map((g) => (
        <text
          key={g}
          x={3}
          y={-(g / maxG) * PLOT_RADIUS + 10}
          className="fill-slate-400/50 stroke-none text-[8px]"
        >
          {g}g
        </text>
      ))}
    </g>
  );
});
GripGrid.displayName = 'GripGrid';
