import type { PitStopTaintReason, ReferenceLap } from '@irdashies/types';
import { PitSvFlags, TrackLocation } from '../../../types/irSdk/enums';
import { PitRoadBoundaries, type RoadCrossing } from './PitRoadBoundaries';
import { forwardPct } from './pitStopModel';

/** Buckets per lap for each car's "last passed at" times. */
const BUCKETS = 400;
/** Larger jumps are teleports (tow, reset), not driving. */
const MAX_STEP_PCT = 0.1;
/** The car must have passed the window start this recently before entry. */
const MAX_APPROACH_SECONDS = 120;
/** Give up on an exit that never reaches the window end. */
const MAX_EXIT_SECONDS = 90;
/** Longer stops are left out: repairs after a crash, or the driver away. */
const MAX_STATIONARY_SECONDS = 600;
const FUEL_RISE_LITRES = 0.01;
const TYRE_BITS =
  PitSvFlags.LFTireChange |
  PitSvFlags.RFTireChange |
  PitSvFlags.LRTireChange |
  PitSvFlags.RRTireChange;

export interface DetectorFrame {
  time: number;
  pct: readonly number[];
  onPitRoad: readonly boolean[];
  surface: readonly number[];
  caution: boolean;
  playerCarIdx: number;
  pitstopActive: boolean;
  fuelLevel: number;
  pitSvFlags: number;
  repairLeft: number;
  optionalRepairLeft?: number;
  fastRepairUsed?: number;
  speed?: number | null;
  playerTowing: boolean;
  playerReversing: boolean;
  /** Window margins around the lane, as lap fractions. */
  trackLengthMetres?: number;
  roadEntryPct?: number | null;
  roadExitPct?: number | null;
  beforePct: number;
  afterPct: number;
}

export interface ServiceObservation {
  serviceSeconds: number;
  fuelAddedLitres: number;
  fuelSeconds: number | null;
  tyresChanged: number;
  repairSeconds: number;
  optionalRepairSeconds: number;
  repeated: boolean;
  fastRepair: boolean;
  tearOff: boolean;
}

export interface Passage {
  roadPct: number;
  elapsed: number;
}

export interface CompletedStop {
  approach?: Passage;
  merge?: Passage;
  exitWindow?: Passage;
  carIdx: number;
  entryPct: number;
  exitPct: number;
  windowStartPct: number;
  windowEndPct: number;
  windowSeconds: number;
  pitRoadSeconds: number;
  distanceMetres: number | null;
  stationarySeconds: number;
  /** Caution, tow, lost position, or a very long stop: not a clean sample. */
  tainted: boolean;
  /** Each reason once, in the order first seen. */
  taintReasons: PitStopTaintReason[];
  /** Seconds after entry when the stop was first tainted. */
  firstTaintSeconds: number | null;
  /** A caution came out at some point between the window start and end. */
  caution: boolean;
  /** Peak on pit road, including visits without an active service event. */
  requiredRepairSeconds: number;
  optionalRepairSeconds: number;
  service: ServiceObservation | null;
}

/** The player's stop in progress, from pit entry to the window end. */
export interface PlayerStopProgress {
  approach?: Passage;
  exitTime?: number;
  entryTime: number;
  entryPct: number;
  exitPct: number | null;
  /** NaN when the approach was not seen. */
  windowStartTime: number;
  windowStartPct: number;
  stationarySeconds: number;
  /** Service has run and finished. */
  serviceDone: boolean;
  serviceActive: boolean;
  tyreFlags: number;
  fuelAddedLitres: number;
  leftStall: boolean;
}

export interface DetectorEvents {
  completed: CompletedStop[];
  playerEntered: boolean;
  opponentsEntered: number[];
}

interface CarStop {
  approach?: Passage;
  merge?: Passage;
  savedExit?: number | null;
  continuous: boolean;
  phase: 'inLane' | 'exiting';
  entryTime: number;
  entryPct: number;
  windowStartPct: number;
  windowStartTime: number;
  exitTime: number;
  exitPct: number;
  stationary: number;
  distanceMetres: number | null;
  lastSpeed: number;
  taintReasons: PitStopTaintReason[];
  firstTaintSeconds: number | null;
  caution: boolean;
}

