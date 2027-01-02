import type { LapInvalidReason } from '@irdashies/types';
import { SampleBuffer, normalisePct } from './lapSamples';
import { detectPositionJump } from './positionJump';

/** Lap-complete detection window, matching ReferenceLapStore. */
export const LAP_END_PCT = 0.95;
export const LAP_START_PCT = 0.05;

/**
 * How far the car travels between `set({ activeLap })` notifications. The
 * plot reads the buffer directly from its frame loop and needs none; this is
 * for React consumers (recording progress, the corner panel), which must not
 * re-render at telemetry rate.
 */
export const NOTIFY_INTERVAL_M = 5;

export interface LapRecorderFrame {
  lapDistPct: number;
  sessionTime: number;
  throttle: number;
  brake: number;
  speed: number;
  gear: number;
  brakeAbsActive: boolean;
  onPitRoad: boolean;
  isOnTrack: boolean;
  lastLapTime: number;
  lapCompleted: number;
  incidentCount: number;
  simLapInvalidated: boolean;
  /** Off the track surface. Absent from a recorder that does not judge segments. */
  offTrack?: boolean;
  /** LMU's cumulative track-limits points. Absent where not tracked. */
  trackLimitsPoints?: number;
}

export interface RecorderLap {
  /** Every accepted frame of this lap, in order. */
  samples: SampleBuffer;
  /**
   * The tail of the lap before this one, carried across the start/finish line
   * so the plot can draw the driver's own trace behind the car just after a
   * crossing. Empty on the first lap of a session, and after anything that
   * breaks the line's continuity (a reset to the pits, a tow, a replay
   * scrub) — the road behind the line was not driven into it in those cases.
   * Null for a recorder that draws nothing.
   */
  carryOver: SampleBuffer | null;

  startTime: number;
  /** SessionTime of the lap's first sample; `samples.timeSec` is relative to it. */
  firstSampleTime: number;
  lastTrackedPct: number;
  /**
   * SessionTime of the last frame recorded, or -1 before the first. Paired
   * with `lastTrackedPct` to tell driving from a teleport: a move is only a
   * jump relative to the time it had to happen in.
   */
  lastTrackedTime: number;
  isCleanLap: boolean;
  /**
   * Why this lap stopped being a candidate, or null while it still is. Always
   * the mirror of `isCleanLap` — one is never set without the other — and
   * always the *first* cause recorded for the lap (see `invalidateLap`).
   *
   * Exists to be shown: the widget reports it while no reference lap is
   * stored, so a progress bar does not keep filling for a lap that was
   * written off at turn 2.
   */
  invalidReason: LapInvalidReason | null;
  /**
   * PlayerCarMyIncidentCount as it stood when this lap began. Compared against
   * the live count every frame — a rise means this lap picked up an incident
   * (off track, contact, etc.) and can never be promoted, however fast.
   */
  incidentCountAtStart: number;
  /**
   * LapLastLapTime as it stood on the last frame before LAP_END_PCT: what the
   * official time was showing while this lap was being driven, which a
   * crossing compares against to recognise the lap's own time.
   *
   * Not the frame before the crossing. The finished lap's time can arrive
   * before the crossing frame -- iRacing can publish it in that very frame,
   * and on LMU the lap counter, and the time with it, flips a couple of
   * metres before the distance the recorder follows reaches the line -- and
   * any baseline taken after it would make the lap wait for a change that only
   * the next lap's time can supply. By 95% of the lap the previous lap's time,
   * however late, has long arrived.
   *
   * Frame memory, not lap state: left alone by `resetRecorderLap`.
   */
  lastLapTimeOnLap: number;
  /** LapCompleted as it stood on the previous frame. */
  prevLapCompleted: number;
  /**
   * The sim's lap-void flag as it stood on the previous frame. Frame memory
   * like the two above, and for a related reason: the flag is acted on when it
   * comes on, not for as long as it stays on. Nothing says LMU clears it on
   * the very frame the line is crossed, and a flag still showing the lap just
   * finished would otherwise write off the clean lap that follows.
   */
  prevSimLapInvalidated: boolean;
  /**
   * SessionTime of the latest frame on which anything that disqualifies a
   * stretch of driving held: an incident or track-limits strike landing, the
   * sim's void flag coming on, pit road, off track or out of the world, a
   * spin, a gap or a reset. -Infinity before any.
   *
   * Lets a part of a lap be judged on its own: it was driven cleanly when this
   * stayed before its start until a little after its end. Frame memory, not
   * lap state, so a problem just after the line still reaches back to the
   * stretch before it.
   */
  lastProblemTime: number;
  /** PlayerCarMyIncidentCount on the previous frame; -1 before the first. */
  prevIncidentCount: number;
  /** Track-limits points on the previous frame; -1 before the first. */
  prevTrackLimitsPoints: number;
  /**
   * Running speed range for this lap. Tracked incrementally so the plot has a
   * stable vertical scale before any reference lap exists, without rescanning
   * every sample each frame.
   */
  speedMinMs: number;
  speedMaxMs: number;

