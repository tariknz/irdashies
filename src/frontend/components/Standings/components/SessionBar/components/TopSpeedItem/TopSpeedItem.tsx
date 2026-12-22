import { memo } from 'react';
import { GaugeIcon } from '@phosphor-icons/react';
import { useSessionBarSnapshot } from '@irdashies/context';
import { useT } from '@irdashies/i18n';
import { resolveSpeedUnit, speedFromMs } from '@irdashies/utils/units';
import { sessionBarItemWrapperClass } from '../../sessionBarItemWrapperClass';
import type { SessionBarItemProps } from '../../sessionBarItemTypes';

export const TopSpeedItem = memo(({ standalone }: SessionBarItemProps) => {
  const t = useT('common');
  const {
    displayUnits,
    lastLapTopSpeed: lastLapTopSpeedMs,
    sessionBestTopSpeed: sessionBestTopSpeedMs,
  } = useSessionBarSnapshot() ?? {
    displayUnits: 0,
    lastLapTopSpeed: null,
    sessionBestTopSpeed: null,
  };

  const unit = resolveSpeedUnit('auto', displayUnits);
  const last =
    lastLapTopSpeedMs !== null
      ? t(
          unit === 'mph' ? 'measure.milesPerHour' : 'measure.kilometresPerHour',
          { value: speedFromMs(lastLapTopSpeedMs, unit).toFixed(0) }
        )
      : '—';
  const best =
    sessionBestTopSpeedMs !== null
      ? speedFromMs(sessionBestTopSpeedMs, unit).toFixed(0)
      : null;

  return (
    <div className={sessionBarItemWrapperClass(standalone)}>
      <div className="flex justify-center gap-1 items-center tabular-nums">
        <GaugeIcon />
        <span>{last}</span>
        {best && <span className="text-green-400">({best})</span>}
      </div>
    </div>
  );
});
TopSpeedItem.displayName = 'TopSpeedItem';