const taint = (stop: CarStop, reason: PitStopTaintReason, time: number) => {
  if (stop.taintReasons.includes(reason)) return;
  stop.taintReasons.push(reason);
  stop.firstTaintSeconds ??= Math.max(0, time - stop.entryTime);
};

interface ServiceState {
  active: boolean;
  start: number;
  fuelStart: number;
  lastFuel: number;
  beforeFirstRise: number | null;
  lastRise: number | null;
  seenFlags: number;
  fastRepairAtEntry?: number;
  usedFastRepair: boolean;
  runs: number;
  optRepair: number;
  repair: number;

  result: ServiceObservation | null;
}

const wrap01 = (value: number) => ((value % 1) + 1) % 1;

const extend = <T extends Float64Array | Uint8Array | Int8Array>(
  next: T,
  previous: T,
  empty: number
): T => {
  next.fill(empty);
  next.set(previous);
  return next;
};

export class PitStopDetector {
  private readonly road = new PitRoadBoundaries();
  private passed: Float64Array;
  private rollingLap: Float64Array;
  private prevPct: Float64Array;
  private prevTime: Float64Array;
  private lastPitTime: Float64Array;
  private prevOnPitRoad: Uint8Array;
  private prevSurface: Int8Array;
  private readonly stops = new Map<number, CarStop>();
  private service: ServiceState = this.freshService();
  private lastServiceFrame = 0;
  private lastTime = NaN;
  private lastCautionTime = NaN;
  private lastGapTime = NaN;
  private lastSplitGap = NaN;
  private playerIdx = -1;
  private lastInvalidTime = NaN;
  private observedLap: ReferenceLap | null = null;
  private readonly events: DetectorEvents = {
    completed: [],
    playerEntered: false,
    opponentsEntered: [],
  };

  constructor(private maxCars = 64) {
    this.passed = new Float64Array(maxCars * BUCKETS);
    this.rollingLap = new Float64Array(maxCars);
    this.prevPct = new Float64Array(maxCars);
    this.prevTime = new Float64Array(maxCars);
    this.lastPitTime = new Float64Array(maxCars);
    this.prevOnPitRoad = new Uint8Array(maxCars);
    this.prevSurface = new Int8Array(maxCars);
    this.reset();
  }

  private grow(cars: number): void {
    this.passed = extend(new Float64Array(cars * BUCKETS), this.passed, NaN);
    this.prevPct = extend(new Float64Array(cars), this.prevPct, -1);
    this.prevTime = extend(new Float64Array(cars), this.prevTime, NaN);
    this.prevOnPitRoad = extend(new Uint8Array(cars), this.prevOnPitRoad, 0);
    this.prevSurface = extend(
      new Int8Array(cars),
      this.prevSurface,
      TrackLocation.NotInWorld
    );
    this.lastPitTime = extend(new Float64Array(cars), this.lastPitTime, NaN);
    this.rollingLap = extend(new Float64Array(cars), this.rollingLap, NaN);
    this.maxCars = cars;
  }

  reset(): void {
    this.passed.fill(NaN);
    this.rollingLap.fill(NaN);
    this.prevPct.fill(-1);
    this.prevTime.fill(NaN);
    this.lastPitTime.fill(NaN);
    this.prevOnPitRoad.fill(0);
    this.prevSurface.fill(TrackLocation.NotInWorld);
    this.stops.clear();
    this.road.reset();
    this.service = this.freshService();
    this.lastTime = NaN;
    this.lastCautionTime = NaN;
    this.lastGapTime = NaN;
    this.lastSplitGap = NaN;
    this.playerIdx = -1;
    this.lastInvalidTime = NaN;
    this.observedLap = null;
  }

  private freshService(): ServiceState {
    return {
      active: false,
      start: 0,
      fuelStart: 0,
      lastFuel: 0,
      beforeFirstRise: null,
      lastRise: null,
      seenFlags: 0,
      usedFastRepair: false,
      runs: 0,
      optRepair: 0,
      repair: 0,

      result: null,
    };
  }