  /** Distance at the last subscriber notification. */
  lastNotifiedM: number;
  /**
   * Bumps on every lap reset, so a frame loop holding the (reused) buffer can
   * tell "new lap" from "more samples of the same lap".
   */
  lapSerial: number;
}

export interface PendingLap<T> {
  payload: T;
  /** LapLastLapTime as seen at the crossing — still the *previous* lap's time.
   *  The official time for this lap is the next value that differs from it. */
  lastLapTimeAtBoundary: number;
  /**
   * PlayerCarMyIncidentCount as seen at the crossing. An incident picked up in
   * the last instants before the line can be reported a tick or two late —
   * after this lap was already snapshotted as clean and the next one started
   * — so finalisation re-checks the count against this baseline rather than
   * trusting isCleanLap alone.
   */
  incidentCountAtBoundary: number;
  /**
   * Set when the sim's void flag comes on after the crossing, before the lap
   * is finalised. The same late-report allowance as the incident count: the
   * flag can describe the lap just finished a tick or two after the line, so
   * a pending lap is not promoted past it.
   */
  simInvalidatedLate: boolean;
  /**
   * LapCompleted as seen at the crossing, which is this lap's identity. The
   * counter can lag the line by a tick, so the lap that just finished is
   * either this number or one more; anything beyond that means a further lap
   * has completed and LapLastLapTime no longer describes the pending one.
   */
  lapCompletedAtBoundary: number;
}

export interface LapRecorderOptions<T, L extends RecorderLap> {
  carryOverM: number;
  timeFirstLapFromLine?: boolean;
  capture: (lap: L) => T;
  shouldCapture?: (lap: L, frame: LapRecorderFrame) => boolean;
  onLapReset?: (lap: L) => void;
  onSampleStored?: (
    lap: L,
    distanceM: number,
    throttle: number,
    brake: number
  ) => void;
  /**
   * A genuine start/finish crossing, just before the lap is rewound. The lap
   * still holds every sample driven, and `frame` is the first one past the
   * line, so the stretch up to the line can be measured to the line itself.
   * Called for every crossing, clean lap or not.
   */
  onLapFinishing?: (lap: L, frame: LapRecorderFrame) => void;
}

export interface LapRecorderStep<T> {
  pending: PendingLap<T> | null;
  finalised: PendingLap<T> | null;
  finalisedLapTimeSec: number;
  notify: boolean;
  positionJumped: boolean;
}

export const createLapRecorderStep = <T>(): LapRecorderStep<T> => ({
  pending: null,
  finalised: null,
  finalisedLapTimeSec: -1,
  notify: false,
  positionJumped: false,
});

