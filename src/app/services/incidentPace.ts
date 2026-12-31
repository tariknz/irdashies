import type { ReferenceLap, ReferenceLapsSnapshot } from '@irdashies/types';

// Read a short section of the existing timing trace. Using the actual sampled
// positions avoids assuming equal spacing when telemetry ticks skip metres.
function localSpeed(
  lap: ReferenceLap | undefined,
  pct: number,
  length: number,
  wetness: number
) {
  if (
    !lap ||
    !lap.isCleanLap ||
    !(pct >= 0 && pct < 1) ||
    wetness <= 0 ||
    // Older caches carry no weather metadata. Never use those in the wet.
    (lap.trackWetness ?? 1) !== wetness
  )
    return 0;
  const n = lap.pointsCount;
  if (n < 5) return 0;
  const centre = Math.floor(pct * n);
  const a = (centre + n - 2) % n;
  const b = (centre + 2) % n;
  const wrap = b < a;
  const distance =
    (lap.pointPos[b] - lap.pointPos[a] + (wrap ? 1 : 0)) * length;
  const elapsed =
    lap.times[b] - lap.times[a] + (wrap ? lap.finishTime - lap.startTime : 0);
  const speed = (distance * 3.6) / elapsed;
  return elapsed > 0 && distance > 0 && speed < 450 ? speed : 0;
}

export class IncidentPace {
  private source?: ReferenceLapsSnapshot;
  private personal = new Map<number, ReferenceLap>();
  private wet = new Map<number, ReferenceLap>();
  private classes = new Map<number, ReferenceLap>();

  update(snapshot?: ReferenceLapsSnapshot) {
    if (snapshot === this.source) return;
    this.source = snapshot;
    this.personal = new Map(snapshot?.bestLaps);
    this.wet = new Map(snapshot?.wetClassLaps);
    this.classes = new Map(snapshot?.persistedLaps);
  }

  speed(
    car: number,
    classId: number,
    pct: number,
    length: number,
    wetness: number
  ) {
    return (
      localSpeed(this.personal.get(car), pct, length, wetness) ||
      (wetness > 1
        ? localSpeed(this.wet.get(classId), pct, length, wetness)
        : localSpeed(this.classes.get(classId), pct, length, wetness))
    );
  }
}