  update(frame: DetectorFrame): DetectorEvents {
    const events = this.events;
    events.completed.length = 0;
    events.playerEntered = false;
    events.opponentsEntered.length = 0;

    const dt =
      Number.isFinite(this.lastTime) && frame.time > this.lastTime
        ? frame.time - this.lastTime
        : 0;
    if (Number.isFinite(this.lastTime) && frame.time < this.lastTime) {
      this.reset();
    }
    if (frame.caution) this.lastCautionTime = frame.time;
    if (dt > 0.25) this.lastSplitGap = frame.time;
    if (dt >= 1) this.lastGapTime = frame.time;
    if (frame.caution || dt >= 1) this.rollingLap.fill(NaN);
    const player = frame.playerCarIdx;
    if (this.playerIdx !== player) {
      this.playerIdx = player;
      this.observedLap = null;
      this.lastInvalidTime = frame.time;
    }
    if (
      dt >= 1 ||
      frame.caution ||
      frame.playerTowing ||
      frame.playerReversing ||
      frame.onPitRoad[player] ||
      frame.surface[player] !== TrackLocation.OnTrack ||
      !(frame.pct[player] >= 0)
    )
      this.lastInvalidTime = frame.time;

    const cars = frame.pct.length;
    if (cars > this.maxCars) this.grow(cars);
    for (let carIdx = 0; carIdx < cars; carIdx++) {
      this.updateCar(carIdx, frame, dt);
    }
    this.updateService(frame);
    this.lastTime = frame.time;
    return events;
  }

