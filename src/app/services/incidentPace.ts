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
  // Keep the comparison local even on the coarser replay trace.
  const radius = Math.max(1, Math.round((20 * n) / length));
  const a = (centre + n - radius) % n;
  const b = (centre + radius) % n;
  const wrap = b < a;
  const distance =
    (lap.pointPos[b] - lap.pointPos[a] + (wrap ? 1 : 0)) * length;
  const elapsed =
    lap.times[b] - lap.times[a] + (wrap ? lap.finishTime - lap.startTime : 0);
  const speed = (distance * 3.6) / elapsed;
  return elapsed > 0 && distance > 0 && speed < 450 ? speed : 0;
}

export class IncidentPace {
  // A provisional pace needs two independent passes. Retain the lower
  // speed so one unusually fast sample cannot raise the crash threshold.
  private sections = new Map<
    number,
    { first: Int32Array; speed: Float32Array; confirmed: Uint8Array }
  >();
  private conditions = 0;

  reset() {
    this.sections.clear();
    this.update(undefined);
  }

  observe(
    car: number,
    classId: number,
    pct: number,
    length: number,
    wetness: number,
    speed: number
  ) {
    if (wetness !== this.conditions) {
      this.sections.clear();
      this.conditions = wetness;
    }
    if (
      classId <= 0 ||
      wetness <= 0 ||
      !(pct >= 0 && pct < 1) ||
      !(speed >= 60 && speed < 400) ||
      !(length > 0 && length <= 100000)
    )
      return;
    let section = this.sections.get(classId);
    if (!section) {
      const n = Math.ceil(length / 50);
      section = {
        first: new Int32Array(n).fill(-1),
        speed: new Float32Array(n),
        confirmed: new Uint8Array(n),
      };
      this.sections.set(classId, section);
    }
    const i = Math.floor(pct * section.speed.length);
    if (section.confirmed[i]) return;
    if (section.first[i] === -1) {
      section.first[i] = car;
      section.speed[i] = speed;
    } else if (section.first[i] !== car) {
      section.speed[i] = Math.min(section.speed[i], speed);
      section.confirmed[i] = 1;
    }
  }

  private provisional(classId: number, pct: number, wetness: number) {
    const section = this.sections.get(classId);
    if (!section || wetness !== this.conditions) return 0;
    const i = Math.floor(pct * section.speed.length);
    return section.confirmed[i] ? section.speed[i] : 0;
  }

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
    wetness: number,
    allowProvisional = true
  ) {
    return (
      localSpeed(this.personal.get(car), pct, length, wetness) ||
      (wetness > 1
        ? localSpeed(this.wet.get(classId), pct, length, wetness)
        : localSpeed(this.classes.get(classId), pct, length, wetness)) ||
      (allowProvisional ? this.provisional(classId, pct, wetness) : 0)
    );
  }
}
