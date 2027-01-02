import type {
  LapTimesSnapshot,
  PitRejoinNeighbours,
  PitRejoinPosition,
  PitRejoinProjection,
  PitRejoinTraffic,
  PitStopEstimateSnapshot,
  PitStopReport,
  ReferenceLap,
  ReferenceLapsSnapshot,
} from '@irdashies/types';
import { TrackLocation } from '../../../types/irSdk/enums';
import type { PitStopDetector, PlayerStopProgress } from './PitStopDetector';
import { type PitSession, round } from './PitSession';
import {
  forwardPct,
  lapSeconds,
  median,
  projectTraffic,
  rejoinOffset,
  rejoinSplitSeconds,
  spanSeconds,
  wrap01,
  type RaceField,
  type Traffic,
} from './pitStopModel';

const MAX_OPPONENT_STOPS = 15;
const PACE_AGREEMENT = 0.02;
const NO_AROUND: Traffic = {
  ahead: null,
  behind: null,
  aheadGap: null,
  behindGap: null,
};

export interface TrafficPlan {
  heldTraffic?: PitRejoinTraffic;
  heldAt?: 'repair' | 'release';
  refreshTraffic?: boolean;
  serviceChanged?: boolean;
}
// Copy only the published display fields. Never retain an entire snapshot
// (including the previous stop's order) or mutable detector state.
export function displayTraffic(p: PitRejoinProjection): PitRejoinTraffic {
  return {
    position: p.position,
    classTraffic: p.classTraffic,
    trafficUncertain: p.trafficUncertain,
    aheadCarIdx: p.aheadCarIdx,
    aheadGapSeconds: p.aheadGapSeconds,
    behindCarIdx: p.behindCarIdx,
    behindGapSeconds: p.behindGapSeconds,
  };
}

export type Include = (carIdx: number) => boolean;

/** Tracks progress, reference laps and rival pace in the current session. */
export class RejoinTraffic {
  readonly fractions: number[] = [];
  private readonly completedLaps: number[] = [];
  private readonly missingLapTime: boolean[] = [];
  private readonly recentMedians = new WeakMap<readonly number[], number>();
  private readonly opponentStops = new Map<
    number,
    { stops: number[]; typical: number }
  >();
  private referenceVersion = -1;
  bestLaps = new Map<number, ReferenceLap>();
  private classLaps = new Map<number, ReferenceLap>();
  race?: RaceField;
  lastTraffic: Traffic = NO_AROUND;
  private entryGaps = new Float64Array(0);
  private projectedPasses = new Uint8Array(0);

  constructor(
    private readonly session: Readonly<PitSession>,
    private readonly detector: PitStopDetector,
    private readonly lapTimes?: () => LapTimesSnapshot | undefined
  ) {}

  resetProgress() {
    this.clearForecast();
    this.entryGaps.fill(NaN);
    this.projectedPasses.fill(0);
    this.fractions.length =
      this.completedLaps.length =
      this.missingLapTime.length =
        0;
    this.race = undefined;
    this.opponentStops.clear();
  }

  clearForecast() {
    this.lastTraffic = NO_AROUND;
  }

  affectsRejoin(idx: number, plan: TrafficPlan) {
    const player = this.race?.classOf(this.session.playerCarIdx);
    if (player === undefined || this.race?.classOf(idx) !== player)
      return false;
    const pair = plan.heldTraffic?.classTraffic;
    return (
      pair?.ahead === idx || pair?.behind === idx || !!this.projectedPasses[idx]
    );
  }

  clearReferences() {
    this.bestLaps.clear();
    this.classLaps.clear();
    this.referenceVersion = -1;
  }

  rememberStop(classId: number, seconds: number) {
    const stops = this.opponentStops.get(classId)?.stops ?? [];
    stops.push(seconds);
    if (stops.length > MAX_OPPONENT_STOPS) stops.shift();
    this.opponentStops.set(classId, {
      stops,
      typical: median(stops) ?? seconds,
    });
  }

  updateField(
    snapshot: ReferenceLapsSnapshot | undefined,
    surfaces: readonly number[],
    racing: boolean
  ) {
    this.race = racing
      ? {
          completed: this.completedLaps,
          playerIdx: this.session.playerCarIdx,
          classOf: (idx) => {
            const car = this.session.cars.get(idx);
            return car &&
              !car.ignored &&
              surfaces[idx] !== TrackLocation.NotInWorld
              ? car.carClassId
              : undefined;
          },
        }
      : undefined;
    if (!snapshot || snapshot.version === this.referenceVersion) return;
    this.referenceVersion = snapshot.version;
    this.bestLaps = new Map(snapshot.bestLaps);
    this.classLaps = new Map(snapshot.persistedLaps);
  }