  private updateCar(carIdx: number, frame: DetectorFrame, dt: number) {
    const pct = frame.pct[carIdx];
    const surface = frame.surface[carIdx] ?? TrackLocation.NotInWorld;
    const onPitRoad = frame.onPitRoad[carIdx] ?? false;
    if (onPitRoad) {
      this.lastPitTime[carIdx] = frame.time;
      this.rollingLap[carIdx] = NaN;
    }
    const wasOnPitRoad = this.prevOnPitRoad[carIdx] === 1;
    const prevSurface = this.prevSurface[carIdx];
    const isPlayer = carIdx === frame.playerCarIdx;
    const stop = this.stops.get(carIdx);
    const valid = pct >= 0 && surface !== TrackLocation.NotInWorld;

    const outer = this.road.observe(
      carIdx,
      frame.time,
      dt,
      this.prevPct[carIdx],
      pct,
      prevSurface,
      surface,
      wasOnPitRoad,
      onPitRoad,
      frame.trackLengthMetres ?? 0
    );

    if (stop) {
      if (dt > 0.25) stop.continuous = false;
      if (stop.phase === 'exiting' && outer && !onPitRoad && !stop.merge) {
        stop.merge = this.passage(outer, stop.exitTime, stop.exitPct, false);
      }
      if (isPlayer && stop.phase === 'inLane' && stop.distanceMetres !== null) {
        if (dt > 0.5 || frame.speed == null || !(frame.speed >= 0)) {
          stop.distanceMetres = null;
        } else {
          stop.distanceMetres += (dt * (stop.lastSpeed + frame.speed)) / 2;
          stop.lastSpeed = frame.speed;
        }
      }
      if (!isPlayer && dt >= 1) taint(stop, 'telemetryGap', frame.time);
      if (frame.caution) {
        stop.caution = true;
        taint(stop, 'caution', frame.time);
      }
      if (!(pct >= 0)) taint(stop, 'noPosition', frame.time);
      if (surface === TrackLocation.NotInWorld) {
        taint(stop, 'notInWorld', frame.time);
      }
      if (isPlayer && frame.playerTowing) taint(stop, 'towed', frame.time);
      if (isPlayer && frame.playerReversing) {
        taint(stop, 'reversed', frame.time);
      }
      const prevPct = this.prevPct[carIdx];
      if (valid && prevPct >= 0) {
        const step = ((pct - prevPct + 1.5) % 1) - 0.5;
        if (Math.abs(step) > MAX_STEP_PCT) taint(stop, 'jumped', frame.time);
      }
      if (surface === TrackLocation.InPitStall) stop.stationary += dt;
    }

    if (valid) this.recordPassing(carIdx, pct, frame.time);

    if (!wasOnPitRoad && onPitRoad && valid && !stop) {
      const approached =
        prevSurface === TrackLocation.OnTrack ||
        prevSurface === TrackLocation.ApproachingPits ||
        prevSurface === TrackLocation.OffTrack;
      const entryPct = Number.isFinite(this.prevTime[carIdx])
        ? this.prevPct[carIdx]
        : pct;
      if (approached) {
        const windowStartPct = wrap01(entryPct - frame.beforePct);
        const windowStartTime = this.timeAt(carIdx, windowStartPct);
        const cautionOnApproach =
          frame.caution ||
          (Number.isFinite(windowStartTime) &&
            this.lastCautionTime >= windowStartTime);
        const created: CarStop = {
          phase: 'inLane',
          continuous:
            this.lastSplitGap < windowStartTime ||
            !Number.isFinite(this.lastSplitGap),
          approach: this.passage(
            outer ?? this.savedCrossing(carIdx, frame.roadEntryPct),
            // entryPct is the last sample before the flag, not this frame.
            this.prevTime[carIdx],
            entryPct,
            true
          ),
          savedExit: frame.roadExitPct,
          entryTime: frame.time,
          entryPct,
          windowStartPct,
          windowStartTime,
          exitTime: NaN,
          exitPct: NaN,
          stationary: 0,
          distanceMetres:
            isPlayer && frame.speed != null && frame.speed >= 0 ? 0 : null,
          lastSpeed: frame.speed ?? 0,
          caution: cautionOnApproach,
          taintReasons: [],
          firstTaintSeconds: null,
        };
        if (!isPlayer && this.lastGapTime >= windowStartTime)
          taint(created, 'telemetryGap', frame.time);
        if (cautionOnApproach) taint(created, 'caution', frame.time);
        if (isPlayer && frame.playerTowing) {
          taint(created, 'towed', frame.time);
        }
        if (isPlayer && frame.playerReversing) {
          taint(created, 'reversed', frame.time);
        }
        if (!Number.isFinite(windowStartTime) || windowStartTime > frame.time) {
          taint(created, 'approachNotSeen', frame.time);
        } else if (frame.time - windowStartTime > MAX_APPROACH_SECONDS) {
          taint(created, 'approachTooOld', frame.time);
        }
        this.stops.set(carIdx, created);
        if (isPlayer) {
          this.events.playerEntered = true;
          this.service = this.freshService();
        } else if (!created.taintReasons.length) {
          this.events.opponentsEntered.push(carIdx);
        }
      }
    }

    const current = this.stops.get(carIdx);
    if (current?.phase === 'inLane' && wasOnPitRoad && !onPitRoad) {
      current.phase = 'exiting';
      current.exitTime = frame.time;
      current.exitPct = valid ? pct : this.prevPct[carIdx];
    }

    if (current?.phase === 'exiting' && !valid) {
      if (frame.time - current.exitTime > MAX_EXIT_SECONDS) {
        this.stops.delete(carIdx);
      }
    } else if (current?.phase === 'exiting') {
      const windowEndPct = wrap01(current.exitPct + frame.afterPct);
      const travelled = forwardPct(current.exitPct, pct);
      if (travelled >= frame.afterPct && travelled < 0.5) {
        const prevTravelled = forwardPct(current.exitPct, this.prevPct[carIdx]);
        const span = travelled - prevTravelled;
        const ratio =
          span > 0 && prevTravelled < frame.afterPct
            ? (frame.afterPct - prevTravelled) / span
            : 1;
        const prevTime = this.prevTime[carIdx];
        const crossing = Number.isFinite(prevTime)
          ? prevTime + ratio * (frame.time - prevTime)
          : frame.time;
        if (crossing - current.exitTime > MAX_EXIT_SECONDS) {
          this.stops.delete(carIdx);
        } else {
          this.finish(carIdx, current, windowEndPct, crossing, isPlayer);
        }
      } else if (frame.time - current.exitTime > MAX_EXIT_SECONDS) {
        this.stops.delete(carIdx);
      }
    }

    this.prevOnPitRoad[carIdx] = onPitRoad ? 1 : 0;
    this.prevSurface[carIdx] = surface;
    if (valid) {
      this.prevPct[carIdx] = pct;
      this.prevTime[carIdx] = frame.time;
    } else if (Number.isFinite(this.prevTime[carIdx])) {
      const base = carIdx * BUCKETS;
      this.passed.fill(NaN, base, base + BUCKETS);
      this.rollingLap[carIdx] = NaN;
      this.prevTime[carIdx] = NaN;
    }
  }