export function createRecorderLap(
  carryOverCapacity: number | null,
  samples: SampleBuffer = new SampleBuffer()
): RecorderLap {
  samples.reset();
  return {
    samples,
    carryOver:
      carryOverCapacity === null ? null : new SampleBuffer(carryOverCapacity),
    startTime: -1,
    firstSampleTime: -1,
    lastTrackedPct: -1,
    lastTrackedTime: -1,
    isCleanLap: false,
    // Nothing has been driven yet, so there is nothing to report a cause for.
    // The first frame classifies the lap properly (out-lap, partial, clean).
    invalidReason: null,
    incidentCountAtStart: 0,
    lastLapTimeOnLap: -1,
    prevLapCompleted: -1,
    prevSimLapInvalidated: false,
    lastProblemTime: Number.NEGATIVE_INFINITY,
    prevIncidentCount: -1,
    prevTrackLimitsPoints: -1,
    speedMinMs: Number.POSITIVE_INFINITY,
    speedMaxMs: Number.NEGATIVE_INFINITY,
    lastNotifiedM: Number.NEGATIVE_INFINITY,
    lapSerial: 0,
  };
}

/**
 * Rewind a lap in place, ready for the next lap. No allocation.
 *
 * `carryTail` says whether the lap being rewound ran into the start/finish
 * line. At a genuine crossing its last stretch is the road immediately behind
 * the new lap's start, and is kept so the plot can draw it; anywhere else
 * (a session starting mid-lap, a reset, a tow) it is not, and the carry-over
 * is dropped rather than drawn somewhere the car never went.
 *
 * `startReason` is why the lap is doomed before it has been driven — an
 * out-lap, a partial lap, a reset — or null when it starts as a candidate.
 * Taking the reason rather than a boolean is what keeps `isCleanLap` and
 * `invalidReason` from ever disagreeing: both are derived from this one
 * argument.
 */
export function resetRecorderLap<L extends RecorderLap>(
  lap: L,
  startTime: number,
  startPct: number,
  startReason: LapInvalidReason | null,
  incidentCountAtStart: number,
  options: Pick<LapRecorderOptions<unknown, L>, 'carryOverM' | 'onLapReset'>,
  carryTail = false
): void {
  if (lap.carryOver) {
    if (carryTail) lap.samples.copyTailInto(lap.carryOver, options.carryOverM);
    else lap.carryOver.reset();
  }
  lap.samples.reset();
  options.onLapReset?.(lap);
  lap.startTime = startTime;
  lap.firstSampleTime = -1;
  lap.lastTrackedPct = startPct;
  // Not `startTime`: an un-timeable lap carries MAX_SAFE_INTEGER, and seeding
  // the jump detector's clock with it would read the next frame as time going
  // backwards. Every caller sets it from the live SessionTime instead.
  lap.lastTrackedTime = -1;
  lap.isCleanLap = startReason === null;
  lap.invalidReason = startReason;
  lap.incidentCountAtStart = incidentCountAtStart;
  lap.speedMinMs = Number.POSITIVE_INFINITY;
  lap.speedMaxMs = Number.NEGATIVE_INFINITY;
  lap.lastNotifiedM = Number.NEGATIVE_INFINITY;
  lap.lapSerial += 1;
}

/**
 * Write the lap off, naming the cause.
 *
 * The first cause wins. A driver who picks up an incident at turn 2 and then
 * comes into the pits should be told about the incident — that is the thing
 * they can do something about — not about the pit entry that followed from
 * it.
 */
export function invalidateLap(
  lap: RecorderLap,
  reason: LapInvalidReason
): void {
  if (lap.invalidReason !== null) return;
  lap.isCleanLap = false;
  lap.invalidReason = reason;
}

/**
 * Classify a lap at the moment it starts: null if it begins as a candidate,
 * otherwise why it cannot be one.
 *
 * Pit road and the garage are reported ahead of the partial-lap case. A
 * session almost always begins stopped in the box, and the useful thing to
 * say about that is "out-lap", not "joined mid-lap" — both are true, only one
 * tells the driver what to do next.
 *
 * Note this is the same `onPitRoad` bit that invalidates a lap mid-way
 * through, read at a different moment and reported differently: at the start
 * of a lap it means leaving the pits, part-way through it means entering
 * them.
 */
export function lapStartReason(
  atLine: boolean,
  isOnTrack: boolean,
  onPitRoad: boolean
): LapInvalidReason | null {
  if (onPitRoad || !isOnTrack) return 'out-lap';
  return atLine ? null : 'partial-lap';
}

