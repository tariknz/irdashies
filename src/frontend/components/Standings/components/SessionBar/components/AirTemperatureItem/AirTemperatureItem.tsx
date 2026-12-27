import { memo } from 'react';
import { ThermometerIcon } from '@phosphor-icons/react';
import { useSessionBarSnapshot } from '@irdashies/context';
import { useT } from '@irdashies/i18n';
import { formatTemperature } from '../../formatTemperature';
import { sessionBarItemWrapperClass } from '../../sessionBarItemWrapperClass';
import type { SessionBarItemProps } from '../../sessionBarItemTypes';

export const AirTemperatureItem = memo(
  ({ settings, standalone }: SessionBarItemProps) => {
    const t = useT('common');
    const airTempC = useSessionBarSnapshot()?.airTemp;
    const airTemp = formatTemperature(
      airTempC,
      settings?.airTemperature?.unit ?? 'Metric',
      t
    );

    return (
      <div className={sessionBarItemWrapperClass(standalone)}>
        <div className="flex justify-center gap-1 items-center">
          <ThermometerIcon />
          <span>{airTemp}</span>
        </div>
      </div>
    );
  }
);
AirTemperatureItem.displayName = 'AirTemperatureItem';
