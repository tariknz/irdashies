import { memo } from 'react';
import { BarbellIcon } from '@phosphor-icons/react';
import { sessionBarSelectors, useSessionBarSelector } from '@irdashies/context';
import { sessionBarItemWrapperClass } from '../../sessionBarItemWrapperClass';
import type { SessionBarItemProps } from '../../sessionBarItemTypes';

export const StrengthOfFieldItem = memo(
  ({ standalone }: SessionBarItemProps) => {
    const strengthOfField = useSessionBarSelector(
      sessionBarSelectors.playerStrengthOfField
    );
    if (strengthOfField === undefined) return null;

    return (
      <div className={sessionBarItemWrapperClass(standalone)}>
        <div
          className="flex items-center justify-center gap-1 tabular-nums"
          title="Strength of Field"
        >
          <BarbellIcon aria-hidden="true" />
          <span>{strengthOfField}</span>
        </div>
      </div>
    );
  }
);
StrengthOfFieldItem.displayName = 'StrengthOfFieldItem';
