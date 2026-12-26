import { memo } from 'react';
import { PathIcon } from '@phosphor-icons/react';
import { useTrackRubberedState } from '@irdashies/domain/weather/useTrackRubberedState';
import { useT } from '@irdashies/i18n';
import { simValueKey } from '../../../../../../../locales/valueKey';
import { sessionBarItemWrapperClass } from '../../sessionBarItemWrapperClass';
import type { SessionBarItemProps } from '../../sessionBarItemTypes';

export const TrackStateItem = memo(({ standalone }: SessionBarItemProps) => {
  const t = useT('widgets/standings');
  const trackState = useTrackRubberedState();
  if (!trackState) return null;

  return (
    <div className={sessionBarItemWrapperClass(standalone)}>
      <div
        className="flex justify-center gap-1 items-center text-nowrap"
        title={t('sessionBar.trackState')}
      >
        <PathIcon />
        <span className="capitalize">
          {t(`common:trackRubber.${simValueKey(trackState)}`, {
            defaultValue: trackState,
          })}
        </span>
      </div>
    </div>
  );
});
TrackStateItem.displayName = 'TrackStateItem';
