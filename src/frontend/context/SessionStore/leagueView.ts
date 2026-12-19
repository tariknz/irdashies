import { create } from 'zustand';
import type {
  Driver,
  Incident,
  LapHistorySnapshot,
  PitStopRecord,
  PitStopsSnapshot,
  Session,
} from '@irdashies/types';
import { useSessionStore } from './SessionStore';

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

const sameEntries = <K, V>(
  a: ReadonlyMap<K, V>,
  b: ReadonlyMap<K, V>
): boolean => {
  if (a.size !== b.size) return false;
  for (const [key, value] of a) if (b.get(key) !== value) return false;
  return true;
};

const sameView = (a: LeagueView | undefined, b: LeagueView | undefined) => {
  if (a === b) return true;
  if (!a || !b || a.hidden.size !== b.hidden.size) return false;
  for (const carIdx of a.hidden) if (!b.hidden.has(carIdx)) return false;
  return (
    sameEntries(a.classOf, b.classOf) && sameEntries(a.nicknames, b.nicknames)
  );
};

interface LeagueViewState {
  view: LeagueView | undefined;
  eventKey: string | null;
}

export const useLeagueViewStore = create<LeagueViewState>(() => ({
  view: undefined,
  eventKey: null,
}));

let lastDriverInfo: Session['DriverInfo'] | undefined;

const followSession = (session: Session | null) => {
  if (!session) return;
  const info = session.DriverInfo;
  if (info === lastDriverInfo) return;
  lastDriverInfo = info;
  const eventKey = `${session.WeekendInfo?.SubSessionID ?? ''}:${session.WeekendInfo?.SessionID ?? ''}`;
  const current = useLeagueViewStore.getState();
  let next = leagueViewOf(info?.Drivers, info?.LeagueHiddenDrivers);
  if (next && current.view && current.eventKey === eventKey) {
    next = {
      ...next,
      nicknames: new Map([...current.view.nicknames, ...next.nicknames]),
    };
  }
  if (sameView(next, current.view)) next = current.view;
  if (next !== current.view || eventKey !== current.eventKey)
    useLeagueViewStore.setState({ view: next, eventKey });
};

useSessionStore.subscribe((state) => followSession(state.session));
followSession(useSessionStore.getState().session);

export const resetLeagueView = () => {
  lastDriverInfo = undefined;
  useLeagueViewStore.setState({ view: undefined, eventKey: null });
};

export const useLeagueView = (): LeagueView | undefined =>
  useLeagueViewStore((state) => state.view);

export const findSessionDriver = (
  info: Session['DriverInfo'] | undefined,
  carIdx: number | null | undefined
): Driver | undefined =>
  carIdx === null || carIdx === undefined
    ? undefined
    : (info?.Drivers?.find((driver) => driver.CarIdx === carIdx) ??
      info?.LeagueHiddenDrivers?.find((driver) => driver.CarIdx === carIdx));

/**
 * Ranks each crossing within its league class by race order at that moment:
 * more laps completed is ahead, and on the same lap whoever crossed first is
 * ahead. A car is ranked against every car of its class, including cars whose
 * crossing of that lap was not retained. Before its first retained crossing a
 * car is taken to have completed one lap fewer than that crossing records.
 */
export const leagueLapHistory = (
  snapshot: LapHistorySnapshot,
  view: LeagueView
): LapHistorySnapshot => {
  const positions = snapshot.position;
  if (!positions) return snapshot;
  const { capacity, carCount } = snapshot;
  const classPosition = snapshot.classPosition.slice();
  const crossings: {
    carIdx: number;
    slot: number;
    time: number;
    lap: number;
    position: number;
  }[] = [];
  const lapsDone = new Map<number, number>();
  const members = new Map<number, number[]>();
  for (let carIdx = 0; carIdx < carCount; carIdx += 1) {
    const count = Math.min(snapshot.count[carIdx] ?? 0, capacity);
    const start = snapshot.start[carIdx] ?? 0;
    const hidden = view.hidden.has(carIdx);
    const classId = view.classOf.get(carIdx);
    for (let index = 0; index < count; index += 1) {
      const slot = carIdx * capacity + ((start + index) % capacity);
      if (hidden) {
        classPosition[slot] = 0;
        continue;
      }
      if (classId === undefined || !(positions[slot] > 0)) continue;
      const lap = snapshot.lap[slot];
      if (!lapsDone.has(carIdx)) {
        lapsDone.set(carIdx, lap - 1);
        const list = members.get(classId) ?? [];
        list.push(carIdx);
        members.set(classId, list);
      }
      crossings.push({
        carIdx,
        slot,
        time: snapshot.sessionTime[slot],
        lap,
        position: positions[slot],
      });
    }
  }
  crossings.sort(
    (a, b) => a.time - b.time || a.position - b.position || a.carIdx - b.carIdx
  );
  for (const { carIdx, slot, lap } of crossings) {
    lapsDone.set(carIdx, lap);
    let ahead = 0;
    for (const other of members.get(view.classOf.get(carIdx) ?? -1) ?? []) {
      if (other !== carIdx && (lapsDone.get(other) ?? -Infinity) >= lap) {
        ahead += 1;
      }
    }
    classPosition[slot] = ahead + 1;
  }
  return { ...snapshot, classPosition };
};

const nickname = (view: LeagueView, name: string) =>
  view.nicknames.get(name) ?? name;

const pitStopPositions = (stop: PitStopRecord, view: LeagueView) => {
  const recordedForThisClass =
    stop.leagueClassId !== undefined &&
    stop.leagueClassId === view.classOf.get(stop.carIdx);
  const pairComplete =
    stop.leagueClassPositionIn !== undefined &&
    (stop.exitTime === null || stop.leagueClassPositionOut !== undefined);
  return recordedForThisClass && pairComplete
    ? {
        classPositionIn: stop.leagueClassPositionIn ?? stop.classPositionIn,
        classPositionOut: stop.leagueClassPositionOut ?? 0,
      }
    : {
        classPositionIn: stop.classPositionIn,
        classPositionOut: stop.classPositionOut,
      };
};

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
      ...pitStopPositions(stop, view),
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

export const leagueDriverName = (name: string) => {
  const view = useLeagueViewStore.getState().view;
  return view ? nickname(view, name) : name;
};

export const useLeagueDriverName = (name: string | undefined) => {
  const view = useLeagueView();
  return name && view ? nickname(view, name) : name;
};