  private savedCrossing(
    car: number,
    pct?: number | null
  ): RoadCrossing | undefined {
    if (pct == null) return;
    const time = this.timeAt(car, pct);
    if (Number.isFinite(time)) return { pct, time };
  }

  private passage(
    road: RoadCrossing | undefined,
    coneTime: number,
    conePct: number,
    entering: boolean
  ): Passage | undefined {
    if (!road) return;
    const elapsed = entering ? coneTime - road.time : road.time - coneTime;
    const distance = entering
      ? forwardPct(road.pct, conePct)
      : forwardPct(conePct, road.pct);
    if (elapsed > 0 && elapsed <= 60 && distance > 0 && distance < 0.25)
      return { roadPct: road.pct, elapsed };
  }

  private finish(
    carIdx: number,
    stop: CarStop,
    windowEndPct: number,
    crossing: number,
    isPlayer: boolean
  ) {
    this.stops.delete(carIdx);
    const service = isPlayer ? this.service.result : null;
    const requiredRepairSeconds = isPlayer ? this.service.repair : 0;
    const optionalRepairSeconds = isPlayer ? this.service.optRepair : 0;
    if (isPlayer) this.service = this.freshService();
    if (stop.stationary > MAX_STATIONARY_SECONDS) {
      taint(stop, 'longStop', crossing);
    }
    const merge =
      stop.merge ??
      this.passage(
        this.savedCrossing(carIdx, stop.savedExit),
        stop.exitTime,
        stop.exitPct,
        false
      );
    this.events.completed.push({
      exitWindow: stop.continuous
        ? { roadPct: windowEndPct, elapsed: crossing - stop.exitTime }
        : undefined,
      approach: stop.continuous ? stop.approach : undefined,
      merge:
        stop.continuous && merge && merge.elapsed <= crossing - stop.exitTime
          ? merge
          : undefined,
      carIdx,
      entryPct: stop.entryPct,
      exitPct: stop.exitPct,
      windowStartPct: stop.windowStartPct,
      windowEndPct,
      distanceMetres: stop.taintReasons.length ? null : stop.distanceMetres,
      pitRoadSeconds: stop.exitTime - stop.entryTime,
      windowSeconds: crossing - stop.windowStartTime,
      stationarySeconds: stop.stationary,
      caution: stop.caution,
      tainted: stop.taintReasons.length > 0,
      taintReasons: stop.taintReasons,
      firstTaintSeconds:
        stop.firstTaintSeconds === null
          ? null
          : Number(stop.firstTaintSeconds.toFixed(1)),
      requiredRepairSeconds,
      optionalRepairSeconds,
      service,
    });
  }

  /** Read in place during a prediction. Do not retain across frames. */
  opponentStop(carIdx: number): Readonly<CarStop> | undefined {
    const stop = this.stops.get(carIdx);
    return stop?.phase === 'inLane' && !stop.taintReasons.length
      ? stop
      : undefined;
  }

  leftStall(carIdx: number): boolean {
    return (
      this.prevSurface[carIdx] !== TrackLocation.InPitStall &&
      (this.stops.get(carIdx)?.stationary ?? 0) >= 1
    );
  }

  /** The player's stop in progress, or null outside one. */
  playerStop(playerCarIdx: number): PlayerStopProgress | null {
    const stop = this.stops.get(playerCarIdx);
    if (!stop) return null;
    return {
      approach: stop.continuous ? stop.approach : undefined,
      exitTime: stop.phase === 'exiting' ? stop.exitTime : undefined,
      entryTime: stop.entryTime,
      entryPct: stop.entryPct,
      exitPct: stop.phase === 'exiting' ? stop.exitPct : null,
      windowStartTime: stop.windowStartTime,
      windowStartPct: stop.windowStartPct,
      stationarySeconds: stop.stationary,
      serviceActive: this.service.active,
      tyreFlags: this.service.seenFlags & TYRE_BITS,
      fuelAddedLitres:
        this.service.result?.fuelAddedLitres ??
        Math.max(0, this.service.lastFuel - this.service.fuelStart),
      leftStall: this.leftStall(playerCarIdx),
      serviceDone: this.service.result !== null,
    };
  }