  /** Keep the SDK frame immutable and use the same crossing for stops and traffic. */
  updateProgress(
    pcts: readonly number[],
    completed: readonly number[] | undefined,
    surfaces: readonly number[],
    continuous: boolean,
    inStop: boolean,
    lastLapTimes: readonly number[] | undefined
  ) {
    this.fractions.length = this.completedLaps.length = pcts.length;
    for (let i = 0; i < pcts.length; i++) {
      this.missingLapTime[i] = (lastLapTimes?.[i] ?? 1) <= 0;
      const pct = pcts[i];
      const lap = completed?.[i] ?? -1;
      const present = surfaces[i] !== TrackLocation.NotInWorld;
      // LapCompleted can tick before LapDistPct wraps. Hold the old count
      // only at the line, with a preceding sample on the same approach.
      const early =
        continuous &&
        present &&
        pct >= 0.999 &&
        this.fractions[i] >= 0.98 &&
        this.completedLaps[i] >= 0 &&
        lap === this.completedLaps[i] + 1;
      // Sub-metre negative fractions occur at the line. -1 is still missing.
      const fraction = present && pct < 0 && pct >= -0.0001 ? 0 : pct;
      // Reversing into a stall across the line can add a phantom lap.
      // Count forward and backward crossings between continuous samples
      // during the stop, including on short circuits with long pit lanes.
      if (
        i === this.session.playerCarIdx &&
        inStop &&
        continuous &&
        present &&
        lap >= 0 &&
        fraction >= 0 &&
        this.fractions[i] >= 0 &&
        this.completedLaps[i] >= 0
      ) {
        this.completedLaps[i] += Math.round(this.fractions[i] - fraction);
      } else {
        this.completedLaps[i] = !present ? -1 : early ? lap - 1 : lap;
      }
      this.fractions[i] = fraction;
    }
  }

  private segmentPace(
    carIdx: number,
    ref: ReferenceLap,
    fraction: number
  ): number | null {
    const end = this.fractions[carIdx];
    const start = wrap01(end - fraction);
    const elapsed = this.detector.greenSecondsSince(carIdx, start);
    if (elapsed === null) return null;
    const expected = spanSeconds(ref, start, end);
    return expected && expected > 0
      ? (elapsed * lapSeconds(ref)) / expected
      : null;
  }

