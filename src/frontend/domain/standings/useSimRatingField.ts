import { useMemo } from 'react';
import {
  useSessionDrivers,
  useSessionLeagueHiddenDrivers,
  useStandingsSelector,
} from '@irdashies/context';
import type { SimRatingField } from './createStandings';

const NO_POSITIONS: readonly number[] = [];

const samePositions = (a: readonly number[], b: readonly number[]) =>
  a.length === b.length && a.every((value, index) => value === b[index]);

export const useSimRatingField = (): SimRatingField | undefined => {
  const drivers = useSessionDrivers();
  const hiddenDrivers = useSessionLeagueHiddenDrivers();
  const classPositions =
    useStandingsSelector(
      (snapshot): readonly number[] =>
        snapshot.carIdxSimClassPosition ?? NO_POSITIONS,
      { equality: samePositions }
    ) ?? NO_POSITIONS;
  return useMemo(() => {
    const leagueReclasses =
      (hiddenDrivers?.length ?? 0) > 0 ||
      (drivers ?? []).some(
        (driver) =>
          driver.SimCarClassID !== undefined &&
          driver.SimCarClassID !== driver.CarClassID
      );
    return leagueReclasses || classPositions.length > 0
      ? {
          drivers: [...(drivers ?? []), ...(hiddenDrivers ?? [])],
          classPositions,
        }
      : undefined;
  }, [drivers, hiddenDrivers, classPositions]);
};