  /** Pit predictions only. Never publish a coarse lap as a driver best. */
  playerReference(carIdx: number): ReferenceLap | null {
    return carIdx === this.playerIdx ? this.observedLap : null;
  }

  // The previous lap's crossing times are still intact just before bucket zero
  // is overwritten. Only copy a complete, quicker green lap, once at the line.
  private crossLine(base: number, finish: number) {
    const start = this.passed[base];
    if (!(start > this.lastInvalidTime)) return;
    const duration = finish - start;
    if (
      !(duration > 1) ||
      (this.observedLap && duration >= this.observedLap.finishTime)
    )
      return;
    let previous = start;
    for (let i = 1; i < BUCKETS; i++) {
      const time = this.passed[base + i];
      if (!(time > previous && time < finish)) return;
      previous = time;
    }
    const pointPos = new Float32Array(BUCKETS);
    const times = new Float32Array(BUCKETS);
    for (let i = 1; i < BUCKETS; i++) {
      pointPos[i] = i / BUCKETS;
      times[i] = this.passed[base + i] - start;
    }
    this.observedLap = {
      pointPos,
      times,
      tangents: new Float32Array(BUCKETS),
      interval: 1 / BUCKETS,
      pointsCount: BUCKETS,
      startTime: 0,
      finishTime: duration,
      lastTrackedPct: 1,
      isCleanLap: true,
    };
  }

  private recordPassing(carIdx: number, pct: number, time: number) {
    const base = carIdx * BUCKETS;
    const bucket = Math.min(BUCKETS - 1, Math.floor(pct * BUCKETS));
    const prevPct = this.prevPct[carIdx];
    const prevTime = this.prevTime[carIdx];
    const step = prevPct >= 0 ? forwardPct(prevPct, pct) : 1;

    if (!Number.isFinite(prevTime)) {
      this.passed[base + bucket] = time;
    } else if (step > 0 && step <= MAX_STEP_PCT) {
      const prevBucket = Math.min(BUCKETS - 1, Math.floor(prevPct * BUCKETS));
      let b = (prevBucket + 1) % BUCKETS;
      for (let guard = 0; guard <= BUCKETS; guard++) {
        const bucketPct = b / BUCKETS;
        const along = forwardPct(prevPct, bucketPct);
        // Rounding at an exact boundary can put the bucket one ulp beyond
        // the step. Dropping it would leave a hole for the rest of the lap.
        if (along > step + Number.EPSILON) break;
        const crossing =
          prevTime + Math.min(1, along / step) * (time - prevTime);
        const prior = this.passed[base + b];
        this.rollingLap[carIdx] =
          this.lastPitTime[carIdx] >= prior ||
          this.lastCautionTime >= prior ||
          this.lastGapTime >= prior
            ? NaN
            : crossing - prior;
        if (b === 0 && carIdx === this.playerIdx)
          this.crossLine(base, crossing);
        this.passed[base + b] = crossing;
        if (b === bucket) break;
        b = (b + 1) % BUCKETS;
      }
    } else if (step > MAX_STEP_PCT) {
      this.rollingLap[carIdx] = NaN;
      if (carIdx === this.playerIdx) this.lastInvalidTime = time;
      if (step < 1 - MAX_STEP_PCT) {
        this.passed.fill(NaN, base, base + BUCKETS);
      }
      this.passed[base + bucket] = time;
    }
  }

  /** Time between passes of the most recent bucket, independent of corner speed. */
  greenLapSeconds(carIdx: number): number | null {
    const seconds = this.rollingLap[carIdx];
    return seconds > 0 ? seconds : null;
  }