  private cleanPace(
    carIdx: number,
    laps: LapTimesSnapshot | undefined,
    inStop = false
  ): number {
    const samples = laps?.cleanLapTimeHistory?.[carIdx];
    if (!samples?.length) return 0;
    // LapTimesProcessor replaces a car's array only when it adds a clean lap.
    let base = this.recentMedians.get(samples);
    if (base === undefined) {
      base = median(samples.slice(-5)) ?? 0;
      this.recentMedians.set(samples, base);
    }
    const ref =
      carIdx === this.session.playerCarIdx
        ? undefined
        : this.bestLaps.get(carIdx);
    // After a tow the SDK can invalidate the last lap while the clean
    // history still describes the old stint. Wait for half a green lap.
    if (ref && this.missingLapTime[carIdx]) {
      const half = this.segmentPace(carIdx, ref, 0.5);
      return half !== null && half >= base * 0.85 && half <= base * 1.15
        ? half
        : base;
    }
    if (samples.length < 3) return base;
    const latest = samples[samples.length - 1];
    // If a pit or invalid lap intervened, the last clean lap belongs to
    // an earlier stint. Don't extrapolate its trend into the new one.
    const lastRecorded = laps?.lapTimeHistory[carIdx]?.at(-1);
    if (lastRecorded !== undefined && latest !== lastRecorded) return base;
    const previous = samples[samples.length - 2];
    // A field accelerating out of the start can take several laps to settle.
    // Require two substantial improvements before dropping the slower laps.
    if (
      previous > latest * 1.05 &&
      samples[samples.length - 3] > previous * 1.05
    ) {
      // A pack still spreading out can already be quicker than its last
      // timed lap. Blend only a full green circuit, not a single sector.
      if (carIdx === this.session.playerCarIdx) return latest;
      const rolling = this.detector.greenLapSeconds(carIdx);
      return rolling !== null && rolling < latest && rolling > latest * 0.9
        ? (latest + rolling) / 2
        : latest;
    }

    if (carIdx === this.session.playerCarIdx) return base;
    const car = this.session.cars.get(carIdx);
    const player = this.session.cars.get(this.session.playerCarIdx);
    // Faster classes can clear a pack and resume free running. Require
    // agreement over two distances before extrapolating the change.
    const fasterClass =
      ref &&
      car &&
      player &&
      car.carClassId !== player.carClassId &&
      car.classEstLapSeconds > 0 &&
      car.classEstLapSeconds < player.classEstLapSeconds;
    if (latest === base && !fasterClass) return base;
    // While stopped, a single corner can repeatedly swap close class rivals.
    // Prefer a full rolling lap when there is one. Other classes can still
    // clear traffic quickly, so keep their shorter pace samples.
    const rolling =
      !ref || (inStop && car?.carClassId === player?.carClassId)
        ? this.detector.greenLapSeconds(carIdx)
        : null;
    const pace = rolling ?? (ref ? this.segmentPace(carIdx, ref, 0.25) : null);
    if (pace === null || !(pace > latest * 0.9 && pace < latest * 1.1))
      return base;
    if (fasterClass && pace < base) {
      // The quarter and half lap overlap. A quick sector can skew both,
      // so check the last full circuit as well when it was uninterrupted.
      const full = this.detector.greenLapSeconds(carIdx);
      if (full !== null && Math.abs(full - pace) > PACE_AGREEMENT * full)
        return base;
      const half = this.segmentPace(carIdx, ref, 0.5);
      if (
        half !== null &&
        half < base &&
        Math.abs(half - pace) <= PACE_AGREEMENT * half
      )
        return half;
    }
    // Bound the trend by the two full-lap estimates. A rolling lap overlaps
    // the last recorded lap, so give it only half the weight of a fresh split.
    const bounded = Math.max(
      Math.min(latest, base),
      Math.min(Math.max(latest, base), pace)
    );
    return rolling === null ? bounded : (base + bounded) / 2;
  }

  /**
   * Cars around the rejoin point when the player gets there, each moved at its
   * own pace: its recent laps, or its class estimate scaled to the player's
   * pace against the player's class estimate.
   */
  private projectedTraffic(
    include: Include,
    offsetPct: number | null,
    lossSeconds: number,
    rejoinPct: number | null,
    reference: ReferenceLap | null,
    fallbackLap: number | null,
    plan: TrafficPlan | null,
    pitLossSeconds?: (carIdx: number) => number | null,
    tieSeconds = 0,
    pitNeighbour?: Include
  ): Traffic {
    const pcts = this.fractions;
    const player = this.session.cars.get(this.session.playerCarIdx);
    if (offsetPct === null || !player) return NO_AROUND;

    const laps = this.lapTimes?.();
    const ownPace = this.cleanPace(this.session.playerCarIdx, laps);
    const playerPace =
      ownPace > 0
        ? ownPace
        : reference
          ? reference.finishTime - reference.startTime
          : (fallbackLap ?? 0);
    const scale =
      player.classEstLapSeconds > 0
        ? playerPace / player.classEstLapSeconds
        : 1;
    if (this.entryGaps.length < pcts.length) {
      const next = new Float64Array(pcts.length).fill(NaN);
      next.set(this.entryGaps);
      this.entryGaps = next;
    }
    if (!plan && this.projectedPasses.length < pcts.length)
      this.projectedPasses = new Uint8Array(pcts.length);
    const traffic = projectTraffic({
      projectedPasses: plan ? undefined : this.projectedPasses,
      race: this.race,
      sameClass: (idx) =>
        this.session.cars.get(idx)?.carClassId === player.carClassId,
      playerPct: pcts[this.session.playerCarIdx],
      offsetPct,
      lossSeconds,
      exitPct: rejoinPct,
      reference,
      fallbackLapSeconds: fallbackLap,
      playerLapSeconds: playerPace,
      carPcts: pcts,
      pitLossSeconds,
      pitNeighbour,
      previous: this.lastTraffic,
      tieSeconds,
      entryGaps:
        rejoinPct === null || plan?.serviceChanged ? undefined : this.entryGaps,
      inStop: !!plan,
      segmentSeconds: (carIdx, end, expected, pace) => {
        const rolling = this.detector.greenLapSeconds(carIdx);
        if (rolling === null) return null;
        const elapsed = this.detector.greenSecondsSince(carIdx, end);
        if (elapsed === null) return null;
        const ref = this.bestLaps.get(carIdx);
        return rejoinSplitSeconds(
          expected,
          pace,
          rolling,
          elapsed,
          ref ? spanSeconds(ref, pcts[carIdx], end) : null
        );
      },
      carLapSeconds: (carIdx) => {
        const own = this.cleanPace(carIdx, laps, !!plan);
        if (own > 0) return own;
        const estimate = this.session.cars.get(carIdx)?.classEstLapSeconds ?? 0;
        return estimate > 0 ? estimate * scale : 0;
      },
      include,
    });
    traffic.aheadGap = round(traffic.aheadGap, 2);
    traffic.behindGap = round(traffic.behindGap, 2);
    if (traffic.classTraffic) {
      traffic.classTraffic.aheadGap = round(traffic.classTraffic.aheadGap, 2);
      traffic.classTraffic.behindGap = round(traffic.classTraffic.behindGap, 2);
    }
    return traffic;
  }

