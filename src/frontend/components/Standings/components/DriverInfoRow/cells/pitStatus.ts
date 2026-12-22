import type { LmuFinishState } from '@irdashies/types';

/** What the PIT column knows about one car. */
export interface PitStatusInput {
  onPitRoad?: boolean;
  carTrackSurface?: number;
  prevCarTrackSurface?: number;
  lastPitLap?: number;
  lastLap?: number;
  currentSessionType?: string;
  /** Already resolved by `pitColumnShowsDnf`. */
  dnf?: boolean;
  pitRequested?: boolean;
  pitExitAfterSF?: boolean;
}

/**
 * The badges the PIT column draws for one car. Shared by the cell and by the
 * reactive column check, so the column never hides a badge the cell would
 * draw.
 */
export const pitStatusBadges = ({
  onPitRoad,
  carTrackSurface,
  prevCarTrackSurface,
  lastPitLap,
  lastLap,
  currentSessionType,
  dnf,
  pitRequested,
  pitExitAfterSF,
}: PitStatusInput) => {
  const tow =
    carTrackSurface == 1 &&
    prevCarTrackSurface != undefined &&
    prevCarTrackSurface !== 2 &&
    currentSessionType == 'Race' &&
    !!lastLap;
  const pit =
    !!onPitRoad &&
    (carTrackSurface == 2 ||
      (carTrackSurface === 1 && prevCarTrackSurface == 2) ||
      prevCarTrackSurface == undefined ||
      currentSessionType != 'Race');
  const lastPit =
    !onPitRoad && !!lastPitLap && lastPitLap > 1 && carTrackSurface != -1;
  const out =
    !onPitRoad &&
    !!lastPitLap &&
    (lastPitLap == lastLap ||
      (!!pitExitAfterSF && lastPitLap + 1 == lastLap)) &&
    carTrackSurface != -1;
  return { dnf: !!dnf, tow, pit, pitRequested: !!pitRequested, out, lastPit };
};

/** Whether the PIT column draws anything for this car. */
export const hasPitStatus = (input: PitStatusInput) => {
  const b = pitStatusBadges(input);
  // A pit request is shown until the car is in the pits.
  return (
    b.dnf || b.tow || b.pit || (b.pitRequested && !b.pit) || b.out || b.lastPit
  );
};

export interface PitColumnDnfInput {
  dnf?: boolean;
  finishState?: LmuFinishState;
  displayOrder?: string[];
  driverName?: { enabled?: boolean; showStatusBadges?: boolean };
}

/**
 * Whether the PIT column shows DNF. LMU's DQ also raises Disqualify, so the
 * pit column would repeat as DNF what the name cell already writes out -- but
 * only there: with the name cell's badges off or the column hidden, the pit
 * column is the only sign. An LMU retirement raises no flag at all, so the
 * pit column takes it from the finish status, or it would show nowhere.
 */
export const pitColumnShowsDnf = ({
  dnf,
  finishState,
  displayOrder,
  driverName,
}: PitColumnDnfInput) => {
  const nameShowsRetirement =
    (finishState === 'DNF' || finishState === 'DQ') &&
    (displayOrder ? displayOrder.includes('driverName') : true) &&
    (driverName?.enabled ?? true) &&
    (driverName?.showStatusBadges ?? true);
  return (!!dnf || finishState === 'DNF') && !nameShowsRetirement;
};
