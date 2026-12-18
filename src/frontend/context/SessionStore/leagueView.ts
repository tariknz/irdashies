import { useMemo } from 'react';
import type {
  Driver,
  Incident,
  LapHistorySnapshot,
  PitStopsSnapshot,
} from '@irdashies/types';
import {
  useSessionDrivers,
  useSessionLeagueHiddenDrivers,
} from './SessionStore';

export interface LeagueView {
  classOf: ReadonlyMap<number, number>;
  hidden: ReadonlySet<number>;
  nicknames: ReadonlyMap<string, string>;
}

export const leagueViewOf = (
  drivers: readonly Driver[] | undefined,
  hiddenDrivers: readonly Driver[] | undefined
): LeagueView | undefined => {
  const leagued = (drivers ?? []).some(
    (driver) =>
      driver.SimCarClassID !== undefined || driver.SimUserName !== undefined
  );
  if (!leagued && !hiddenDrivers?.length) return undefined;
  const classOf = new Map<number, number>();
  const nicknames = new Map<string, string>();
  for (const driver of drivers ?? []) {
    if (driver.CarIsPaceCar || driver.IsSpectator) continue;
    classOf.set(driver.CarIdx, driver.CarClassID);
    if (driver.SimUserName && driver.SimUserName !== driver.UserName)
      nicknames.set(driver.SimUserName, driver.UserName);
  }
  return {
    classOf,
    hidden: new Set((hiddenDrivers ?? []).map((driver) => driver.CarIdx)),
    nicknames,
  };
};

export const useLeagueView = (): LeagueView | undefined => {
  const drivers = useSessionDrivers();
  const hiddenDrivers = useSessionLeagueHiddenDrivers();
  return useMemo(
    () => leagueViewOf(drivers, hiddenDrivers),
    [drivers, hiddenDrivers]
  );
};

export const leagueLapHistory = (
  snapshot: LapHistorySnapshot,
  view: LeagueView
): LapHistorySnapshot => {
  const positions = snapshot.position;
  if (!positions) return snapshot;
  const { capacity, carCount } = snapshot;
  const classPosition = snapshot.classPosition.slice();
  const byLap = new Map<number, number[]>();
  for (let carIdx = 0; carIdx < carCount; carIdx += 1) {
    const count = Math.min(snapshot.count[carIdx] ?? 0, capacity);
    const start = snapshot.start[carIdx] ?? 0;
    const hidden = view.hidden.has(carIdx);
    const shown = view.classOf.has(carIdx);
    for (let index = 0; index < count; index += 1) {
      const slot = carIdx * capacity + ((start + index) % capacity);
      if (hidden) {
        classPosition[slot] = 0;
        continue;
      }
      if (!shown || !(positions[slot] > 0)) continue;
      const lap = snapshot.lap[slot];
      let slots = byLap.get(lap);
      if (!slots) {
        slots = [];
        byLap.set(lap, slots);
      }
      slots.push(slot);
    }
  }
  const counts = new Map<number, number>();
  for (const slots of byLap.values()) {
    slots.sort((a, b) => positions[a] - positions[b]);
    counts.clear();
    for (const slot of slots) {
      const classId = view.classOf.get(Math.floor(slot / capacity)) ?? -1;
      const rank = (counts.get(classId) ?? 0) + 1;
      counts.set(classId, rank);
      classPosition[slot] = rank;
    }
  }
  return { ...snapshot, classPosition };
};

const nickname = (view: LeagueView, name: string) =>
  view.nicknames.get(name) ?? name;

export const leaguePitStops = (
  snapshot: PitStopsSnapshot,
  view: LeagueView
): PitStopsSnapshot => ({
  ...snapshot,
  stops: snapshot.stops
    .filter((stop) => !view.hidden.has(stop.carIdx))
    .map((stop) => ({
      ...stop,
      driverNameIn: nickname(view, stop.driverNameIn),
      driverNameOut: nickname(view, stop.driverNameOut),
      classPositionIn: stop.leagueClassPositionIn ?? stop.classPositionIn,
      classPositionOut: stop.leagueClassPositionOut ?? stop.classPositionOut,
    })),
});

export const leagueIncidents = (
  incidents: readonly Incident[],
  view: LeagueView
): Incident[] =>
  incidents
    .filter((incident) => !view.hidden.has(incident.carIdx))
    .map((incident) => {
      const driverName = nickname(view, incident.driverName);
      return driverName === incident.driverName
        ? incident
        : { ...incident, driverName };
    });

export const leagueDriverName = (
  drivers: readonly Driver[] | undefined,
  name: string
) => drivers?.find((driver) => driver.SimUserName === name)?.UserName ?? name;
