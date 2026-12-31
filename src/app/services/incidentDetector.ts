import type {
  Incident,
  IncidentThresholds,
  CarIncidentState,
  IncidentDebugSnapshot,
} from '../../types/raceControl';
import { IncidentPace } from './incidentPace';
import type { ReferenceLapsSnapshot, RaceFinishTiming } from '@irdashies/types';
import { IncidentType } from '../../types/raceControl';
import {
  TrackLocation,
  GlobalFlags,
  SessionState,
} from '../../types/irSdk/enums';
import logger from '../logger';
import {
  baselineSpeed,
  measureDeceleration,
  SPEED_BASELINE_S,
} from './speedBaseline';

/**
 * How far apart in time two cars' incidents can be and still be treated as one
 * contact. Generous on purpose: in a real collision one car often spins
 * immediately while the other runs on and only leaves the road a second or two
 * later.
 */
const CONTACT_WINDOW_S = 3;
/** How far apart on track, in metres, two cars can be and still be paired. */
const CONTACT_DISTANCE_M = 30;
/**
 * Contact is only inferred when at least one of the pair actually lost speed.
 * Two cars running wide at the same corner at unchanged pace have not hit each
 * other — they have both just missed the apex, which is a routine off-track.
 */
const CONTACT_SPEED_LOSS_RATIO = 0.7;
/** Half-life of the peak-speed decay, so it reflects the last couple of seconds. */
const PEAK_SPEED_HALF_LIFE_S = 1.5;
/**
 * Frames of per-car history kept for incident debug snapshots (dev only).
 * At ~20Hz this is roughly 3 seconds. Ten frames — half a second — consistently
 * showed only the aftermath: a spun car was already accelerating away again by
 * the time the snapshot began, so the impact itself was never in the capture.
 */
const FRAME_HISTORY_LENGTH = 60;
/** Remote positions may repeat briefly; only a full second implies a stop. */
const STATIONARY_SAMPLE_DELAY_S = 1;
// A car braking normally on track can be lifted shortly after coming to
// rest. The observed tow arrived ~1.5s after crossing the slow threshold.
// Leave a sample of margin at 5 Hz. A sharper stop can be a low-speed hit
// below the impact floor.
const BRAKING_RATE_KMH_PER_SEC = 45;
const GRADUAL_STOP_CONFIRM_S = 1.75;
/** Position history kept: two baselines back to back, plus margin. */
const IMPACT_WINDOW_S = SPEED_BASELINE_S * 2 + 0.5;
/**
 * How long the impact condition must hold before it is reported. A real impact
 * satisfies it for roughly a baseline; a single bad position reading does not
 * survive the next frame.
 */
const IMPACT_CONFIRM_S = 0.1;
/**
 * Fastest reading treated as real. A tow, a reset to pits, or any other jump in
 * lapDistPct derives a speed no car can reach, and the next ordinary tick then
 * looks like a deceleration of thousands of km/h/s.
 */
const MAX_PLAUSIBLE_SPEED_KMH = 450;

/**
 * Strength from which an LMU contact is a crash by itself. In recorded sessions
 * three cars in four stopped after one this hard, and one in three after a
 * weaker one that still counts as contact.
 */
const LMU_CRASH_STRENGTH = 1500;
/** Contact strength that is enough to believe a stop that follows it. */
const LMU_CONTACT_STRENGTH = 300;
/** How long after contact, or a reported crash, a stop counts as its result. */
const LMU_CONTACT_STOP_S = 15;
/** A contact older than this was not made by the car seen now. */
const LMU_CONTACT_MAX_AGE_S = 2;
/**
 * LMU drivers pull over and return to the garage from the track. Most who do
 * are gone within this long of stopping, so a stop waits to see.
 */
const LMU_GARAGE_WAIT_S = 8;

/** What only LMU says about its cars. Every array is indexed by CarIdx. */
export interface LmuIncidentSignals {
  /** The session has ended for every car. */
  sessionOver: boolean;
  /** Above 0 once a car has finished, retired or been disqualified. */
  finishStatus: readonly number[];
  penalties?: readonly number[];
  /** Session time and strength of the latest contact, -1 without one. */
  contactTimes?: readonly number[];
  contactStrengths?: readonly number[];
}

interface TelemetrySnapshot {
  referenceLaps?: ReferenceLapsSnapshot;
  trackWetness?: number;
  sessionFlags?: number;
  sessionTime: number;
  sessionNum: number;
  sessionState: number;
  replayFrameNum: number;
  carIdxLapDistPct: number[];
  carIdxLap: number[];
  carIdxTrackSurface: number[];
  carIdxSessionFlags: number[];
  carIdxOnPitRoad: boolean[];
  raceFinishTimings?: readonly (RaceFinishTiming | null)[];
  /** Direct speed from LMU. Missing for iRacing and -1 for unavailable cars. */
  carIdxSpeedMs?: readonly number[];
  /** Present for LMU only, and what turns its rules on. */
  lmu?: LmuIncidentSignals;
}

type IncidentListener = (incident: Incident) => void;

export class IncidentDetector {
  private readonly pace = new IncidentPace();
  private carStates = new Map<number, CarIncidentState>();
  private listeners = new Set<IncidentListener>();
  private sessionDrivers = new Map<
    number,
    {
      name: string;
      carNumber: string;
      teamName: string;
      isPaceCar: boolean;
      classId: number;
      isSpectator: boolean;
    }
  >();
  private isDev: boolean;
  private frameBuffers = new Map<
    number,
    IncidentDebugSnapshot['frameHistory']
  >();
  /**
   * Most recent incident-worthy moment per car, used to infer car-to-car
   * contact. Only the latest is kept, so this is bounded by field size and
   * needs no pruning; it is cleared with carStates on a session change.
   */
  private lastAnomaly = new Map<
    number,
    { sessionTime: number; lapDistPct: number; lostSpeed: boolean }
  >();
  private lastSubSessionId: string | null = null;
  private lastSessionNum: number | null = null;
  /**
   * SessionNum -> session type ('Race', 'Practice', 'Open Qualify', ...).
   * Diagnostics only: detection is deliberately not gated on session type, so
   * this exists to name the phase in the log and nothing more.
   */
  private sessionTypesByNum = new Map<number, string>();