function noteProblems(
  lap: RecorderLap,
  frame: LapRecorderFrame,
  alsoWrong: boolean
): void {
  const trackLimitsPoints = frame.trackLimitsPoints ?? 0;
  if (
    alsoWrong ||
    (lap.prevIncidentCount >= 0 &&
      frame.incidentCount > lap.prevIncidentCount) ||
    (lap.prevTrackLimitsPoints >= 0 &&
      trackLimitsPoints > lap.prevTrackLimitsPoints) ||
    frame.onPitRoad ||
    !frame.isOnTrack ||
    frame.offTrack === true
  ) {
    lap.lastProblemTime = frame.sessionTime;
  }
  lap.prevIncidentCount = frame.incidentCount;
  if (trackLimitsPoints >= 0) lap.prevTrackLimitsPoints = trackLimitsPoints;
}

export function recordLapFrame<T, L extends RecorderLap>(
  lap: L,
  pending: PendingLap<T> | null,
  frame: LapRecorderFrame,
  trackLengthM: number,
  options: LapRecorderOptions<T, L>,
  out: LapRecorderStep<T>
): void {
  out.pending = pending;
  out.finalised = null;
  out.finalisedLapTimeSec = -1;
  out.notify = false;
  out.positionJumped = false;

  const {
    lapDistPct,
    sessionTime,
    throttle,
    brake,
    speed,
    gear,
    brakeAbsActive,
    onPitRoad,
    isOnTrack,
    lastLapTime,
    lapCompleted,
    incidentCount,
    simLapInvalidated,
  } = frame;
  if (sessionTime < 0) return;
  if (lapDistPct < 0) {
    noteProblems(lap, frame, simLapInvalidated && !lap.prevSimLapInvalidated);
    return;
  }

  const pct = normalisePct(lapDistPct);

  // Watched across the whole frame so the caller can republish the moment the
  // cause changes. The regular notify below only fires every
  // NOTIFY_INTERVAL_M metres, and a car sitting in the garage or stopped in
  // its pit box covers no distance at all — exactly the cases this reporting
  // exists for would otherwise never reach the widget.
  const reasonBefore = lap.invalidReason;

  // The void flag coming on, as opposed to still being on. Which lap it
  // belongs to is decided below: on a crossing frame it is the lap
  // finishing, and the crossing consumes it so the new lap is not charged.
  const simInvalidationRose = simLapInvalidated && !lap.prevSimLapInvalidated;
  let simInvalidationConsumed = false;

  // A lap waiting for its official time is told about the flag on every
  // kind of frame, before the branches below. Inside them, a tow or reset
  // just after the line took the position-jump branch, the rise was
  // remembered as the previous value, and the lap could still be promoted.
  // Remembered rather than tested on the finalising frame alone: the flag
  // can come on a few frames before the official time arrives.
  if (pending && simInvalidationRose) {
    pending.simInvalidatedLate = true;
  }

  if (lap.lastTrackedPct < 0) {
    // First frame after initialize: only start timing the lap if we happen
    // to be at the line, otherwise this is a partial lap we cannot time.
    const atLine =
      (options.timeFirstLapFromLine ?? true) && pct < LAP_START_PCT;
    resetRecorderLap(
      lap,
      atLine ? sessionTime : Number.MAX_SAFE_INTEGER,
      pct,
      lapStartReason(atLine, isOnTrack, onPitRoad),
      incidentCount,
      options
    );
  } else if (
    detectPositionJump(
      lap.lastTrackedPct * trackLengthM,
      pct * trackLengthM,
      lap.lastTrackedTime,
      sessionTime,
      trackLengthM
    ) !== 'none'
  ) {
    // An Active Reset (or a tow, or a replay scrub): the car did not drive
    // here. Everything recorded so far belongs to a lap that no longer
    // exists, and the buffer's tail now sits ahead of the car, so nothing
    // driven from here would be stored until the old furthest distance was
    // passed again. Rewind and resynchronise at the new position — this
    // frame becomes the restarted lap's first sample, as at a crossing.
    //
    // MAX_SAFE_INTEGER marks the restarted lap un-timeable and it starts
    // dirty, so this partial can never be promoted however fast it is; the
    // next genuine start/finish crossing begins a normal lap again. The
    // crossing test in the branch below is deliberately not reached on this
    // frame — a reset point just past the line would otherwise snapshot a
    // lap whose last stretch was never driven.
    //
    // The pending lap is left alone: it is an already-completed lap whose
    // official LapLastLapTime lands a few ticks after the line, long before
    // any realistic reset.
    resetRecorderLap(
      lap,
      Number.MAX_SAFE_INTEGER,
      pct,
      // A reset or a tow that lands the car in the pits is reported as the
      // out-lap it leaves the driver on, which says more about what happens
      // next than "a reset happened" does.
      onPitRoad || !isOnTrack ? 'out-lap' : 'reset',
      incidentCount,
      options
    );
    out.positionJumped = true;
  } else {
    // Whether this frame is itself a start/finish crossing. Computed before
    // the finalisation below rather than inside the block that acts on it,
    // because an unresolved pending lap has to be let go *before* this
    // frame's LapLastLapTime is considered: from this crossing on, that
    // value describes the lap which has just finished, not the one waiting.
    const isCrossing = lap.lastTrackedPct > LAP_END_PCT && pct < LAP_START_PCT;

    // Finalise a lap captured at the previous crossing once its official
    // LapLastLapTime has arrived. That value lags the line by a few ticks,
    // so the fresh time is the first one that differs from what was showing
    // when the lap crossed. Telemetry-only: a lap whose time never differs
    // is left pending and dropped at the next crossing rather than
    // mis-timed.
    //
    // A pending lap survives only until the next lap finishes. Its own time
    // never arrived — if LapLastLapTime had not moved by now it is not going
    // to — and the next value to appear belongs to the lap crossing now.
    // Losing a lap costs the driver one recording; timing it from another
    // lap would store the wrong trace under a time it never set.
    if (
      pending &&
      (isCrossing || lapCompleted > pending.lapCompletedAtBoundary + 1)
    ) {
      out.pending = null;
    } else if (
      pending &&
      lastLapTime > 0 &&
      lastLapTime !== pending.lastLapTimeAtBoundary
    ) {
      // An incident right at the line can be reported a tick or two late —
      // after the lap was already snapshotted as clean and the next one
      // started — so this is re-checked here rather than trusting the
      // snapshot's isCleanLap alone.
      const invalidatedLate =
        incidentCount > pending.incidentCountAtBoundary ||
        pending.simInvalidatedLate;
      if (!invalidatedLate) {
        out.finalised = pending;
        out.finalisedLapTimeSec = lastLapTime;
      }
      out.pending = null;
    }

    if (isCrossing) {
      // A clean lap just crossed the line: capture it now (its samples are
      // copied out immediately) and wait for its official LapLastLapTime.
      // Any still-unresolved pending lap was already dropped above, before
      // this frame's time was looked at.
      //
      // The cleanliness check that compares the live incident count against
      // the lap's baseline runs below this block, so an incident registered
      // on the crossing frame itself is not in `isCleanLap` yet — and the
      // reset a few lines down moves the baseline on to this frame's count,
      // putting it out of reach. Compare it here, against the baseline of
      // the lap that is finishing.
      //
      // The sim's void flag coming on at the line is the same case: it is
      // the finishing lap's, so it stops that lap here and is consumed, and
      // the lap starting on this frame is not charged with it.
      const finishedClean =
        lap.isCleanLap &&
        incidentCount <= lap.incidentCountAtStart &&
        !simInvalidationRose;
      simInvalidationConsumed = simInvalidationRose;
      if (finishedClean && (options.shouldCapture?.(lap, frame) ?? true)) {
        out.pending = {
          payload: options.capture(lap),
          // The value from before the end of the lap, not this frame's:
          // the finished lap's official time can already be showing
          // here, and a baseline taken after it would hide the very
          // change being waited for. See `lastLapTimeOnLap`.
          lastLapTimeAtBoundary: lap.lastLapTimeOnLap,
          incidentCountAtBoundary: incidentCount,
          simInvalidatedLate: false,
          lapCompletedAtBoundary: lapCompleted,
        };
      }

      options.onLapFinishing?.(lap, frame);

      // The crossing frame is the new lap's first sample, and the lap just
      // finished is the road behind it.
      resetRecorderLap(
        lap,
        sessionTime,
        pct,
        lapStartReason(true, isOnTrack, onPitRoad),
        incidentCount,
        options,
        true
      );
    }
  }

  if (lap.isCleanLap) {
    // Ordered by what the driver can act on. An incident is tested first
    // because an incident is often what sends the car down the pit lane a
    // moment later, and the incident is the cause worth reporting.
    //
    // The two sims report through different channels and neither has the
    // other's: iRacing counts incidents and publishes no void flag, LMU
    // publishes the flag and counts nothing. Both are read here, and
    // whichever the running sim supplies is the one that fires.
    //
    // The flag counts when it comes on. Still being on from the lap before
    // says nothing about this one. Coming on just after the line charges
    // this lap and the pending one alike, as a late incident does, because
    // nothing tells the two apart.
    const reason: LapInvalidReason | null =
      incidentCount > lap.incidentCountAtStart
        ? 'incident'
        : simInvalidationRose && !simInvalidationConsumed
          ? 'sim-invalidated'
          : onPitRoad
            ? 'pitted'
            : !isOnTrack
              ? 'off-world'
              : null;
    if (reason) invalidateLap(lap, reason);
  }

  const distanceM = pct * trackLengthM;
  if (lap.firstSampleTime < 0) lap.firstSampleTime = sessionTime;
  const pushed = lap.samples.push(
    distanceM,
    sessionTime - lap.firstSampleTime,
    throttle,
    brake,
    speed,
    gear,
    brakeAbsActive ? 1 : 0
  );

  if (pushed === 'backward' || pushed === 'full') {
    // A spin, a reset, or a lap too long to hold — none of them a lap that
    // can stand as a reference.
    invalidateLap(lap, pushed === 'backward' ? 'spin' : 'too-long');
  } else if (pushed !== 'dropped') {
    // A teleport is stored (the trace shows where the car reappeared) but
    // continuity is gone: every metre must be driven for the lap to count.
    if (pushed === 'gap') invalidateLap(lap, 'discontinuity');

    // Feed the tracker the value the buffer stored, not the raw double, so
    // the live events and deriveEvents() over the saved lap are identical.
    options.onSampleStored?.(
      lap,
      lap.samples.distanceM[lap.samples.length - 1],
      throttle,
      brake
    );

    if (speed < lap.speedMinMs) lap.speedMinMs = speed;
    if (speed > lap.speedMaxMs) lap.speedMaxMs = speed;

    if (distanceM - lap.lastNotifiedM >= NOTIFY_INTERVAL_M) {
      lap.lastNotifiedM = distanceM;
      out.notify = true;
    }
  }

  noteProblems(
    lap,
    frame,
    simInvalidationRose ||
      out.positionJumped ||
      pushed === 'backward' ||
      pushed === 'gap' ||
      pushed === 'full'
  );

  // Republish the moment the cause changes, in either direction — a lap
  // being written off, or a new lap starting clean. The distance-gated
  // notify above cannot carry this: a car stopped in the garage or sitting
  // in its pit box covers no distance, so the out-lap this reporting exists
  // for would never reach the widget. At most twice per lap against sixty
  // frames a second, so it costs nothing worth measuring.
  if (lap.invalidReason !== reasonBefore) out.notify = true;

  lap.lastTrackedPct = pct;
  lap.lastTrackedTime = sessionTime;
  if (pct < LAP_END_PCT) lap.lastLapTimeOnLap = lastLapTime;
  lap.prevLapCompleted = lapCompleted;
  lap.prevSimLapInvalidated = simLapInvalidated;
}