  fallbackLap(): number | null {
    const nominal = this.session.cars.get(
      this.session.playerCarIdx
    )?.classEstLapSeconds;
    if (nominal) return nominal;
    const pace = this.cleanPace(this.session.playerCarIdx, this.lapTimes?.());
    return Number.isFinite(pace) && pace > 1 ? pace : null;
  }

  referenceSource(): NonNullable<PitStopReport['validation']>['reference'] {
    if (this.bestLaps.has(this.session.playerCarIdx)) return 'session';
    if (this.session.personal) return 'personalBest';
    const player = this.session.cars.get(this.session.playerCarIdx);
    if (player && this.classLaps.has(player.carClassId)) return 'class';
    return this.detector.playerReference(this.session.playerCarIdx)
      ? 'observed'
      : 'nominal';
  }

  referenceFor(carIdx: number): ReferenceLap | null {
    const car = this.session.cars.get(carIdx);
    return (
      this.bestLaps.get(carIdx) ??
      (carIdx === this.session.playerCarIdx ? this.session.personal : null) ??
      (car ? this.classLaps.get(car.carClassId) : undefined) ??
      this.detector.playerReference(carIdx)
    );
  }

  actual(include: Include, plan: TrafficPlan | null = null) {
    return this.projectedTraffic(
      include,
      0,
      0,
      null,
      this.referenceFor(this.session.playerCarIdx),
      this.fallbackLap(),
      plan
    );
  }

