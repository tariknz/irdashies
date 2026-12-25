import type { LapTraceSampleSnapshot } from '@irdashies/types';

/**
 * Finds the top speed before each braking zone and the lowest speed in each
 * corner, and pairs both with the same place one lap earlier.
 *
 * Works from the speed trace alone, so it needs no corner data for the track.
 * A peak or dip counts once speed has moved away from it by
 * MIN_SPEED_CHANGE_MS, which is also when it is shown.
 */

/** 5 km/h. Smaller changes are kerbs, gear shifts and brief lifts. */
export const MIN_SPEED_CHANGE_MS = 5 / 3.6;

/** How far a braking or exit point may move and still be the same corner. */
export const MATCH_DISTANCE_M = 100;

/** Further than a car moves between frames, even in a stutter: a tow or reset. */
export const MAX_JUMP_M = 200;

export interface CornerSpeedPair {
  /** Most recent value, m/s. */
  current: number | null;
  /** Same place one lap earlier, m/s. Null when there was nothing to match. */
  previous: number | null;
}

export interface CornerSpeeds {
  max: CornerSpeedPair;
  min: CornerSpeedPair;
}

export type CornerSpeedSample = Pick<
  LapTraceSampleSnapshot,
  | 'sessionTime'
  | 'lapDistPct'
  | 'speed'
  | 'onPitRoad'
  | 'isOnTrack'
  | 'sessionNum'
>;

interface TurningPoint {
  /**
   * Where the car had clearly begun to slow down or speed up, in metres that
   * run on across the start line. The peak itself is no use for matching laps:
   * at terminal speed it can fall anywhere along the straight.
   */
  distanceM: number;
  speed: number;
}

const NO_PAIR: CornerSpeedPair = { current: null, previous: null };
export const NO_CORNER_SPEEDS: CornerSpeeds = { max: NO_PAIR, min: NO_PAIR };

export class CornerSpeedTracker {
  /** Replaced only when a value changes, so it can be compared by identity. */
  speeds: CornerSpeeds = NO_CORNER_SPEEDS;

  /** 'idle' has no sample yet; 'unknown' has not seen speed change enough. */
  private trend: 'idle' | 'unknown' | 'rising' | 'falling' = 'idle';
  private high = 0;
  private low = 0;
  private maxHistory: TurningPoint[] = [];
  private minHistory: TurningPoint[] = [];
  private lap = 0;
  private lastPct = -1;
  private lastTime = -1;
  private sessionNum: number | null = null;

  constructor(private readonly trackLengthM: number) {}

  push(sample: CornerSpeedSample): CornerSpeeds {
    const { lapDistPct, speed, sessionTime, sessionNum } = sample;
    if (
      !(this.trackLengthM > 0) ||
      !sample.isOnTrack ||
      sample.onPitRoad ||
      !(lapDistPct >= 0) ||
      !Number.isFinite(speed)
    ) {
      this.reset();
      return this.speeds;
    }

    const sessionChanged =
      sessionNum !== null &&
      this.sessionNum !== null &&
      sessionNum !== this.sessionNum;
    if (sessionChanged || sessionTime < this.lastTime) this.reset();
    if (sessionNum !== null) this.sessionNum = sessionNum;
    this.lastTime = sessionTime;

    if (this.lastPct >= 0) {
      let move = lapDistPct - this.lastPct;
      if (move < -0.5) {
        this.lap++;
        move++;
      } else if (move > 0.5) {
        // Rolled back over the line.
        this.lap--;
        move--;
      }
      if (Math.abs(move) * this.trackLengthM > MAX_JUMP_M) {
        this.reset();
        this.lastTime = sessionTime;
      }
    }
    this.lastPct = lapDistPct;

    this.follow((this.lap + lapDistPct) * this.trackLengthM, speed);
    return this.speeds;
  }

  reset(): void {
    this.speeds = NO_CORNER_SPEEDS;
    this.trend = 'idle';
    this.maxHistory.length = 0;
    this.minHistory.length = 0;
    this.lap = 0;
    this.lastPct = -1;
    this.lastTime = -1;
  }

  private follow(distanceM: number, speed: number): void {
    if (this.trend === 'idle') {
      this.trend = 'unknown';
      this.high = speed;
      this.low = speed;
      return;
    }
    this.high = Math.max(this.high, speed);
    this.low = Math.min(this.low, speed);

    if (this.trend !== 'falling' && this.high - speed >= MIN_SPEED_CHANGE_MS) {
      // From 'unknown' the peak is only where tracking began, so not reported.
      if (this.trend === 'rising') {
        this.report('max', this.maxHistory, distanceM, this.high);
      }
      this.trend = 'falling';
      this.low = speed;
    } else if (
      this.trend !== 'rising' &&
      speed - this.low >= MIN_SPEED_CHANGE_MS
    ) {
      if (this.trend === 'falling') {
        this.report('min', this.minHistory, distanceM, this.low);
      }
      this.trend = 'rising';
      this.high = speed;
    }
  }

  private report(
    kind: 'max' | 'min',
    history: TurningPoint[],
    distanceM: number,
    speed: number
  ): void {
    const lapAgoM = distanceM - this.trackLengthM;
    while (
      history.length > 0 &&
      history[0].distanceM < lapAgoM - MATCH_DISTANCE_M
    ) {
      history.shift();
    }

    let previous: number | null = null;
    let closestM = MATCH_DISTANCE_M;
    for (const entry of history) {
      const apartM = Math.abs(entry.distanceM - lapAgoM);
      if (apartM <= closestM) {
        closestM = apartM;
        previous = entry.speed;
      }
    }

    history.push({ distanceM, speed });
    this.speeds = { ...this.speeds, [kind]: { current: speed, previous } };
  }
}
