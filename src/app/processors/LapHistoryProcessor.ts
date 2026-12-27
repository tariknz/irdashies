import type {
  LapHistorySnapshot,
  Session,
  SessionLifecycleEvent,
  Telemetry,
} from '@irdashies/types';
import {
  LAP_CROSSING_IN_PIT,
  LAP_CROSSING_LAPPED,
  LAP_CROSSING_OFF_TRACK,
  LAP_HISTORY_CAPACITY,
  TrackLocation,
} from '@irdashies/types';
import type { TelemetryProcessor } from './TelemetryProcessor';

/**
 * Retention cap: LAP_HISTORY_CAPACITY (300) crossings per car, held in a ring
 * buffer. Past 300 laps the oldest crossing is overwritten, so a long
 * endurance race keeps a rolling window of the most recent laps rather than
 * growing without bound. Buffers grow when more car slots are needed and
 * are reused across frames and session changes.
 */
export class LapHistoryProcessor implements TelemetryProcessor<LapHistorySnapshot> {
  readonly channel = 'lap-history.snapshot';
  // Crossings are events, not samples - publish only when a lap completes.
  readonly tickRateHz = 'event' as const;

  private readonly capacity = LAP_HISTORY_CAPACITY;
  private readonly count: number[] = [];
  private readonly start: number[] = [];
  private readonly dropped: number[] = [];
  private readonly lap: number[] = [];
  private readonly sessionTime: number[] = [];
  private readonly classPosition: number[] = [];
  private readonly flags: number[] = [];

  /** Last seen lap per car, used to detect a crossing. -1 = no baseline yet. */
  private readonly previousLap: number[] = [];

  private sessionNum: number | null = null;
  private version = 0;
  private maxSessionTimeSeen = 0;
  private resumeTime: number | null = null;
  private readonly latest: LapHistorySnapshot;

  constructor() {
    this.latest = {
      carCount: 0,
      capacity: this.capacity,
      count: this.count,
      start: this.start,
      dropped: this.dropped,
      lap: this.lap,
      sessionTime: this.sessionTime,
      classPosition: this.classPosition,
      flags: this.flags,
      sessionNum: null,
      version: 0,
    };
  }

  init(session: Session): void {
    void session;
  }

  onFrame(frame: Telemetry): void {
    const carIdxLap = frame.CarIdxLap?.value;
    if (!Array.isArray(carIdxLap)) return;

    const sessionNum = numberValue(frame, 'SessionNum');
    if (sessionNum !== null && sessionNum !== this.sessionNum) {
      this.reset(sessionNum);
    }

    // SessionTime is on the no-round list - read it raw. Each crossing stores
    // an absolute reading, so sampling error never accumulates.
    const sessionTime = numberValue(frame, 'SessionTime') ?? 0;
    if (this.resumeTime !== null) {
      // The cursor can return to this phase before the last recorded lap.
      if (sessionTime < this.resumeTime) return;
      this.resumeTime = null;
    }
    this.maxSessionTimeSeen = Math.max(this.maxSessionTimeSeen, sessionTime);
    const cars = carIdxLap.length;
    if (cars > this.previousLap.length) {
      growBuffer(this.previousLap, cars, -1);
      // Restoring an archive can grow the history before these cars are seen.
      if (cars > this.latest.carCount) this.growHistory(cars);
    }

    const classPositions = (
      frame.LeagueSimCarIdxClassPosition ?? frame.CarIdxClassPosition
    )?.value;
    const simPositions = frame.LeagueSimCarIdxPosition?.value;
    const positions = simPositions
      ? this.ensurePositions()
      : (this.latest.position as number[] | undefined);
    const overall = simPositions ?? frame.CarIdxPosition?.value;
    const onPitRoad = frame.CarIdxOnPitRoad?.value;
    const trackSurface = frame.CarIdxTrackSurface?.value;

    let leaderLap = 0;
    for (const value of carIdxLap) {
      const lap = toInt(value);
      if (lap > leaderLap) leaderLap = lap;
    }

    let changed = false;
    for (let carIdx = 0; carIdx < cars; carIdx += 1) {
      const lap = toInt(carIdxLap[carIdx]);
      const previous = this.previousLap[carIdx];
      this.previousLap[carIdx] = lap;

      // A car with no baseline yet, or one that went backwards (tow, reset),
      // establishes a new baseline instead of recording a crossing.
      if (previous < 0 || lap <= previous) continue;

      const surface = toInt(trackSurface?.[carIdx] ?? TrackLocation.OnTrack);
      let crossingFlags = 0;
      if (
        onPitRoad?.[carIdx] === true ||
        surface === TrackLocation.InPitStall
      ) {
        crossingFlags |= LAP_CROSSING_IN_PIT;
      }
      if (surface === TrackLocation.OffTrack) {
        crossingFlags |= LAP_CROSSING_OFF_TRACK;
      }
      // Compare current laps, not the completed one: against `previous` the
      // leader's own crossing would read as a lap down. Measured against the
      // whole field, not the car's class, because the processor has no class
      // data - consumers that need a class-accurate gap match on equal lap
      // count instead of trusting this flag.
      if (leaderLap - lap >= 1) {
        crossingFlags |= LAP_CROSSING_LAPPED;
      }

      // The lap just completed is the one the car was on before the tick.
      const slot = this.append(
        carIdx,
        previous,
        sessionTime,
        clampByte(toInt(classPositions?.[carIdx] ?? 0)),
        crossingFlags
      );
      if (positions) {
        positions[slot] = clampByte(toInt(overall?.[carIdx] ?? 0));
      }
      changed = true;
    }

    if (changed) this.publish();
  }

