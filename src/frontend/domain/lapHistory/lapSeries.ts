import type { LapHistorySnapshot } from '@irdashies/types';
import { readCrossings } from './readCrossings';
import type { LapCrossing, LapPoint } from './types';

/**
 * Crossings arrive oldest first. A rolling start can record both pacing and
 * green as lap zero. Omit that ambiguous lap even if the other car has only
 * one crossing, since it may still be pacing. After a reset, keep the first
 * completion of each lap and resume plotting when the car advances again.
 */
function* graphCrossings(crossings: readonly LapCrossing[]) {
  const repeatedStart = crossings[0]?.lap === 0 && crossings[1]?.lap === 0;
  let lastLap = repeatedStart ? 0 : -1;
  for (const crossing of crossings) {
    if (crossing.lap <= lastLap) continue;
    lastLap = crossing.lap;
    yield crossing;
  }
}

/**
 * Project the leader's first plotted crossing back to lap zero. A leader
 * running at reference pace then sits flat at zero.
 */
export const traceOrigin = (
  leaderCrossings: readonly LapCrossing[],
  referenceLapSeconds: number
): number => {
  const first = graphCrossings(leaderCrossings).next().value;
  if (!first || !(referenceLapSeconds > 0)) return 0;
  return first.sessionTime - first.lap * referenceLapSeconds;
};

/**
 * Race trace: value = lap * referenceLapSeconds - elapsed. Higher is better.
 *
 * Every car shares one formula with no per-car term, so the difference between
 * two traces is exactly their real time difference. Pass an `originSeconds`
 * from `traceOrigin` to put the whole chart on a readable scale.
 */
export const raceTrace = (
  crossings: readonly LapCrossing[],
  referenceLapSeconds: number,
  originSeconds = 0,
  fromLap = Number.NEGATIVE_INFINITY
): LapPoint[] => {
  if (crossings.length === 0 || !(referenceLapSeconds > 0)) return [];

  const points: LapPoint[] = [];
  for (const crossing of graphCrossings(crossings)) {
    if (crossing.lap < fromLap) continue;
    points.push({
      lap: crossing.lap,
      value:
        crossing.lap * referenceLapSeconds -
        (crossing.sessionTime - originSeconds),
    });
  }
  return points;
};

/**
 * Where a race trace should start, and the time origin that puts the class
 * leader at zero there.
 *
 * Use the first retained completed lap so the cost of a standing or rolling
 * start stays out of the baseline. A partial history may already start on a
 * racing lap. A lone start-line crossing is a provisional anchor.
 */
export const traceAnchor = (
  leaderCrossings: readonly LapCrossing[],
  referenceLapSeconds: number
): { originSeconds: number; fromLap: number } | undefined => {
  const anchor =
    leaderCrossings.length === 1
      ? leaderCrossings[0]
      : leaderCrossings.find((crossing) => crossing.lap > 0);
  if (!anchor || !(referenceLapSeconds > 0)) return undefined;
  return {
    originSeconds: anchor.sessionTime - anchor.lap * referenceLapSeconds,
    fromLap: anchor.lap,
  };
};

/**
 * True gap to the class leader at equal lap count, in seconds.
 * SIGNED: negative means ahead of the nominal leader. Never Math.abs'd.
 * Only emits points for laps with an unambiguous crossing for both cars.
 */
export const gapToClassLeader = (
  crossings: readonly LapCrossing[],
  leaderCrossings: readonly LapCrossing[]
): LapPoint[] => {
  if (crossings.length === 0 || leaderCrossings.length === 0) return [];

  const leaderTimeByLap = new Map<number, number>();
  for (const crossing of graphCrossings(leaderCrossings)) {
    leaderTimeByLap.set(crossing.lap, crossing.sessionTime);
  }

  const points: LapPoint[] = [];
  for (const crossing of graphCrossings(crossings)) {
    const leaderTime = leaderTimeByLap.get(crossing.lap);
    if (leaderTime === undefined) continue;
    points.push({
      lap: crossing.lap,
      value: crossing.sessionTime - leaderTime,
    });
  }

  return points;
};

/**
 * Gap over the line: seconds from `refCarIdx` crossing the start/finish line to
 * `carIdx`'s latest crossing. Pairs crossings by time, not lap number, so it is
 * the physical gap a relative shows - a car a lap up or down, or any car in
 * practice, reads its on-track gap rather than a whole-lap difference.
 *
 * Null when there is no such pair, when the paired crossing is older than the
 * reference car's previous lap (stale, e.g. a car that was towed), or when the
 * gap exceeds half a lap (the car is closer the other way round).
 */
