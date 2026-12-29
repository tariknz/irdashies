import { memo } from 'react';
import { CountryFlag } from '../../../../shared/CountryFlag/CountryFlag';

interface CountryFlagsCellProps {
  flairId?: number;
  /** ISO alpha-2 from a sim that names the country outright, e.g. LMU. */
  countryCode?: string;
  compactMode?: string;
}

export const CountryFlagsCell = memo(
  ({ flairId, countryCode, compactMode }: CountryFlagsCellProps) => {
    const pxClass =
      compactMode === 'ultra'
        ? ''
        : compactMode === 'compact'
          ? 'px-1'
          : 'px-2';
    return (
      <td
        data-column="countryFlags"
        className={`w-auto whitespace-nowrap ${pxClass}`}
      >
        {/* Unguarded on purpose: a caller guarding with `{countryCode ||
         * flairId && ...}` rendered the *number* 0 into the cell whenever a
         * driver had neither -- every LMU AI, which has no nationality and
         * no flair id. A falsy non-boolean left of `&&` reaches the DOM as
         * text. CountryFlag now draws the UN flag when there is no country,
         * so the cell never leaks a 0. */}
        <CountryFlag flairId={flairId ?? 0} countryCode={countryCode} />
      </td>
    );
  }
);

CountryFlagsCell.displayName = 'CountryFlagsCell';
