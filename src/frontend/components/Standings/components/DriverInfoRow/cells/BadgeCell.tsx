import { memo } from 'react';
import type { Translate } from '@irdashies/i18n';
import {
  RatingBadgeView,
  type RatingBadgeProps,
} from '../../../../shared/DriverRatingBadge/RatingBadge';

interface BadgeCellProps extends RatingBadgeProps {
  /** The row's texts, so that no cell reads the language on its own. */
  t: Translate;
  compactMode?: string;
}

export const BadgeCell = memo(({ compactMode, ...badge }: BadgeCellProps) => {
  const pxClass =
    compactMode === 'ultra' ? '' : compactMode === 'compact' ? 'px-1' : 'px-2';
  return (
    <td
      data-column="badge"
      className={`w-auto whitespace-nowrap text-center ${pxClass}`}
    >
      <RatingBadgeView {...badge} />
    </td>
  );
});

BadgeCell.displayName = 'BadgeCell';
