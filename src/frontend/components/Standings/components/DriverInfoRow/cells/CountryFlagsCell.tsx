import { memo } from 'react';
import { useActiveSimulator } from '@irdashies/context';
import { CountryFlag } from '../../../../shared/CountryFlag/CountryFlag';

interface CountryFlagsCellProps {
  flairId?: number;
  /** ISO alpha-2 from a sim that names the country outright, e.g. LMU. */
  countryCode?: string;
  compactMode?: string;
}

export const CountryFlagsCell = memo(
  ({ flairId, countryCode, compactMode }: CountryFlagsCellProps) => {
    const simulator = useActiveSimulator();
    const pxClass =
      compactMode === 'ultra'
        ? ''
        : compactMode === 'compact'
          ? 'px-1'
          : 'px-2';
    // LMU leaves the country empty for a driver its server never sent one for.
    // LMU's own UI draws an unknown flag there, not a gap, so a column of
    // flags stays aligned.
    const unknown = simulator === 'lmu' && !countryCode && !flairId;
    return (
      <td
        data-column="countryFlags"
        className={`w-auto whitespace-nowrap ${pxClass}`}
      >
        {/*
          Unguarded on purpose. `(countryCode || flairId) && ...` rendered the
          *number* 0 into the cell whenever a driver had neither -- which is
          every AI under LMU, since it has no nationality and no flair id. A
          falsy non-boolean left of `&&` reaches the DOM as text, so the
          choice is made above instead.
        */}
        {unknown ? (
          <span className="fi fi-un" />
        ) : (
          <CountryFlag flairId={flairId ?? 0} countryCode={countryCode} />
        )}
      </td>
    );
  }
);

CountryFlagsCell.displayName = 'CountryFlagsCell';
