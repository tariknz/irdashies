import { useEffect, useMemo, useState } from 'react';
import {
  leaguePitStops,
  useLeagueView,
  useReplayContextSnapshot,
  useTrackStateSelector,
  trackStateSelectors,
  usePitStopsSnapshot,
  useSessionDrivers,
} from '@irdashies/context';
import {
  buildPitStopRows,
  summarisePitTeams,
  type PitCar,
  type PitStopRow,
  type PitTeamSummary,
} from '@irdashies/domain';
import {
  type PitStopsSnapshot,
  sanitizeGantryPitStops,
} from '@irdashies/types';
import { useGantrySessionData } from '../../hooks/useGantrySessionData';
import { useGantrySettings } from '../../hooks/useGantrySettings';
import { useHeld } from '../../hooks/useGantrySessionHold';
import { demoable } from '@irdashies/frontend/widgetDemo/demoable';

export interface PitClass {
  id: string;
  name: string;
  color: number;
}

export interface PitStopData {
  rows: PitStopRow[];
  summaries: PitTeamSummary[];
  classes: PitClass[];
  playerCarIdx: number | null;
  /** The player's class, or the first class. */
  defaultClassId: string | null;
  /** performance.now() when this data arrived; ages stops in progress. */
  receivedAt: number;
  /** The session the stops were recorded in. */
  sessionNum: number | null;
  /** The session clock is standing still, so stops in progress do not age. */
  clockStopped?: boolean;
}

const isEmptyRoster = (drivers: readonly unknown[] | undefined) =>
  !drivers || drivers.length === 0;

/** Stops, the cars that made them and the team summary, for the Pit Stops tab. */
const useLivePitStopData = (): PitStopData => {
  const live = usePitStopsSnapshot();
  const { mode, version, provenance, subSessionId } =
    useReplayContextSnapshot();
  const sessionNum = useTrackStateSelector(trackStateSelectors.sessionNum);
  const [archive, setArchive] = useState<PitStopsSnapshot | null>(null);
  const replay = mode === 'replayFile';
  useEffect(() => {
    if (
      !replay ||
      sessionNum == null ||
      sessionNum < 0 ||
      !(provenance === 'archived' || provenance === 'reconstructed')
    )
      return;
    let cancelled = false;
    window.replayRebuildBridge
      ?.getStops(version, sessionNum)
      .then((data) => {
        if (!cancelled) setArchive(data);
      })
      .catch(() => {
        if (!cancelled) setArchive(null);
      });
    return () => {
      cancelled = true;
    };
  }, [replay, version, sessionNum, provenance]);
  const view = useLeagueView();
  const selectedArchive =
    replay &&
    archive?.version === version &&
    archive.subSessionId === Number(subSessionId) &&
    archive.sessionNum === sessionNum
      ? archive
      : null;
  const replaySnapshot = useMemo(
    () =>
      selectedArchive && view
        ? leaguePitStops(selectedArchive, view)
        : selectedArchive,
    [selectedArchive, view]
  );
  const snapshot = replay ? replaySnapshot : live;
  const { standingsByClass, excludedCars } = useGantrySessionData();
  const roster = useHeld(useSessionDrivers(), isEmptyRoster);
  const settings = useGantrySettings();
  const profiles = useMemo(
    () => sanitizeGantryPitStops(settings?.pitStops).profiles,
    [settings?.pitStops]
  );

  const { cars, classes, playerCarIdx } = useMemo(() => {
    const carPaths = new Map<number, { carPath: string; teamName: string }>();
    for (const driver of roster ?? []) {
      carPaths.set(driver.CarIdx, {
        carPath: driver.CarPath ?? '',
        teamName: driver.TeamName ?? '',
      });
    }
    const cars = new Map<number, PitCar>();
    const classes: PitClass[] = [];
    let playerCarIdx: number | null = null;
    for (const [classId, drivers] of standingsByClass) {
      const first = drivers[0];
      if (first)
        classes.push({
          id: classId,
          name: first.carClass.name,
          color: first.carClass.color,
        });
      for (const standing of drivers) {
        const sessionCar = carPaths.get(standing.carIdx);
        if (standing.isPlayer) playerCarIdx = standing.carIdx;
        cars.set(standing.carIdx, {
          carIdx: standing.carIdx,
          carNumber: standing.driver.carNum,
          teamName:
            standing.driver.teamName ||
            sessionCar?.teamName ||
            standing.driver.name,
          classId: standing.carClass.id,
          className: standing.carClass.name,
          classColor: standing.carClass.color,
          carPath: sessionCar?.carPath ?? '',
          lap: standing.lap ?? 0,
          classPosition: standing.classPosition ?? 0,
          isPlayer: standing.isPlayer,
        });
      }
    }
    return { cars, classes, playerCarIdx };
  }, [standingsByClass, roster]);

  // Stamped once per snapshot: a standings update must not restart timers.
  const [stamp, setStamp] = useState(() => ({
    snapshot,
    at: performance.now(),
  }));
  let receivedAt = stamp.at;
  if (stamp.snapshot !== snapshot) {
    receivedAt = performance.now();
    setStamp({ snapshot, at: receivedAt });
  }

  return useMemo(() => {
    const excludedCarIdxs = new Set(excludedCars.map((car) => car.carIdx));
    const rows = snapshot
      ? buildPitStopRows(
          excludedCarIdxs.size > 0
            ? {
                stops: snapshot.stops.filter(
                  (stop) => !excludedCarIdxs.has(stop.carIdx)
                ),
              }
            : snapshot,
          cars,
          profiles,
          snapshot.sessionTime
        )
      : [];
    const playerClass =
      playerCarIdx !== null ? cars.get(playerCarIdx)?.classId : undefined;
    return {
      rows,
      summaries: summarisePitTeams(rows, cars, playerCarIdx),
      classes,
      playerCarIdx,
      defaultClassId:
        playerClass !== undefined
          ? String(playerClass)
          : (classes[0]?.id ?? null),
      receivedAt,
      sessionNum: snapshot?.sessionNum ?? null,
      clockStopped: snapshot?.clockStopped,
    };
  }, [
    snapshot,
    excludedCars,
    cars,
    classes,
    playerCarIdx,
    profiles,
    receivedAt,
  ]);
};

export const usePitStopData = demoable(useLivePitStopData);
