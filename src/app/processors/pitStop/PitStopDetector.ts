import { TrackLocation, type PitStopTaintReason } from '@irdashies/types';
import { PitSvFlags } from '../../../types/irSdk/enums';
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
  optRepairLeft: number;
  playerTowing: boolean;
  playerReversing: boolean;
  /** Window margins around the lane, as lap fractions. */
  beforePct: number;
  afterPct: number;
}

/** Less than this is driving through the stall, not stopping in it. */
const MIN_STALL_SECONDS = 2;

export interface ServiceObservation {
  serviceSeconds: number;
  fuelAddedLitres: number;
  fuelSeconds: number | null;
  tyresChanged: number;
  repairSeconds: number;
  optionalRepairSeconds: number;
  fastRepair: boolean;
  tearOff: boolean;
  /** Service ran more than once; the other fields cover only the last. */
  repeated: boolean;
}

export interface CompletedStop {
  carIdx: number;
  entryPct: number;
  exitPct: number;
  windowStartPct: number;
  windowEndPct: number;
  windowSeconds: number;
  stationarySeconds: number;
  /** Caution, tow, lost position, or a very long stop: not a clean sample. */
  tainted: boolean;
  /** Each reason once, in the order first seen. */
  taintReasons: PitStopTaintReason[];
  /** Seconds after entry when the stop was first tainted. */
  firstTaintSeconds: number | null;
  /** A caution came out at some point between the window start and end. */
  caution: boolean;
  service: ServiceObservation | null;
}

/** Any car's stop in progress, from pit entry to the window end. */
export interface StopProgress {
  entryTime: number;
  entryPct: number;
  /** NaN when the approach was not seen. */
  windowStartTime: number;
  windowStartPct: number;
  stationarySeconds: number;
  /** Has stopped in its stall and driven off again. */
  leftStall: boolean;
}

export interface PlayerStopProgress extends StopProgress {
  /** Off pit road, on the way to the window end. */
  exited: boolean;
  serviceActive: boolean;
  /** Service has run and finished. */
  serviceDone: boolean;
  /** Since service started, 0 before. */
  fuelAddedLitres: number;
}

export interface DetectorEvents {
  completed: CompletedStop[];
  playerEntered: boolean;
  /** Only on the frame the player's tracked stop leaves pit road. */
  playerExited: boolean;
}

interface CarStop {
  phase: 'inLane' | 'exiting';
  entryTime: number;
  entryPct: number;
  windowStartPct: number;
  windowStartTime: number;
  exitTime: number;
  exitPct: number;
  stationary: number;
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
  /** As service started: iRacing clears each flag once its work is done. */
  startFlags: number;
  /** Every flag set at any time during service. */
  seenFlags: number;
  /** Longest repair times seen on pit road, not only during service. */
  repair: number;
  optRepair: number;
  runs: number;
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
  private passed: Float64Array;
  private prevPct: Float64Array;
  private prevTime: Float64Array;
  private prevOnPitRoad: Uint8Array;
  private prevSurface: Int8Array;
  private readonly stops = new Map<number, CarStop>();
  private service: ServiceState = this.freshService();
  private lastServiceFrame = 0;
  private lastTime = NaN;
  private lastCautionTime = NaN;
  private readonly events: DetectorEvents = {
    completed: [],
    playerEntered: false,
    playerExited: false,
  };

  constructor(private capacity = 64) {
    this.passed = new Float64Array(capacity * BUCKETS);
    this.prevPct = new Float64Array(capacity);
    this.prevTime = new Float64Array(capacity);
    this.prevOnPitRoad = new Uint8Array(capacity);
    this.prevSurface = new Int8Array(capacity);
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
    this.capacity = cars;
  }

  reset(): void {
    this.passed.fill(NaN);
    this.prevPct.fill(-1);
    this.prevTime.fill(NaN);
    this.prevOnPitRoad.fill(0);
    this.prevSurface.fill(TrackLocation.NotInWorld);
    this.stops.clear();
    this.service = this.freshService();
    this.lastTime = NaN;
    this.lastCautionTime = NaN;
  }

  private freshService(): ServiceState {
    return {
      active: false,
      start: 0,
      fuelStart: 0,
      lastFuel: 0,
      beforeFirstRise: null,
      lastRise: null,
      startFlags: 0,
      seenFlags: 0,
      repair: 0,
      optRepair: 0,
      runs: 0,
      result: null,
    };
  }