  /** Exclude any segment containing a stop, caution or missing crossing. */
  greenSecondsSince(carIdx: number, startPct: number): number | null {
    const start = this.timeAt(carIdx, startPct);
    if (this.lastPitTime[carIdx] >= start || this.lastCautionTime >= start)
      return null;
    const elapsed = this.lastTime - start;
    return elapsed > 0 ? elapsed : null;
  }

  /** Time already spent on the approach, using the same clock as the stop. */
  approachSeconds(
    carIdx: number,
    startPct: number,
    time: number
  ): number | null {
    const elapsed = time - this.timeAt(carIdx, startPct);
    return elapsed >= 0 && elapsed <= MAX_APPROACH_SECONDS ? elapsed : null;
  }

  /** When the car last passed `pct`, interpolated between buckets. */
  private timeAt(carIdx: number, pct: number): number {
    const base = carIdx * BUCKETS;
    const exact = pct * BUCKETS;
    const lower = Math.floor(exact) % BUCKETS;
    const upper = (lower + 1) % BUCKETS;
    const a = this.passed[base + lower];
    const b = this.passed[base + upper];
    if (!Number.isFinite(a)) return b;
    if (!Number.isFinite(b) || b < a) return a;
    return a + (exact - Math.floor(exact)) * (b - a);
  }

  private updateService(frame: DetectorFrame) {
    const state = this.service;
    const stop = this.stops.get(frame.playerCarIdx);
    if (!stop) return;

    if (stop.phase === 'inLane') {
      // The request flag can disappear on the first active service frame.
      // FastRepairUsed counts the whole session, so compare with this entry.
      if (frame.fastRepairUsed !== undefined) {
        state.fastRepairAtEntry ??= frame.fastRepairUsed;
        state.usedFastRepair ||= frame.fastRepairUsed > state.fastRepairAtEntry;
        if (state.result) state.result.fastRepair = state.usedFastRepair;
      }
      if (frame.repairLeft > state.repair) state.repair = frame.repairLeft;
      state.optRepair = Math.max(
        state.optRepair,
        frame.optionalRepairLeft ?? 0
      );
      if (state.result) {
        state.result.repairSeconds = state.repair;
        state.result.optionalRepairSeconds = state.optRepair;
      }
    }
    if (frame.pitstopActive) state.seenFlags |= frame.pitSvFlags;

    if (frame.pitstopActive && !state.active) {
      state.active = true;
      state.runs++;
      state.start = frame.time;
      state.fuelStart = frame.fuelLevel;
      state.lastFuel = frame.fuelLevel;
      state.beforeFirstRise = null;
      state.lastRise = null;

      state.result = null;
      this.lastServiceFrame = frame.time;
      return;
    }

    if (state.active && frame.pitstopActive) {
      if (frame.fuelLevel > state.lastFuel + FUEL_RISE_LITRES) {
        state.beforeFirstRise ??= this.lastServiceFrame;
        state.lastRise = frame.time;
      }
      state.lastFuel = Math.max(state.lastFuel, frame.fuelLevel);
      this.lastServiceFrame = frame.time;
      return;
    }

    if (state.active && !frame.pitstopActive) {
      state.active = false;
      if (
        state.beforeFirstRise !== null &&
        frame.fuelLevel > state.lastFuel + FUEL_RISE_LITRES
      ) {
        state.lastRise = frame.time;
      }
      const fuelAdded = Math.max(0, frame.fuelLevel - state.fuelStart);
      state.result = {
        serviceSeconds: frame.time - state.start,
        fuelAddedLitres: fuelAdded,
        fuelSeconds:
          state.beforeFirstRise !== null && state.lastRise !== null
            ? state.lastRise - state.beforeFirstRise
            : null,
        tyresChanged: state.seenFlags & TYRE_BITS,
        repairSeconds: state.repair,
        optionalRepairSeconds: state.optRepair,
        fastRepair:
          state.fastRepairAtEntry === undefined
            ? (state.seenFlags & PitSvFlags.FastRepair) !== 0
            : state.usedFastRepair,
        tearOff: (state.seenFlags & PitSvFlags.WindshieldTearoff) !== 0,
        repeated: state.runs > 1,
      };
    }
  }
}
