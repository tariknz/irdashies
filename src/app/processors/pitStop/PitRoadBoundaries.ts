import { TrackLocation } from '../../../types/irSdk/enums';

export interface RoadCrossing {
  pct: number;
  time: number;
}

/** Pair the outer surface changes with actual speed-line crossings.
 * A car that cuts across the apron and returns to the circuit is not a visit.
 * Only transitions allocate. The arrays have one slot per SDK car index.
 */
export class PitRoadBoundaries {
  private readonly approaches: (RoadCrossing | undefined)[] = [];
  private readonly exits: (number | undefined)[] = [];

  reset() {
    this.approaches.length = 0;
    this.exits.length = 0;
  }

  clear(car: number) {
    this.approaches[car] = undefined;
    this.exits[car] = undefined;
  }

  observe(
    car: number,
    time: number,
    dt: number,
    prev: number,
    pct: number,
    from: number,
    to: number,
    wasIn: boolean,
    inPit: boolean,
    length: number
  ): RoadCrossing | undefined {
    if (
      from === to &&
      wasIn === inPit &&
      !this.approaches[car] &&
      this.exits[car] === undefined
    )
      return;
    const step = (pct - prev + 1) % 1;
    if (
      !(
        length > 0 &&
        dt > 0 &&
        dt <= 0.25 &&
        prev >= 0 &&
        pct >= 0 &&
        prev <= 1 &&
        pct <= 1 &&
        step * length <= 100 * dt + 1
      ) ||
      (from !== TrackLocation.OnTrack &&
        from !== TrackLocation.ApproachingPits) ||
      (to !== TrackLocation.OnTrack && to !== TrackLocation.ApproachingPits)
    ) {
      this.clear(car);
      return;
    }
    if (wasIn !== inPit) {
      const entry = this.approaches[car];
      this.clear(car);
      if (
        step === 0 ||
        from !== TrackLocation.ApproachingPits ||
        to !== TrackLocation.ApproachingPits
      )
        return;
      if (!inPit) this.exits[car] = time;
      else if (entry && time - entry.time <= 60) return entry;
      return;
    }
    if (inPit || from === to) return;
    const exit = this.exits[car];
    this.clear(car);
    if (step === 0) return;
    const crossing = { pct: (prev + step / 2) % 1, time: time - dt / 2 };
    if (to === TrackLocation.ApproachingPits) this.approaches[car] = crossing;
    else if (exit !== undefined && time - exit <= 60) return crossing;
  }
}
