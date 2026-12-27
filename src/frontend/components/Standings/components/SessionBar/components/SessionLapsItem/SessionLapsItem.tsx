import { memo } from 'react';
import { useSessionLapsTiming } from '@irdashies/context';
import { useT } from '@irdashies/i18n';
import { SessionState } from '@irdashies/types';
import { formatLapTotal } from '../../formatLapTotal';
import { sessionBarItemWrapperClass } from '../../sessionBarItemWrapperClass';
import type { SessionBarItemProps } from '../../sessionBarItemTypes';

export const SessionLapsItem = memo(
  ({ settings, standalone }: SessionBarItemProps) => {
    const t = useT('widgets/standings');
    const {
      sessionType: session,
      currentLap,
      totalLaps,
      state,
      totalRaceLaps,
      isFixedLapRace,
    } = useSessionLapsTiming();

    const lapDisplay = Math.max(currentLap, 0);
    const lapsTotal = totalRaceLaps > 0 ? totalRaceLaps : totalLaps;
    const lapsMode = settings?.sessionLaps?.mode ?? 'Elapsed';
    // Round up the total if the current lap has exceeded it
    const overrun = lapDisplay > lapsTotal && session === 'Race';
    const effectiveTotal = overrun ? lapDisplay : lapsTotal;
    const lapValue =
      lapsMode === 'Remaining'
        ? Math.min(
            Math.max(Math.ceil(effectiveTotal) - lapDisplay + 1, 0),
            Math.ceil(effectiveTotal)
          )
        : lapDisplay;

    let total: string | undefined;
    if (state >= SessionState.Checkered && effectiveTotal > 0) {
      total = Math.ceil(effectiveTotal).toFixed(0);
    } else if (lapsTotal > 0) {
      if (isFixedLapRace) total = lapsTotal.toFixed(0);
      else if (overrun) total = effectiveTotal.toFixed(0);
      else total = formatLapTotal(lapsTotal);
    }
    const content =
      total === undefined
        ? t('common:lap.number.short', { lap: lapDisplay })
        : t('sessionBar.lapOfTotal.short', { lap: lapValue, total });

    return (
      <div className={sessionBarItemWrapperClass(standalone)}>
        <div className="flex justify-center">{content}</div>
      </div>
    );
  }
);
SessionLapsItem.displayName = 'SessionLapsItem';
