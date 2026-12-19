import { memo } from 'react';
import type { Gap } from '@irdashies/domain';
import { formatGap } from '@irdashies/utils/time';
import { buildDeltaPlaceholder } from './deltaPlaceholder';

interface DeltaCellProps {
  delta?: number | Gap;
  showForUndefined?: string;
  decimalPlaces?: number;
  compactMode?: string;
  showSign?: boolean;
}

// Row memoization compares exactly what the cell displays. Leave the fallback
// to the cell since it also depends on the leader and header settings.
export const formatDeltaValue = (
  delta: DeltaCellProps['delta'],
  decimalPlaces: number,
  showSign = false
): string | undefined => {
  if (delta === undefined) return undefined;
  if (typeof delta === 'number') return formatGap(delta, decimalPlaces);
  if (delta.laps !== 0) {
    return `${showSign && delta.laps > 0 ? '+' : ''}${delta.laps}L`;
  }
  if (delta.value === undefined) return undefined;
  return `${showSign && delta.value > 0 ? '+' : ''}${formatGap(delta.value, decimalPlaces)}`;
};

export const DeltaCell = memo(
  ({
    delta,
    showForUndefined,
    decimalPlaces = 2,
    compactMode,
    showSign = false,
  }: DeltaCellProps) => {
    const pxClass =
      compactMode === 'ultra'
        ? ''
        : compactMode === 'compact'
          ? 'px-1'
          : 'px-2';
    const displayValue =
      formatDeltaValue(delta, decimalPlaces, showSign) ??
      showForUndefined ??
      buildDeltaPlaceholder(decimalPlaces);

    return (
      <td
        data-column="delta"
        className={`w-auto ${pxClass} whitespace-nowrap text-center tabular-nums`}
      >
        {displayValue}
      </td>
    );
  }
);

DeltaCell.displayName = 'DeltaCell';