  constructor(
    private thresholds: IncidentThresholds,
    isDev: boolean
  ) {
    this.isDev = isDev;
  }

  updateThresholds(thresholds: IncidentThresholds) {
    this.thresholds = thresholds;
  }

  /**
   * Forces every car to re-seed from the next frame without losing cooldowns
   * or the driver roster. Used after a replay rewind, where the previous
   * frame's position and time are no longer adjacent to the next one.
   */
  reseedCarStates(resume?: TelemetrySnapshot): void {
    this.pace.reset();
    for (const [carIdx, state] of this.carStates) {
      state.recoverySince = null;
      state.hasPrevFrame = false;
      // A pending stop already met the slow duration before review. Keep
      // its timer only at the same on-track position. Clear the position
      // history so confirmation still requires a fresh speed reading.
      const sameStop =
        state.towCheck === 'pending' &&
        resume?.carIdxTrackSurface[carIdx] === TrackLocation.OnTrack &&
        !resume.carIdxOnPitRoad[carIdx] &&
        resume.carIdxLapDistPct[carIdx] === state.prevLapDistPct;
      if (!sameStop) {
        if (state.towCheck === 'pending') state.recentPeakSpeed = 0;
        state.slowSinceSessionTime = null;
        state.towCheck = null;
      }
      // slowReported stays latched. It cannot be re-derived from a single
      // seeded frame, so clearing it lets an already-reported stopped car
      // fire a second Crash after a rewind. The car re-arms it when it moves.
      state.lastOffTrackTime = null;
      state.offTrackSinceSessionTime = null;
      state.onPitRoadSinceSessionTime = null;
      state.unconfirmedPitJump = false;
      state.recentPositions.length = 0;
      state.impactPendingSince = null;
    }
  }

  /**
   * Drops per-car detection state: speed history, debounce counters and
   * cooldowns. The driver roster and session-type map are session facts rather
   * than detection state, so they survive.
   *
   * Returns how many car states were dropped, for logging.
   */
  resetCarStates(): number {
    const cleared = this.carStates.size;
    this.carStates.clear();
    this.pace.reset();
    this.frameBuffers.clear();
    this.lastAnomaly.clear();
    return cleared;
  }

  updateSession(
    session: {
      WeekendInfo?: {
        SubSessionID?: number | string;
      };
      SessionInfo?: {
        Sessions?: { SessionNum?: number; SessionType?: string }[];
      };
      DriverInfo?: {
        Drivers?: {
          CarIdx: number;
          UserName: string;
          CarNumber: string;
          TeamName: string;
          CarIsPaceCar: number;
          SimCarClassID?: number;
          CarClassID?: number;
          IsSpectator?: number;
        }[];
      };
    },
    sessionNum?: number
  ) {
    const subSessionId =
      session.WeekendInfo?.SubSessionID != null
        ? String(session.WeekendInfo.SubSessionID)
        : null;
    const effectiveSessionNum = sessionNum ?? null;

    const sessionChanged =
      this.lastSubSessionId !== null &&
      subSessionId !== null &&
      this.lastSubSessionId !== subSessionId;
    const phaseChanged =
      this.lastSessionNum !== null &&
      effectiveSessionNum !== null &&
      this.lastSessionNum !== effectiveSessionNum;
    const phaseResolved =
      this.lastSubSessionId !== null &&
      this.lastSessionNum === null &&
      effectiveSessionNum !== null;
    const isFirstUpdate =
      this.lastSubSessionId === null && this.lastSessionNum === null;
    const shouldReset =
      sessionChanged || phaseChanged || phaseResolved || isFirstUpdate;

    // Always refresh driver map (cheap; handles late joiners / roster changes)
    const prevDrivers = this.sessionDrivers.size;
    this.sessionDrivers.clear();
    session.DriverInfo?.Drivers?.forEach((d) => {
      this.sessionDrivers.set(d.CarIdx, {
        name: d.UserName,
        carNumber: d.CarNumber,
        teamName: d.TeamName,
        isPaceCar: d.CarIsPaceCar === 1,
        classId: d.SimCarClassID ?? d.CarClassID ?? -1,
        isSpectator: d.IsSpectator === 1,
      });
    });

    this.sessionTypesByNum.clear();
    session.SessionInfo?.Sessions?.forEach((s) => {
      if (s.SessionNum != null && s.SessionType) {
        this.sessionTypesByNum.set(s.SessionNum, s.SessionType);
      }
    });

    const phaseName =
      effectiveSessionNum != null
        ? (this.sessionTypesByNum.get(effectiveSessionNum) ?? 'unknown')
        : 'unknown';

    if (shouldReset) {
      const prevCarStates = this.resetCarStates();

      if (isFirstUpdate) {
        logger.info(
          `[IncidentDetector] updateSession: initial load subSession=${subSessionId ?? '(none)'} sessionNum=${effectiveSessionNum ?? '(none)'} (${phaseName}); ${prevDrivers}→${this.sessionDrivers.size} drivers`
        );
      } else {
        logger.info(
          `[IncidentDetector] updateSession: RESET ${this.lastSubSessionId ?? '(none)'}/${this.lastSessionNum ?? '(none)'} → ${subSessionId ?? '(none)'}/${effectiveSessionNum ?? '(none)'} (${phaseName}); cleared ${prevCarStates} carStates; ${prevDrivers}→${this.sessionDrivers.size} drivers`
        );
      }
    } else if (prevDrivers !== this.sessionDrivers.size) {
      // Re-publish with no session change — carStates/frameBuffers are
      // preserved. iRacing republishes the session YAML roughly once a second,
      // so this only logs when the driver roster actually moved; logging every
      // republish buried the incident stream in the dev console.
      logger.debug(
        `[IncidentDetector] updateSession: roster changed ${prevDrivers}→${this.sessionDrivers.size} drivers (subSession=${subSessionId ?? '(none)'} sessionNum=${effectiveSessionNum ?? '(none)'})`
      );
    }

    if (subSessionId !== null) this.lastSubSessionId = subSessionId;
    if (effectiveSessionNum !== null) {
      this.lastSessionNum = effectiveSessionNum;
    }
  }

