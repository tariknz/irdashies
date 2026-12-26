import { memo } from 'react';
import type { Gap } from '@irdashies/domain';
import type { Translate } from '@irdashies/i18n';
import { formatGap } from '@irdashies/utils/time';
import { buildDeltaPlaceholder } from './deltaPlaceholder';

interface DeltaCellProps {
  /** The row's texts, so that no cell reads the language on its own. */
  t: Translate;
  delta?: number | Gap;
  showForUndefined?: string;
  decimalPlaces?: number;
  compactMode?: string;
  showSign?: boolean;
}

// Row memoization compares exactly what the cell displays. Leave the fallback
// to the cell since it also depends on the leader and header settings. The
// comparison leaves `t` out: the bare laps differ exactly when the text does,
// and it runs for every row on every update.
export const formatDeltaValue = (
  delta: DeltaCellProps['delta'],
  decimalPlaces: number,
  showSign = false,
  t?: Translate
): string | undefined => {
  if (delta === undefined) return undefined;
  if (typeof delta === 'number') return formatGap(delta, decimalPlaces);
  const { laps } = delta;
  if (laps !== 0) {
    const signed = showSign && laps > 0;
    if (!t) return `${signed ? '+' : ''}${laps}L`;
    return signed
      ? t('common:lap.behind.short', { laps })
      : t('common:lap.count.short', { laps });
  }
  if (delta.value === undefined) return undefined;
  return `${showSign && delta.value > 0 ? '+' : ''}${formatGap(delta.value, decimalPlaces)}`;
};

export const DeltaCell = memo(
  ({
    t,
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
      formatDeltaValue(delta, decimalPlaces, showSign, t) ??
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
