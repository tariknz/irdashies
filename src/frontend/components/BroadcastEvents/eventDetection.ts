import { GlobalFlags, IncidentType, type Incident } from '@irdashies/types';
import type { Standings } from '@irdashies/domain';
import { formatTime } from '@irdashies/utils/time';

export type EventKind =
  | 'crash'
  | 'offTrack'
  | 'slowdown'
  | 'blackFlag'
  | 'yellow'
  | 'caution'
  | 'fastestLap'
  | 'pitStop'
  | 'meatball'
  | 'disqualified'
  | 'finalLap'
  | 'checkered';

export interface BroadcastEvent {
  id: string;
  kind: EventKind;
  carIdx?: number;
  carNumber?: string;
  driverName?: string;
  lap?: number;
  /** A fastest lap's time, as shown. */
  lapTime?: string;
  /** How long the car was in the pit lane. */
  pitLaneSeconds?: number;
}

const INCIDENT_KINDS: Partial<Record<IncidentType, EventKind>> = {
  [IncidentType.Crash]: 'crash',
  [IncidentType.OffTrack]: 'offTrack',
  [IncidentType.Slowdown]: 'slowdown',
  [IncidentType.BlackFlag]: 'blackFlag',
};

/** Pit entry misses are left to the Gantry; viewers don't need them. */
export const eventFromIncident = (
  incident: Incident
): BroadcastEvent | undefined => {
  const kind = INCIDENT_KINDS[incident.type];
  if (!kind) return undefined;
  return {
    id: incident.id,
    kind,
    carIdx: incident.carIdx,
    carNumber: incident.carNumber,
    driverName: incident.driverName,
    lap: incident.lapNum,
  };
};

const CAUTION = GlobalFlags.Caution | GlobalFlags.CautionWaving;
const YELLOW = GlobalFlags.Yellow | GlobalFlags.YellowWaving;

/** A flag that has just come out, comparing two SessionFlags readings. */
export const flagKind = (prev: number, next: number): EventKind | undefined => {
  const out = (bits: number) => !!(next & bits) && !(prev & bits);
  if (out(GlobalFlags.Checkered)) return 'checkered';
  if (out(GlobalFlags.White)) return 'finalLap';
  if (out(CAUTION)) return 'caution';
  if (next & YELLOW && !(prev & (YELLOW | CAUTION))) return 'yellow';
  return undefined;
};

/** What the car tracker remembers between standings updates. */
interface CarTracker {
  cars: Map<
    number,
    { onPitRoad: boolean; repair: boolean; dnf: boolean; pitSince?: number }
  >;
  /** Best lap so far in each class, in seconds. */
  classBest: Map<number, number>;
}

export const emptyCarTracker = (): CarTracker => ({
  cars: new Map(),
  classBest: new Map(),
});

export const withClassBestOf = (
  tracker: CarTracker,
  standings: readonly Standings[]
): CarTracker => {
  const classBest = new Map<number, number>();
  for (const s of standings) {
    if (!(s.fastestTime > 0)) continue;
    const best = classBest.get(s.carClass.id);
    if (best === undefined || s.fastestTime < best) {
      classBest.set(s.carClass.id, s.fastestTime);
    }
  }
  return { cars: tracker.cars, classBest };
};

/**
 * Events from comparing two standings updates: a new class fastest lap, a
 * finished pit stop (with its pit lane time), a meatball or a disqualification.
 * The first update only sets the baseline, so opening the overlay mid-race
 * does not replay the whole field.
 */
export const carEvents = (
  tracker: CarTracker,
  standings: readonly Standings[],
  now: number
): { tracker: CarTracker; events: BroadcastEvent[] } => {
  const primed = tracker.cars.size > 0;
  const next = emptyCarTracker();
  next.classBest = new Map(tracker.classBest);
  const events: BroadcastEvent[] = [];
  const event = (
    s: Standings,
    kind: EventKind,
    detail?: Pick<BroadcastEvent, 'lapTime' | 'pitLaneSeconds'>
  ) =>
    events.push({
      id: `${kind}-${s.carIdx}-${now}`,
      kind,
      carIdx: s.carIdx,
      lap: s.lap,
      ...detail,
    });

  for (const s of standings) {
    const was = tracker.cars.get(s.carIdx);
    const disqualified =
      s.finishState === 'DQ' || (s.dnf && s.finishState !== 'DNF');
    let pitSince = s.onPitRoad ? was?.pitSince : undefined;
    if (was) {
      if (s.onPitRoad && !was.onPitRoad) pitSince = now;
      if (!s.onPitRoad && was.onPitRoad && was.pitSince !== undefined) {
        event(s, 'pitStop', { pitLaneSeconds: (now - was.pitSince) / 1000 });
      }
      if (s.repair && !was.repair) event(s, 'meatball');
      if (disqualified && !was.dnf) event(s, 'disqualified');
    }
    next.cars.set(s.carIdx, {
      onPitRoad: s.onPitRoad,
      repair: s.repair,
      dnf: disqualified,
      pitSince,
    });

    const best = next.classBest.get(s.carClass.id);
    if (s.fastestTime > 0 && (best === undefined || s.fastestTime < best)) {
      next.classBest.set(s.carClass.id, s.fastestTime);
      // The first lap of a class is everyone's fastest; that is not news.
      if (primed && best !== undefined) {
        event(s, 'fastestLap', { lapTime: formatTime(s.fastestTime, 'full') });
      }
    }
  }
  return { tracker: next, events };
};