  onLifecycle(event: SessionLifecycleEvent): void {
    void event;
    this.reset(null);
  }

  /**
   * Forgets the last seen lap per car but keeps recorded crossings. Call it
   * when frames resume after a gap: the lap counters moved on meanwhile, and
   * the first frame would otherwise record a crossing at the wrong time.
   */
  rebaseline(): void {
    this.previousLap.fill(-1);
  }

  /** Re-publish the intact live race and re-seed once playback catches up. */
  resumeAfterSeek(): void {
    this.resumeTime = this.maxSessionTimeSeen;
    this.rebaseline();
    this.publish();
  }

  snapshot(): LapHistorySnapshot {
    return this.latest;
  }

  private growHistory(cars: number): void {
    const slots = cars * this.capacity;
    growBuffer(this.count, cars);
    growBuffer(this.start, cars);
    growBuffer(this.dropped, cars);
    growBuffer(this.lap, slots);
    growBuffer(this.sessionTime, slots);
    growBuffer(this.classPosition, slots);
    growBuffer(this.flags, slots);
    if (this.latest.position) {
      growBuffer(this.latest.position as number[], slots);
    }
    this.latest.carCount = cars;
  }

  private ensurePositions(): number[] {
    this.latest.position ??= new Array<number>(this.lap.length).fill(0);
    return this.latest.position as number[];
  }

  private append(
    carIdx: number,
    lap: number,
    sessionTime: number,
    classPosition: number,
    flags: number
  ): number {
    const base = carIdx * this.capacity;
    const used = this.count[carIdx];
    const offset =
      used < this.capacity
        ? (this.start[carIdx] + used) % this.capacity
        : this.start[carIdx];
    const slot = base + offset;
    this.lap[slot] = lap;
    this.sessionTime[slot] = sessionTime;
    this.classPosition[slot] = classPosition;
    this.flags[slot] = flags;

    if (used < this.capacity) {
      this.count[carIdx] = used + 1;
    } else {
      // Ring is full - the write consumed the oldest slot, so advance start.
      this.start[carIdx] = (this.start[carIdx] + 1) % this.capacity;
      this.dropped[carIdx] = 1;
    }
    return slot;
  }

  private publish(): void {
    this.version += 1;
    this.latest.version = this.version;
    this.latest.sessionNum = this.sessionNum;
  }

  private reset(sessionNum: number | null): void {
    this.sessionNum = sessionNum;
    this.maxSessionTimeSeen = 0;
    this.resumeTime = null;
    this.count.fill(0);
    this.start.fill(0);
    this.dropped.fill(0);
    this.previousLap.fill(-1);
    delete this.latest.position;
    this.publish();
  }
}

const growBuffer = (buffer: number[], length: number, value = 0): void => {
  const previousLength = buffer.length;
  buffer.length = length;
  buffer.fill(value, previousLength);
};

const toInt = (value: unknown): number => {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? Math.trunc(numeric) : 0;
};

const clampByte = (value: number): number =>
  value < 0 ? 0 : value > 255 ? 255 : value;

const numberValue = (frame: Telemetry, key: keyof Telemetry): number | null => {
  const value = frame[key]?.value?.[0];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
};
