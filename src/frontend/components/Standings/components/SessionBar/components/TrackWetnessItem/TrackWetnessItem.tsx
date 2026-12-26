import { memo } from 'react';
import { WavesIcon } from '@phosphor-icons/react';
import { useSessionBarSnapshot } from '@irdashies/context';
import { useT } from '@irdashies/i18n';
import { sessionBarItemWrapperClass } from '../../sessionBarItemWrapperClass';
import type { SessionBarItemProps } from '../../sessionBarItemTypes';

/** By the simulator's wetness level; the first one is unknown. */
const WETNESS_KEYS = [
  undefined,
  'trackWetness.dry',
  'trackWetness.mostlyDry',
  'trackWetness.veryLightlyWet',
  'trackWetness.lightlyWet',
  'trackWetness.moderatelyWet',
  'trackWetness.veryWet',
  'trackWetness.extremelyWet',
];

export const TrackWetnessItem = memo(({ standalone }: SessionBarItemProps) => {
  const t = useT('common');
  const level = useSessionBarSnapshot()?.trackWetness ?? 0;
  const wetnessKey = WETNESS_KEYS[level];

  return (
    <div className={sessionBarItemWrapperClass(standalone)}>
      <div className="flex justify-center gap-1 items-center text-nowrap">
        <WavesIcon />
        <span>{wetnessKey && t(wetnessKey)}</span>
      </div>
    </div>
  );
});
TrackWetnessItem.displayName = 'TrackWetnessItem';