  onIncident(cb: IncidentListener) {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private getOrCreateState(carIdx: number): CarIncidentState {
    if (!this.carStates.has(carIdx)) {
      this.carStates.set(carIdx, {
        prevTrackSurface: TrackLocation.OnTrack,
        prevSessionFlags: 0,
        prevOnPitRoad: false,
        prevLapDistPct: 0,
        prevSessionTime: 0,
        lastPositionChangeSessionTime: 0,
        currentAvgSpeed: 0,
        recentPositions: [],
        recentPeakSpeed: 0,
        impactPendingSince: null,
        slowSinceSessionTime: null,
        relativeSlow: false,
        crashActive: false,
        recoverySince: null,
        towCheck: null,
        lastOffTrackTime: null,
        offTrackSinceSessionTime: null,
        onPitRoadSinceSessionTime: null,
        unconfirmedPitJump: false,
        pitEntryReported: false,
        offTrackReported: false,
        slowReported: false,
        lastIncidentTime: {} as Record<string, number>,
        hasPrevFrame: false,
      });
    }
    const state = this.carStates.get(carIdx);
    if (!state)
      throw new Error(`CarIncidentState missing for carIdx ${carIdx}`);
    return state;
  }

  private isCoolingDown(
    state: CarIncidentState,
    type: IncidentType,
    sessionTime: number
  ): boolean {
    const last = state.lastIncidentTime[type];
    return (
      last !== undefined && sessionTime - last < this.thresholds.cooldownSeconds
    );
  }

  /**
   * Looks for another car that had an incident-worthy moment close by in both
   * time and track position, which is the best available proxy for contact —
   * iRacing's telemetry exposes no collision flag.
   *
   * Deliberately loose: cars involved in the same incident are often seconds
   * apart, because one may spin immediately while the other carries on and
   * only leaves the road later. A tight window misses those entirely. The cost
   * is that two cars independently running wide at the same corner can be
   * paired, which is why the evidence says "likely contact" rather than
   * asserting it.
   */
  /**
   * True when the car is meaningfully slower than it was a moment ago. Used to
   * tell a car that was hit from one that simply ran wide at unchanged pace.
   */
  private hasLostSpeed(state: CarIncidentState): boolean {
    if (state.recentPeakSpeed <= 0) return false;
    return (
      state.currentAvgSpeed < state.recentPeakSpeed * CONTACT_SPEED_LOSS_RATIO
    );
  }

  /** Remembers where and when a car got into trouble, for contact pairing. */
  private recordAnomaly(
    carIdx: number,
    sessionTime: number,
    lapDistPct: number,
    lostSpeed: boolean
  ) {
    this.lastAnomaly.set(carIdx, { sessionTime, lapDistPct, lostSpeed });
  }

  private findContactPartner(
    carIdx: number,
    sessionTime: number,
    lapDistPct: number,
    trackLengthM: number,
    lostSpeed: boolean
  ): { name: string; carNumber: string } | null {
    if (!trackLengthM) return null;
    const maxPctApart = CONTACT_DISTANCE_M / trackLengthM;

    for (const [otherIdx, anomaly] of this.lastAnomaly) {
      if (otherIdx === carIdx) continue;
      if (Math.abs(sessionTime - anomaly.sessionTime) > CONTACT_WINDOW_S)
        continue;

      // Proximity alone pairs cars that independently ran wide at the same
      // corner, which happens constantly at some tracks. Require that the
      // incident actually cost somebody speed.
      if (!lostSpeed && !anomaly.lostSpeed) continue;

      // Shortest way round the lap, so cars either side of the start/finish
      // line still register as adjacent.
      let gap = Math.abs(lapDistPct - anomaly.lapDistPct);
      if (gap > 0.5) gap = 1 - gap;
      if (gap > maxPctApart) continue;

      const driver = this.sessionDrivers.get(otherIdx);
      if (!driver || driver.isPaceCar || driver.isSpectator) continue;
      return { name: driver.name, carNumber: driver.carNumber };
    }
    return null;
  }

  private pushFrameHistory(
    carIdx: number,
    entry: IncidentDebugSnapshot['frameHistory'][number]
  ) {
    // The rolling per-car buffer is the expensive half of the debug capture -
    // an object per car per frame, retained 60 deep. The snapshot itself is
    // built for every incident so the evidence and thresholds behind a call
    // are always available; only the frame trace is development-only.
    if (!this.isDev) return;
    const buf = this.frameBuffers.get(carIdx) ?? [];
    buf.push(entry);
    if (buf.length > FRAME_HISTORY_LENGTH) buf.shift();
    this.frameBuffers.set(carIdx, buf);
  }

  /**
   * The evidence attached to an incident: what triggered it, the thresholds in
   * force, and the readings behind the call. Built for every incident, not just
   * in dev, so a report can always be explained after the fact.
   */
  private buildDebugSnapshot(
    carIdx: number,
    state: CarIncidentState,
    sessionTime: number,
    trigger: IncidentDebugSnapshot['trigger'],
    evidence: string
  ): IncidentDebugSnapshot {
    const elapsedSince = (since: number | null) =>
      since === null ? 0 : sessionTime - since;
    return {
      trigger,
      evidence,
      thresholds: { ...this.thresholds },
      carStateAtDetection: {
        currentAvgSpeed: state.currentAvgSpeed,
        recentPositions: [...state.recentPositions],
        slowForSeconds: elapsedSince(state.slowSinceSessionTime),
        offTrackForSeconds: elapsedSince(state.offTrackSinceSessionTime),
        prevTrackSurface: state.prevTrackSurface,
        prevSessionFlags: state.prevSessionFlags,
        prevOnPitRoad: state.prevOnPitRoad,
        prevLapDistPct: state.prevLapDistPct,
      },
      frameHistory: [...(this.frameBuffers.get(carIdx) ?? [])],
    };
  }

  private createIncidentBase(
    carIdx: number,
    telemetry: TelemetrySnapshot,
    type: IncidentType
  ): Omit<Incident, 'debug'> {
    const driver = this.sessionDrivers.get(carIdx);
    return {
      id: `${telemetry.sessionNum}-${carIdx}-${telemetry.sessionTime}-${type}`,
      carIdx,
      driverName: driver?.name ?? 'Unknown',
      carNumber: driver?.carNumber ?? '?',
      teamName: driver?.teamName ?? '',
      sessionNum: telemetry.sessionNum,
      sessionTime: telemetry.sessionTime,
      lapNum: telemetry.carIdxLap[carIdx] ?? 0,
      replayFrameNum: telemetry.replayFrameNum,
      type,
      lapDistPct: telemetry.carIdxLapDistPct[carIdx] ?? 0,
      timestamp: Date.now(),
    };
  }

  /** Whether a crash already reported covers what this car is doing now. */
  private isCrashCovered(
    state: CarIncidentState,
    sessionTime: number,
    isLmu: boolean
  ): boolean {
    if (this.isCoolingDown(state, IncidentType.Crash, sessionTime)) return true;
    // An LMU contact is reported as it happens, and the car can slide or roll
    // on for longer than the cooldown.
    const last = state.lastIncidentTime[IncidentType.Crash];
    return (
      isLmu && last !== undefined && sessionTime - last < LMU_CONTACT_STOP_S
    );
  }

  /**
   * Whether an LMU car returning to the garage could still explain this stop.
   * A car that has just hit something is not waited for.
   */
  private awaitsLmuGarage(
    state: CarIncidentState,
    slowFor: number,
    sessionTime: number
  ): boolean {
    const hitSomething =
      state.lmuContactTime !== undefined &&
      sessionTime - state.lmuContactTime < LMU_CONTACT_STOP_S;
    return !hitSomething && slowFor < LMU_GARAGE_WAIT_S;
  }

  private reportCrash(
    carIdx: number,
    state: CarIncidentState,
    snap: TelemetrySnapshot,
    trigger: IncidentDebugSnapshot['trigger'],
    evidence: string
  ): void {
    state.crashActive = !snap.lmu;
    state.recoverySince = null;
    state.lastIncidentTime[IncidentType.Crash] = snap.sessionTime;
    const debug = this.buildDebugSnapshot(
      carIdx,
      state,
      snap.sessionTime,
      trigger,
      evidence
    );
    this.emit({
      ...this.createIncidentBase(carIdx, snap, IncidentType.Crash),
      debug,
    });
    // A car that crashed has lost speed by definition.
    this.recordAnomaly(
      carIdx,
      snap.sessionTime,
      snap.carIdxLapDistPct[carIdx] ?? 0,
      true
    );
  }

  /** Reports a hard LMU contact, and remembers any that could stop the car. */
  private checkLmuContact(
    carIdx: number,
    state: CarIncidentState,
    snap: TelemetrySnapshot,
    onTrack: boolean
  ): void {
    const time = snap.lmu?.contactTimes?.[carIdx] ?? -1;
    if (time < 0 || time === state.lmuContactSeen) return;
    const isNew =
      time > (state.lmuContactSeen ?? 0) &&
      Math.abs(snap.sessionTime - time) < LMU_CONTACT_MAX_AGE_S;
    state.lmuContactSeen = time;
    if (!isNew || !onTrack) return;
    const strength = snap.lmu?.contactStrengths?.[carIdx] ?? 0;
    if (strength >= LMU_CONTACT_STRENGTH)
      state.lmuContactTime = snap.sessionTime;
    if (
      strength >= LMU_CRASH_STRENGTH &&
      !this.isCoolingDown(state, IncidentType.Crash, snap.sessionTime)
    ) {
      this.reportCrash(
        carIdx,
        state,
        snap,
        'impact',
        `Contact of ${strength.toFixed(0)} at ${state.currentAvgSpeed.toFixed(0)} km/h`
      );
    }
  }

  processTelemetry(snap: TelemetrySnapshot, trackLengthM: number) {
    const lmu = snap.lmu;
    const cooldownTime = snap.sessionTime;
    // LMU says who has finished. Its state turns to CoolDown at the flag, with
    // cars still racing to the line.
    const sessionOver = lmu
      ? lmu.sessionOver
      : snap.sessionState === SessionState.CoolDown;
    const numCars = snap.carIdxLapDistPct.length;
    const refs = snap.referenceLaps;
    this.pace.update(
      refs?.sessionNum === snap.sessionNum || refs?.sessionNum === null
        ? refs
        : undefined
    );
    const usePace =
      !lmu &&
      !!refs &&
      snap.sessionState === SessionState.Racing &&
      !(
        (snap.sessionFlags ?? 0) &
        (GlobalFlags.Caution | GlobalFlags.CautionWaving)
      );

    for (let carIdx = 0; carIdx < numCars; carIdx++) {
      const driver = this.sessionDrivers.get(carIdx);
      if (!driver || driver.isPaceCar || driver.isSpectator) continue;
      if (snap.carIdxTrackSurface[carIdx] === TrackLocation.NotInWorld)
        continue;

      const state = this.getOrCreateState(carIdx);
      const surface = snap.carIdxTrackSurface[carIdx] ?? TrackLocation.OnTrack;
      const onPitRoad = snap.carIdxOnPitRoad[carIdx] ?? false;
      if (onPitRoad) state.lastOffTrackTime = null;
      else if (surface === TrackLocation.OffTrack)
        state.lastOffTrackTime = snap.sessionTime;
      const lmuFinished =
        lmu !== undefined &&
        (lmu.sessionOver || (lmu.finishStatus[carIdx] ?? 0) > 0);

      // Seed prev* before detection so a first frame or a replay seek
      // cannot generate a spurious speed or flag change.
      if (!state.hasPrevFrame) {
        state.prevOnPitRoad = onPitRoad;
        state.prevLapDistPct = snap.carIdxLapDistPct[carIdx] ?? 0;
        state.prevSessionTime = snap.sessionTime;
        state.prevTrackSurface = surface;
        state.prevSessionFlags = snap.carIdxSessionFlags[carIdx] ?? 0;
        // Treat a condition that is already true as already reported. Without
        // this, seeding mid-pit-stop (a fresh session, or resuming after a
        // replay) makes a stationary car look like it just entered the pits.
        state.pitEntryReported = onPitRoad;
        state.lmuContactSeen = lmu?.contactTimes?.[carIdx] ?? 0;
        state.lmuPenalties = lmu?.penalties?.[carIdx] ?? 0;
        state.offTrackReported = surface === TrackLocation.OffTrack;
        state.hasPrevFrame = true;
        if (state.towCheck !== 'pending') {
          state.lastPositionChangeSessionTime = snap.sessionTime;
          continue;
        }
        // At the same stop, check any measured speed immediately. Position
        // speed needs a new baseline starting with this frame.
      }

      // Check for relocation before pit detection, including the first pair
      // of frames when the speed history is still empty.
      const deltaTime = snap.sessionTime - state.prevSessionTime;
      const lapDistPct = snap.carIdxLapDistPct[carIdx] ?? 0;
      let jumpPct = lapDistPct - state.prevLapDistPct;
      if (jumpPct < -0.5) jumpPct += 1.0; // wrap-around
      // A catch-up spanning more than a baseline can distort the next
      // deceleration reading, even when all the travel was genuine.
      const distanceM = trackLengthM * Math.abs(jumpPct);
      const positionAge =
        snap.sessionTime - state.lastPositionChangeSessionTime;
      const travelTime =
        positionAge <= SPEED_BASELINE_S ? positionAge : deltaTime;
      const jumped =
        deltaTime > 0 &&
        (distanceM / travelTime) * 3.6 > MAX_PLAUSIBLE_SPEED_KMH;

      // --- Pit entry ---
      // Reports on the edge, not the level: `>=` stays true for every frame the
      // car is on pit road, so without the latch a car parked in its box emits
      // a fresh entry every time the cooldown lapses.
      if (onPitRoad) {
        state.onPitRoadSinceSessionTime ??= snap.sessionTime;
        // A car that has finished drives in to park.
        if (lmuFinished) state.pitEntryReported = true;
        // A zero peak at startup means we haven't measured any movement.
        // Give a delayed first update the full interval. If the pit flag
        // precedes the stall surface, landing in the box without further
        // travel can still confirm that the car was lifted.
        const jumpedAfterPause =
          jumped &&
          state.recentPeakSpeed <= this.thresholds.slowSpeedThreshold &&
          state.prevSessionTime - state.lastPositionChangeSessionTime >=
            STATIONARY_SAMPLE_DELAY_S;
        if (lapDistPct !== state.prevLapDistPct) {
          // Only the first change on pit road is ambiguous. Further travel
          // can confirm a driven entry even if that update was delayed too.
          state.unconfirmedPitJump =
            jumpedAfterPause &&
            state.recentPeakSpeed === 0 &&
            state.lastPositionChangeSessionTime <
              state.onPitRoadSinceSessionTime;
        }
        const relocated =
          (jumpedAfterPause && state.recentPeakSpeed > 0) ||
          (jumped && (distanceM / positionAge) * 3.6 > MAX_PLAUSIBLE_SPEED_KMH);
        if (
          relocated ||
          (surface === TrackLocation.InPitStall &&
            (!state.prevOnPitRoad || state.unconfirmedPitJump))
        ) {
          state.pitEntryReported = true;
        }
        const onPitRoadFor = snap.sessionTime - state.onPitRoadSinceSessionTime;
        if (
          onPitRoadFor >= this.thresholds.pitEntryDurationSeconds &&
          !state.pitEntryReported &&
          !state.unconfirmedPitJump &&
          !this.isCoolingDown(state, IncidentType.PitEntry, cooldownTime)
        ) {
          state.pitEntryReported = true;
          state.lastIncidentTime[IncidentType.PitEntry] = cooldownTime;
          const debug = this.buildDebugSnapshot(
            carIdx,
            state,
            snap.sessionTime,
            'pit-entry',
            `Pit entry detected for car ${carIdx} after ${onPitRoadFor.toFixed(2)}s on pit road`
          );
          this.emit({
            ...this.createIncidentBase(carIdx, snap, IncidentType.PitEntry),
            startedAt: state.onPitRoadSinceSessionTime,
            debug,
          });
        }
      } else {
        state.onPitRoadSinceSessionTime = null;
        state.unconfirmedPitJump = false;
        state.pitEntryReported = false;
      }

      // --- Speed calculation ---
      // Positions are recorded raw and speed is measured across a baseline, so
      // a position that has not refreshed in step with sessionTime costs a
      // small fraction of a long distance rather than distorting one reading.
      if (lapDistPct !== state.prevLapDistPct) {
        state.lastPositionChangeSessionTime = snap.sessionTime;
      }

      // A tow, a reset to pits or a grid placement moves the car without it
      // driving there. History either side of that is not one continuous
      // trajectory, so measuring across the join would invent an enormous
      // acceleration and then an enormous deceleration. Drop it and start over.
      if (jumped) {
        state.lastOffTrackTime = null;
        state.recentPositions.length = 0;
        state.impactPendingSince = null;
        // Whatever the car was doing before it was moved is no longer true
        // of where it is now. Keeping the old peak would make a car set down
        // on the grid look like one that had just been circulating.
        state.recentPeakSpeed = 0;
        state.currentAvgSpeed = 0;
      }

      state.recentPositions.push({
        sessionTime: snap.sessionTime,
        lapDistPct,
      });
      const windowStart = snap.sessionTime - IMPACT_WINDOW_S;
      while (
        state.recentPositions.length > 0 &&
        state.recentPositions[0].sessionTime < windowStart
      ) {
        state.recentPositions.shift();
      }

      // LMU can hold lap distance flat across the start line while the
      // car accelerates. Prefer its independent speed when available.
      const speedMs = snap.carIdxSpeedMs?.[carIdx];
      const measuredKmh =
        typeof speedMs === 'number' &&
        speedMs >= 0 &&
        speedMs * 3.6 <= MAX_PLAUSIBLE_SPEED_KMH
          ? speedMs * 3.6
          : null;
      // Zero travel is only a real 0 km/h once the position has been unchanged
      // long enough that it cannot be a stalled feed. A tow or reset derives a
      // speed no car can reach, and is discarded rather than believed.
      let speedSample = measuredKmh;
      if (speedSample === null) {
        const baseline = baselineSpeed(
          state.recentPositions,
          state.recentPositions.length - 1,
          SPEED_BASELINE_S,
          trackLengthM
        );
        if (
          baseline &&
          baseline.speed <= MAX_PLAUSIBLE_SPEED_KMH &&
          (baseline.speed > 0 ||
            snap.sessionTime - state.lastPositionChangeSessionTime >=
              STATIONARY_SAMPLE_DELAY_S)
        ) {
          speedSample = baseline.speed;
        }
      }
      const hasSpeedSample = speedSample !== null;

      if (speedSample !== null) {
        state.currentAvgSpeed = speedSample;
        // Decays with time rather than with sample count, so a car whose
        // position feed stalls does not hold its peak indefinitely.
        const decay =
          deltaTime > 0 ? Math.pow(0.5, deltaTime / PEAK_SPEED_HALF_LIFE_S) : 1;
        state.recentPeakSpeed = Math.max(
          speedSample,
          state.recentPeakSpeed * decay
        );

        if (
          usePace &&
          !onPitRoad &&
          surface === TrackLocation.OnTrack &&
          !jumped &&
          jumpPct > 0 &&
          deltaTime <= SPEED_BASELINE_S
        ) {
          this.pace.observe(
            carIdx,
            driver.classId,
            lapDistPct,
            trackLengthM,
            snap.trackWetness ?? 0,
            speedSample
          );
        }
        this.pushFrameHistory(carIdx, {
          speed: speedSample,
          lapDistPct,
          trackSurface: surface,
          sessionTime: snap.sessionTime,
        });
      }

      if (lmu) {
        this.checkLmuContact(
          carIdx,
          state,
          snap,
          !onPitRoad && surface !== TrackLocation.InPitStall
        );
      }

      // The cooldown alone can expire during a spin or a slow rejoin.
      // Require a second of sustained on-track progress before rearming.
      if (state.crashActive) {
        if (onPitRoad) {
          state.crashActive = false;
          state.recoverySince = null;
        } else if (
          surface === TrackLocation.OnTrack &&
          speedSample !== null &&
          !jumped &&
          deltaTime <= SPEED_BASELINE_S &&
          // Remote positions may repeat between updates. The speed baseline
          // must still show motion and the last movement must be recent.
          jumpPct >= 0 &&
          snap.sessionTime - state.lastPositionChangeSessionTime <
            SPEED_BASELINE_S &&
          speedSample >= Math.max(45, this.thresholds.slowSpeedThreshold)
        ) {
          state.recoverySince ??= snap.sessionTime;
          if (snap.sessionTime - state.recoverySince >= 1) {
            state.crashActive = false;
            state.recoverySince = null;
          }
        } else {
          state.recoverySince = null;
        }
      }

      // --- Off-track ---
      if (surface === TrackLocation.OffTrack) {
        state.offTrackSinceSessionTime ??= snap.sessionTime;
        const offTrackFor = snap.sessionTime - state.offTrackSinceSessionTime;
        if (offTrackFor >= this.thresholds.offTrackDurationSeconds) {
          const lapDistPct = snap.carIdxLapDistPct[carIdx] ?? 0;
          // Another car in trouble at the same place and moment turns a lone
          // excursion into a contact, which is reported as a Crash so it is
          // not lost among routine off-tracks.
          const lostSpeed = this.hasLostSpeed(state);
          const partner =
            state.crashActive ||
            (lmu && this.isCrashCovered(state, cooldownTime, true))
              ? null
              : this.findContactPartner(
                  carIdx,
                  snap.sessionTime,
                  lapDistPct,
                  trackLengthM,
                  lostSpeed
                );
          const type = partner ? IncidentType.Crash : IncidentType.OffTrack;

          // Latched for the same reason as pit entry: a car beached off track
          // satisfies `>=` on every frame, so without this it re-reports each
          // time the cooldown lapses.
          if (
            !state.offTrackReported &&
            !this.isCoolingDown(state, type, cooldownTime)
          ) {
            state.offTrackReported = true;
            if (partner && !lmu) state.crashActive = true;
            state.lastIncidentTime[type] = cooldownTime;
            const debug = this.buildDebugSnapshot(
              carIdx,
              state,
              snap.sessionTime,
              'off-track',
              partner
                ? `Off-track for ${offTrackFor.toFixed(2)}s alongside #${partner.carNumber} ${partner.name} — likely contact`
                : `Off-track for ${offTrackFor.toFixed(2)}s`
            );
            this.emit({
              ...this.createIncidentBase(carIdx, snap, type),
              debug,
            });
          }
          this.recordAnomaly(carIdx, snap.sessionTime, lapDistPct, lostSpeed);
        }
      } else {
        state.offTrackSinceSessionTime = null;
        state.offTrackReported = false;
      }

      // --- Flag detection ---
      const flags = snap.carIdxSessionFlags[carIdx] ?? 0;
      const prevFlags = state.prevSessionFlags;
      const newFlags = flags & ~prevFlags;
      const penalties = lmu?.penalties?.[carIdx] ?? 0;
      const newPenalty = penalties > (state.lmuPenalties ?? 0);
      state.lmuPenalties = penalties;

      if (
        (newFlags & GlobalFlags.Black ||
          newFlags & GlobalFlags.Disqualify ||
          newPenalty) &&
        !this.isCoolingDown(state, IncidentType.BlackFlag, cooldownTime)
      ) {
        state.lastIncidentTime[IncidentType.BlackFlag] = cooldownTime;
        const debug = this.buildDebugSnapshot(
          carIdx,
          state,
          snap.sessionTime,
          'black-flag',
          newPenalty
            ? `Penalty given to car ${carIdx}`
            : `Black flag for car ${carIdx}`
        );
        this.emit({
          ...this.createIncidentBase(carIdx, snap, IncidentType.BlackFlag),
          debug,
        });
      }
      if (
        newFlags & GlobalFlags.Furled &&
        !this.isCoolingDown(state, IncidentType.Slowdown, cooldownTime)
      ) {
        state.lastIncidentTime[IncidentType.Slowdown] = cooldownTime;
        const debug = this.buildDebugSnapshot(
          carIdx,
          state,
          snap.sessionTime,
          'slowdown-flag',
          `Slowdown flag for car ${carIdx}`
        );
        this.emit({
          ...this.createIncidentBase(carIdx, snap, IncidentType.Slowdown),
          debug,
        });
      }

      // --- Sustained slow crash ---
      // Crash detection must cover cars that are OFF the track, not just on it:
      // a car sitting in a gravel trap or against a barrier is the most common
      // crash there is, and it reports surface OffTrack. Restricting to OnTrack
      // meant such a car only ever produced an OffTrack incident and never a
      // Crash. Pit surfaces stay excluded — a stationary car in its pit stall
      // or on pit approach is not an incident.
      const isOnRacingSurface =
        surface === TrackLocation.OnTrack || surface === TrackLocation.OffTrack;
      const isOnPitRoad = onPitRoad;
      const impact =
        isOnRacingSurface && !isOnPitRoad
          ? measureDeceleration(state.recentPositions, trackLengthM)
          : null;
      // The first slow baseline can straddle an abrupt stop. A later
      // baseline may reveal the sharper drop even before a stationary
      // position is accepted as a zero-speed sample.
      if (
        !lmu &&
        state.towCheck !== null &&
        impact &&
        impact.rate > BRAKING_RATE_KMH_PER_SEC
      ) {
        state.towCheck = null;
      }
      // What actually separates a stopped car from a parked one is whether it
      // was moving in the first place. A car on the grid, or sitting in the
      // garage area, has never been above the slow threshold. Once a car
      // finishes, slowing to a stop is expected. Keep impact and off-track
      // detection, and keep looking for stops on the cars still racing.
      // Results can arrive while replay is showing an earlier frame. During
      // Checkered, require a crossing at or before this frame's session time.
      const crossingTime = snap.raceFinishTimings?.[carIdx]?.crossingTime;
      const finished =
        sessionOver ||
        lmuFinished ||
        (crossingTime !== undefined && crossingTime <= snap.sessionTime);
      // Preserve a stop that already qualified while waiting for a tow,
      // even if its peak decays during that extra time.
      const wasMoving =
        state.recentPeakSpeed > this.thresholds.slowSpeedThreshold ||
        (state.towCheck === 'pending' && !jumped);
      if (finished || !(isOnRacingSurface && !isOnPitRoad && wasMoving)) {
        state.slowSinceSessionTime = null;
        state.towCheck = null;
        state.slowReported = false;
      } else if (hasSpeedSample) {
        // A queue can be well below racing pace. Only start a relative
        // slowdown after losing at least a third the recent (decaying) peak.
        const absolute = this.thresholds.slowSpeedThreshold;
        const expected =
          usePace &&
          absolute > 0 &&
          ((state.relativeSlow && state.slowSinceSessionTime !== null) ||
            state.currentAvgSpeed * 1.5 < state.recentPeakSpeed)
            ? this.pace.speed(
                carIdx,
                driver.classId,
                lapDistPct,
                trackLengthM,
                snap.trackWetness ?? 0,
                // A first-pass estimate alone can mistake avoidance braking
                // for a spin. Require an excursion during the slowdown.
                state.lastOffTrackTime !== null &&
                  snap.sessionTime - state.lastOffTrackTime <= CONTACT_WINDOW_S
              )
            : 0;
        const threshold = Math.max(absolute, expected * 0.25);
        if (state.currentAvgSpeed < threshold) {
          // A moving slowdown may become a stop. Start the normal tow
          // confirmation from that crossing, preserving the report latch.
          const relativeSlow = state.currentAvgSpeed >= absolute;
          if (
            state.slowSinceSessionTime === null ||
            state.relativeSlow !== relativeSlow
          ) {
            state.relativeSlow = relativeSlow;
            state.slowSinceSessionTime = snap.sessionTime;
            state.towCheck =
              !relativeSlow &&
              surface === TrackLocation.OnTrack &&
              impact !== null &&
              impact.rate > 0 &&
              impact.rate <= BRAKING_RATE_KMH_PER_SEC
                ? 'braking'
                : null;
          }
          const slowFor = snap.sessionTime - state.slowSinceSessionTime;
          // Latched like pit entry and off-track. A car stopped in the gravel
          // stays below the threshold indefinitely, so on a `>=` comparison it
          // would report a fresh crash every time the cooldown lapsed.
          if (
            slowFor >= this.thresholds.slowDurationSeconds &&
            !state.slowReported
          ) {
            if (
              state.crashActive ||
              this.isCrashCovered(state, cooldownTime, lmu !== undefined)
            ) {
              // A crash already covers this stop - an impact, or an earlier
              // sustained-slow, started the cooldown. Latch now so it is not
              // reported a second time once the cooldown lapses.
              state.towCheck = null;
              state.slowReported = true;
            } else if (
              lmu &&
              this.awaitsLmuGarage(state, slowFor, snap.sessionTime)
            ) {
              state.towCheck = 'pending';
            } else if (
              !lmu &&
              state.towCheck !== null &&
              surface === TrackLocation.OnTrack &&
              slowFor < GRADUAL_STOP_CONFIRM_S
            ) {
              state.towCheck = 'pending';
            } else {
              state.towCheck = null;
              state.slowReported = true;
              this.reportCrash(
                carIdx,
                state,
                snap,
                'sustained-slow',
                `avgSpeed ${state.currentAvgSpeed.toFixed(1)} km/h < threshold ${threshold.toFixed(1)} km/h for ${slowFor.toFixed(2)}s`
              );
            }
          }
        } else {
          // Driving on settles what an LMU stop was waiting for: the car was
          // stranded on track, not on its way to the garage.
          if (
            lmu &&
            state.towCheck === 'pending' &&
            state.slowSinceSessionTime !== null &&
            !this.isCrashCovered(state, cooldownTime, true)
          ) {
            this.reportCrash(
              carIdx,
              state,
              snap,
              'sustained-slow',
              `Drove on after ${(snap.sessionTime - state.slowSinceSessionTime).toFixed(2)}s below ${this.thresholds.slowSpeedThreshold} km/h`
            );
          }
          state.slowSinceSessionTime = null;
          state.towCheck = null;
          state.slowReported = false;
        }
      }
      // No speed reading this tick: hold the slow-since stamp as-is. Resetting would
      // let a genuinely stopped car escape detection whenever its position
      // failed to refresh, and incrementing would invent evidence we don't have.

      // --- Impact ---
      // Deliberately not gated on session state or session type. It used to be
      // gated on Racing, because a session changeover lifts cars off the track
      // and sets them down stationary on the grid, which read as a crash. That
      // teleport is now discarded where it happens, when the position history
      // is cleared, so the gate no longer earns its cost - and it cost a lot:
      // it silently disabled crash detection in test drives, warmups and any
      // other session that never goes green, while off-tracks and pit entries
      // kept working and made detection look healthy.
      const impactQualifies =
        impact !== null &&
        impact.fromSpeed >= this.thresholds.impactMinSpeed &&
        impact.rate >= this.thresholds.impactDecelKmhPerSec &&
        // A frozen position can also look like an impact. The speed loss
        // must still qualify using the car's measured exit speed.
        (measuredKmh === null ||
          (impact.fromSpeed - measuredKmh) / impact.spanSeconds >=
            this.thresholds.impactDecelKmhPerSec);

      if (impactQualifies) {
        // Held for a moment before reporting. A car that actually hit something
        // still satisfies this on the next frame; a single position reading
        // that arrived out of step with sessionTime does not.
        state.impactPendingSince ??= snap.sessionTime;
        const heldFor = snap.sessionTime - state.impactPendingSince;
        if (
          heldFor >= IMPACT_CONFIRM_S &&
          !state.crashActive &&
          !this.isCoolingDown(state, IncidentType.Crash, cooldownTime)
        ) {
          this.reportCrash(
            carIdx,
            state,
            snap,
            'impact',
            `Decelerated at ${impact.rate.toFixed(0)} km/h/s (${(impact.rate / 12.96).toFixed(1)}g): ${impact.fromSpeed.toFixed(1)} to ${impact.toSpeed.toFixed(1)} km/h in ${impact.spanSeconds.toFixed(2)}s`
          );
        }
      } else {
        state.impactPendingSince = null;
      }

      state.prevOnPitRoad = onPitRoad;
      state.prevLapDistPct = snap.carIdxLapDistPct[carIdx] ?? 0;
      state.prevSessionTime = snap.sessionTime;
      state.prevTrackSurface = surface;
      state.prevSessionFlags = snap.carIdxSessionFlags[carIdx] ?? 0;
    }
  }

  private emit(incident: Incident) {
    logger.info(
      `[IncidentDetector] emit type=${incident.type} car=${incident.carIdx} lap=${incident.lapNum} lapDistPct=${incident.lapDistPct.toFixed(3)} sessionTime=${incident.sessionTime.toFixed(2)}${incident.debug ? ` trigger=${incident.debug.trigger} evidence="${incident.debug.evidence}"` : ''}`
    );
    this.listeners.forEach((cb) => cb(incident));
  }
}