  projectRejoin(input: {
    plan: TrafficPlan | null;
    entryPosition?: PitRejoinPosition;
    maxStopSeconds: number;
    laneSeconds: number;
    serviceSeconds: number;
    time: number;
    losses: { mid: number; near: number; far: number; leaveNow?: number };
    include: Include;
    reference: ReferenceLap | null;
    fallbackLap: number | null;
    rejoinPct: number | null;
    state: PitStopEstimateSnapshot['state'];
    stopNeeded: boolean | null;
    inStop: boolean;
    progress?: PlayerStopProgress;
  }): PitStopEstimateSnapshot {
    const { losses, reference, fallbackLap, plan } = input;
    const pcts = this.fractions;
    const playerPct = pcts[this.session.playerCarIdx];
    const offset = (loss: number) =>
      rejoinOffset(playerPct, loss, reference, fallbackLap);
    const mid = offset(losses.mid);
    const near = offset(losses.near);
    const far = offset(losses.far);
    const project = (loss: number, placement: typeof mid, tieSeconds: number) =>
      this.projectedTraffic(
        input.include,
        placement?.offsetPct ?? null,
        loss,
        input.rejoinPct,
        reference,
        fallbackLap,
        plan,
        (idx) => {
          const stop = this.detector.opponentStop(idx);
          if (
            !stop ||
            idx === this.session.playerCarIdx ||
            stop.stationary > input.maxStopSeconds
          )
            return null;
          const car = this.session.cars.get(idx);
          if (!car || car.ignored) return null;
          const driven = reference
            ? spanSeconds(reference, stop.windowStartPct, pcts[idx])
            : fallbackLap &&
              forwardPct(stop.windowStartPct, pcts[idx]) * fallbackLap;
          if (driven === null) return null;
          const expected =
            this.opponentStops.get(car.carClassId)?.typical ??
            input.serviceSeconds;
          const stationary = this.detector.leftStall(idx)
            ? stop.stationary
            : Math.max(stop.stationary, expected);
          const lost = input.time - stop.windowStartTime - driven;
          return Math.max(0, input.laneSeconds + stationary - lost);
        },
        tieSeconds,
        // Count all known pit delays for position, but only name a pitting
        // rival in the release forecast once it has also left its stall.
        input.progress?.leftStall
          ? (idx) => this.detector.leftStall(idx)
          : undefined
      );
    const traffic = project(
      losses.mid,
      mid,
      // Cap close calls at one second and let the band shrink to zero
      // as the car reaches the measurement point. Never bias actual results.
      input.inStop ? Math.min(1, (losses.far - losses.near) / 2) : 0
    );
    const entry = input.inStop ? input.entryPosition : undefined;
    const projection = (
      traffic: Traffic,
      loss: number,
      observed = false
    ): PitRejoinProjection => {
      const position =
        entry && traffic.position
          ? {
              ...traffic.position,
              classBefore: entry.classBefore,
              overallBefore: entry.overallBefore,
            }
          : traffic.position;
      // Each repair choice has its own lane uncertainty, independent of
      // the time the driver chooses to spend on optional repairs.
      const nearer = (losses.leaveNow ?? losses.mid) - losses.near;
      const farther = losses.far - losses.mid;
      // A neighbour inside the loss band can switch sides. Reuse the signed
      // gaps from the centre projection instead of scanning the field again.
      const uncertain = (pair: PitRejoinNeighbours) =>
        !observed &&
        ((pair.aheadGap !== null && pair.aheadGap <= nearer) ||
          (pair.behindGap !== null && pair.behindGap <= farther));
      const rivals = traffic.classTraffic;
      return {
        position,
        trafficUncertain: uncertain(traffic),
        classTraffic: rivals && {
          ...rivals,
          uncertain: uncertain(rivals),
          aheadGap: round(rivals.aheadGap, 1),
          behindGap: round(rivals.behindGap, 1),
        },
        aheadCarIdx: traffic.ahead,
        aheadGapSeconds: round(traffic.aheadGap, 1),
        behindCarIdx: traffic.behind,
        behindGapSeconds: round(traffic.behindGap, 1),
        lossSeconds: round(loss, 1),
      };
    };
    const leave = losses.leaveNow;
    const leaveNow =
      leave === undefined
        ? undefined
        : projection(project(leave, offset(leave), 0), leave);
    const live = projection(traffic, losses.mid);
    const { progress } = input;
    let fuelTraffic: PitRejoinTraffic | undefined;
    if (progress && plan) {
      if (progress.exitPct !== null) {
        // Once back on track, report the observed order even if the map
        // is still fading out a residual lane-time error.
        const actual = this.projectedTraffic(
          input.include,
          0,
          0,
          null,
          reference,
          fallbackLap,
          plan
        );
        fuelTraffic = displayTraffic(projection(actual, 0, true));
      } else {
        // If the menu changes to a repair decision, the original estimate
        // omits that wait. Hold the new finish order through the end of
        // repairs. The alternative "leave now" continues to move with time.
        const stage = progress.leftStall
          ? 'release'
          : leaveNow && !plan.heldAt
            ? 'repair'
            : plan.heldAt;
        // A confirmed rival stop can change order between these milestones.
        // Reuse the live projection once, then hold the new gaps steady.
        if (stage !== plan.heldAt || plan.refreshTraffic) {
          plan.heldTraffic = displayTraffic(live);
          plan.heldAt = stage;
          plan.refreshTraffic = false;
        }
        fuelTraffic = plan.heldTraffic;
      }
    }
    this.lastTraffic = traffic;
    return {
      state: input.state,
      ...live,
      fuelTraffic,
      leaveNow,
      offsetPct: round(mid?.offsetPct ?? null, 4),
      offsetNearPct: round(near?.offsetPct ?? null, 4),
      offsetFarPct: round(far?.offsetPct ?? null, 4),
      lapsLost: mid?.lapsLost ?? 0,
      fuelStopNeeded: input.stopNeeded,
      inStop: input.inStop,
      sessionNum: this.session.sessionNum,
      version: 0,
    };
  }
}