  update(frame: DetectorFrame): DetectorEvents {
    const events = this.events;
    events.completed.length = 0;
    events.playerEntered = false;
    events.playerExited = false;

    const dt =
      Number.isFinite(this.lastTime) && frame.time > this.lastTime
        ? frame.time - this.lastTime
        : 0;
    if (Number.isFinite(this.lastTime) && frame.time < this.lastTime) {
      this.reset();
    }
    if (frame.caution) this.lastCautionTime = frame.time;

    const cars = frame.pct.length;
    if (cars > this.capacity) this.grow(cars);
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
    const wasOnPitRoad = this.prevOnPitRoad[carIdx] === 1;
    const prevSurface = this.prevSurface[carIdx];
    const isPlayer = carIdx === frame.playerCarIdx;
    const stop = this.stops.get(carIdx);
    const valid = pct >= 0 && surface !== TrackLocation.NotInWorld;

    if (stop) {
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
          entryTime: frame.time,
          entryPct,
          windowStartPct,
          windowStartTime,
          exitTime: NaN,
          exitPct: NaN,
          stationary: 0,
          caution: cautionOnApproach,
          taintReasons: [],
          firstTaintSeconds: null,
        };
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
        }
      }
    }

    const current = this.stops.get(carIdx);
    if (current?.phase === 'inLane' && wasOnPitRoad && !onPitRoad) {
      current.phase = 'exiting';
      current.exitTime = frame.time;
      current.exitPct = valid ? pct : this.prevPct[carIdx];
      if (isPlayer) this.events.playerExited = true;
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
      this.prevTime[carIdx] = NaN;
    }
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
    if (isPlayer) this.service = this.freshService();
    if (stop.stationary > MAX_STATIONARY_SECONDS) {
      taint(stop, 'longStop', crossing);
    }
    this.events.completed.push({
      carIdx,
      entryPct: stop.entryPct,
      exitPct: stop.exitPct,
      windowStartPct: stop.windowStartPct,
      windowEndPct,
      windowSeconds: crossing - stop.windowStartTime,
      stationarySeconds: stop.stationary,
      caution: stop.caution,
      tainted: stop.taintReasons.length > 0,
      taintReasons: stop.taintReasons,
      firstTaintSeconds:
        stop.firstTaintSeconds === null
          ? null
          : Number(stop.firstTaintSeconds.toFixed(1)),
      service,
    });
  }

  /** A car's stop in progress, or null outside one. */
  stopProgress(carIdx: number): StopProgress | null {
    const stop = this.stops.get(carIdx);
    if (!stop) return null;
    return {
      entryTime: stop.entryTime,
      entryPct: stop.entryPct,
      windowStartTime: stop.windowStartTime,
      windowStartPct: stop.windowStartPct,
      stationarySeconds: stop.stationary,
      leftStall:
        stop.stationary >= MIN_STALL_SECONDS &&
        this.prevSurface[carIdx] !== TrackLocation.InPitStall,
    };
  }

  /** The player's stop in progress, or null outside one. */
  playerStop(playerCarIdx: number): PlayerStopProgress | null {
    const progress = this.stopProgress(playerCarIdx);
    if (!progress) return null;
    const { active, result, lastFuel, fuelStart } = this.service;
    return {
      ...progress,
      exited: this.stops.get(playerCarIdx)?.phase === 'exiting',
      serviceActive: active,
      serviceDone: result !== null,
      fuelAddedLitres: result?.fuelAddedLitres ?? lastFuel - fuelStart,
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
        if (along > step) break;
        this.passed[base + b] = prevTime + (along / step) * (time - prevTime);
        if (b === bucket) break;
        b = (b + 1) % BUCKETS;
      }
    } else if (step > MAX_STEP_PCT) {
      if (step < 1 - MAX_STEP_PCT) {
        this.passed.fill(NaN, base, base + BUCKETS);
      }
      this.passed[base + bucket] = time;
    }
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
      if (frame.repairLeft > state.repair) state.repair = frame.repairLeft;
      if (frame.optRepairLeft > state.optRepair) {
        state.optRepair = frame.optRepairLeft;
      }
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
      state.startFlags = frame.pitSvFlags;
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
        tyresChanged: state.startFlags & TYRE_BITS,
        repairSeconds: state.repair,
        optionalRepairSeconds: state.optRepair,
        fastRepair: (state.seenFlags & PitSvFlags.FastRepair) !== 0,
        tearOff: (state.seenFlags & PitSvFlags.WindshieldTearoff) !== 0,
        repeated: state.runs > 1,
      };
    }
  }
}