export const lastLineGap = (
  snapshot: LapHistorySnapshot | undefined,
  carIdx: number,
  refCarIdx: number
): number | null => {
  if (!snapshot) return null;
  const crossings = readCrossings(snapshot, carIdx);
  const refCrossings = readCrossings(snapshot, refCarIdx);
  const last = crossings.at(-1);
  if (!last) return null;

  const refIndex = refCrossings.findLastIndex(
    (crossing) => crossing.sessionTime <= last.sessionTime
  );
  if (refIndex < 0 || refIndex < refCrossings.length - 2) return null;

  const gap = last.sessionTime - refCrossings[refIndex].sessionTime;
  const previous = crossings.at(-2);
  const lapTime = previous ? last.sessionTime - previous.sessionTime : Infinity;
  return gap < lapTime / 2 ? gap : null;
};

interface RankedCrossing {
  carIdx: number;
  sessionTime: number;
  nextClassPosition: number;
}

/**
 * Position at the end of each lap for a whole field, derived from crossing times.
 *
 * `CarIdxClassPosition` alone is unreliable: iRacing leaves it at 0 for most
 * crossings — 81% of them in a measured 20-lap race, and every crossing after
 * lap 6 — which truncated the chart at the last lap it happened to populate.
 * `lap` and `sessionTime` are always recorded, so rank on those instead.
 *
 * Lapped cars follow the same rule as everyone else: if another car
 * completed the same lap earlier it is ahead, whether it is on this lap or
 * several ahead. Cars that never completed a lap simply have no point for it.
 * Same-tick crossings use car index until the next lap provides a consistent
 * order for the entire tie.
 *
 * Pass one class's crossings to get class position; pass the field to get
 * overall position.
 */
export const positionsByLap = (
  crossingsByCar: ReadonlyMap<number, readonly LapCrossing[]>
): Map<number, LapPoint[]> => {
  const byLap = new Map<number, RankedCrossing[]>();

  for (const [carIdx, crossings] of crossingsByCar) {
    const earliest = new Map<number, LapCrossing>();
    for (const crossing of crossings) {
      if (!(crossing.sessionTime > 0)) continue;
      const seen = earliest.get(crossing.lap);
      // A lap can be recorded twice (a tow or reset re-baselines the car).
      // The first crossing is the one that decides track order.
      if (seen === undefined || crossing.sessionTime < seen.sessionTime) {
        earliest.set(crossing.lap, crossing);
      }
    }
    for (const [lap, { sessionTime }] of earliest) {
      // Scoring can still show the previous lap at the line. The next
      // crossing often carries the settled position for this lap.
      const next = earliest.get(lap + 1);
      const entry = {
        carIdx,
        sessionTime,
        nextClassPosition:
          next && next.sessionTime > sessionTime ? next.classPosition : 0,
      };
      const entries = byLap.get(lap);
      if (entries) entries.push(entry);
      else byLap.set(lap, [entry]);
    }
  }

  const points = new Map<number, LapPoint[]>();
  for (const [lap, entries] of byLap) {
    entries.sort(
      (a, b) => a.sessionTime - b.sessionTime || a.carIdx - b.carIdx
    );
    let start = 0;
    while (start < entries.length) {
      let end = start + 1;
      while (
        end < entries.length &&
        entries[end].sessionTime === entries[start].sessionTime
      ) {
        end++;
      }
      if (end - start > 1) {
        // Only accept a complete permutation of the tied places. Mixing
        // partial position hints with car index pairwise can create cycles.
        const tied = entries
          .slice(start, end)
          .sort((a, b) => a.nextClassPosition - b.nextClassPosition);
        if (
          tied.every((entry, i) => entry.nextClassPosition === start + i + 1)
        ) {
          entries.splice(start, tied.length, ...tied);
        }
      }
      start = end;
    }
    entries.forEach((entry, index) => {
      const existing = points.get(entry.carIdx);
      const point = { lap, value: index + 1 };
      if (existing) existing.push(point);
      else points.set(entry.carIdx, [point]);
    });
  }

  // The map is filled lap-group by lap-group, so each car's points arrive out
  // of order. Everything downstream assumes lap-ordered points.
  for (const carPoints of points.values()) {
    carPoints.sort((a, b) => a.lap - b.lap);
  }

  return points;
};
