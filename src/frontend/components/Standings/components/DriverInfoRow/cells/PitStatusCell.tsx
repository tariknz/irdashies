import { memo } from 'react';
import type { Translate } from '@irdashies/i18n';
import { DriverStatusBadges } from './DriverStatusBadges';
import { pitStatusBadges } from './pitStatus';

interface PitStatusCellProps {
  /** The row's texts, so that no cell reads the language on its own. */
  t: Translate;
  onPitRoad?: boolean;
  carTrackSurface?: number;
  prevCarTrackSurface?: number;
  lap?: number;
  lastPitLap?: number;
  lastLap?: number;
  currentSessionType?: string;
  dnf?: boolean;
  pitRequested?: boolean;
  pitStopDuration?: number | null;
  showPitTime?: boolean;
  pitLapDisplayMode?: string;
  /**
   * True when the pit lane exit is in the last 15% of the lap, meaning the
   * start/finish line is reached very shortly after exiting pits. When true,
   * OUT persists for one extra lap count so it remains visible for a full lap.
   */
  pitExitAfterSF?: boolean;
  isMinimal?: boolean;
  compactMode?: string;
}

export const PitStatusCell = memo(
  ({
    t,
    onPitRoad,
    carTrackSurface,
    prevCarTrackSurface,
    lap,
    lastPitLap,
    lastLap,
    currentSessionType,
    dnf,
    pitRequested,
    pitStopDuration,
    showPitTime = false,
    pitLapDisplayMode,
    pitExitAfterSF,
    isMinimal,
    compactMode,
  }: PitStatusCellProps) => {
    const widthClass = showPitTime ? 'w-[7rem]' : 'w-[4.5rem]';
    const pxClass = compactMode === 'ultra' ? '' : 'px-1';
    const { tow, pit, lastPit, out } = pitStatusBadges({
      onPitRoad,
      carTrackSurface,
      prevCarTrackSurface,
      lastPitLap,
      lastLap,
      currentSessionType,
      pitExitAfterSF,
    });

    return (
      <td
        data-column="pitStatus"
        className={`${widthClass} ${pxClass} text-center align-middle whitespace-nowrap`}
      >
        <DriverStatusBadges
          t={t}
          dnf={dnf}
          tow={tow}
          pit={pit}
          pitRequested={pitRequested}
          out={out}
          lap={lap}
          lastPit={lastPit}
          lastPitLap={lastPitLap}
          pitStopDuration={pitStopDuration}
          showPitTime={showPitTime}
          pitLapDisplayMode={pitLapDisplayMode}
          pitExitAfterSF={pitExitAfterSF}
          isMinimal={isMinimal}
        />
      </td>
    );
  }
);

PitStatusCell.displayName = 'PitStatusCell';
