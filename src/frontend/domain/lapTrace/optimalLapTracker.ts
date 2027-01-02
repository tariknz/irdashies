import type { LapTraceSamples } from '@irdashies/types';
import { normalisePct } from '@irdashies/shared/lapTrace/lapSamples';
import {
  measureSegment,
  splitIntoSegments,
  stitchSegments,
  type SamplePoint,
  type SegmentSlice,
  type SegmentSpan,
} from './optimalLap';

/**
 * How long after a segment ends it must stay clean before it counts. iRacing
 * reports an incident a few ticks after it happens, so a car that went off at
 * the very end of a segment would otherwise have that segment kept.
 */
export const SEGMENT_CONFIRM_DELAY_SEC = 0.5;

const PROBLEM_HISTORY_SEC = 180;

/** What the tracker reads from the recorder's live lap. */
export interface TrackedLap {
  samples: LapTraceSamples;
  /** Bumps on every lap restart. */
  lapSerial: number;
  /** SessionTime of the lap's first sample; sample times are relative to it. */
  firstSampleTime: number;
  /** SessionTime of the latest frame on which anything disqualifying held. */
  lastProblemTime: number;
}

/** The parts of a recorder frame a crossing point is made from. */
export interface CrossingFrame {
  lapDistPct: number;
  sessionTime: number;
  throttle: number;
  brake: number;
  speed: number;
  gear: number;
  brakeAbsActive: boolean;
}

/**
 * The first frame past the line, placed in the lap that just ended: beyond
 * its track length, timed from its first sample. What `finishLap` measures
 * the segments up to the line against.
 */
export const crossingPoint = (
  frame: CrossingFrame,
  lap: TrackedLap,
  trackLengthM: number
): SamplePoint => ({
  distanceM: normalisePct(frame.lapDistPct) * trackLengthM + trackLengthM,
  timeSec: frame.sessionTime - lap.firstSampleTime,
  throttle: frame.throttle,
  brake: frame.brake,
  speed: frame.speed,
  gear: frame.gear,
  absActive: frame.brakeAbsActive ? 1 : 0,
});

interface Candidate {
  index: number;
  slice: SegmentSlice;
  /** SessionTime at the segment's start. */
  startedAt: number;
  /** SessionTime at the segment's end, interpolated between frames. */
  completedAt: number;
  /** SessionTime of the frame that measured it. */
  createdAt: number;
  lapSerial: number;
  problem: boolean;
}

const sameSpans = (
  a: readonly SegmentSpan[],
  b: readonly SegmentSpan[]
): boolean =>
  a.length === b.length &&
  a.every((span, i) => span.startM === b[i].startM && span.endM === b[i].endM);

/**
 * Builds the optimal lap: the fastest clean run through every segment, from
 * any lap — one that was later invalidated, an out-lap, a lap joined part-way
 * — as long as that segment itself was driven fully and cleanly.
 *
 * A segment is measured as the car passes its end, and held for
 * SEGMENT_CONFIRM_DELAY_SEC before it is kept, so a late-reported incident can
 * still rule it out. It is kept only if it beats the segment it replaces.
 * Only that segment's samples are copied.
 *
 * `observe` reports a new optimal lap at most once per lap, after the line,
 * so the reference does not change under the driver mid-lap.
 */
export class OptimalLapTracker {
  private spans: SegmentSpan[] = [];
  private trackLengthM = 0;
  private best: (SegmentSlice | null)[] = [];
  private candidates: Candidate[] = [];
  private lapSerial = -1;
  private nextSegment = 0;
  /** The previous lap's last row, placed in the lap that `leadInSerial` names. */
  private leadIn: SamplePoint | null = null;
  private leadInSerial = -1;
  /**
   * Confirmed improvements by the lap that made them, merged into the optimal
   * lap once that lap has crossed the line, so an improvement is never shown
   * during the lap that made it.
   */
  private staged = new Map<number, Map<number, SegmentSlice>>();
  /** Whether merged improvements have not been reported yet. */
  private dirty = false;
  /** Laps that reached the line; only their improvements are merged. */
  private finishedSerials = new Set<number>();
  /** False from `begin` until `seed`: nothing is reported meanwhile. */
  private seeded = true;
  private problemTimes: number[] = [];
  private lastSeenProblem = Number.NEGATIVE_INFINITY;
  private lastObservedAt = Number.NEGATIVE_INFINITY;
  private ignoreThroughSerial = -1;
  /** A stored optimal lap waiting for the segments to be known. */
  private stored: { samples: LapTraceSamples; lapTimeSec: number } | null =
    null;

  /**
   * Set the segments, from the track's corners. A change re-cuts the optimal
   * lap built so far, so a track-data update keeps it.
   */
  setSegments(spans: readonly SegmentSpan[], trackLengthM: number): void {
    if (sameSpans(spans, this.spans) && trackLengthM === this.trackLengthM) {
      return;
    }
    const whole = this.wholeLap();
    const dirty = this.dirty;
    this.spans = [...spans];
    this.trackLengthM = trackLengthM;
    this.candidates = [];
    this.nextSegment = 0;
    this.lapSerial = -1;
    this.leadIn = null;
    this.load(whole);
    this.dirty = dirty;
  }

  /** Start from a stored optimal lap, or from nothing. */
  load(lap: { samples: LapTraceSamples; lapTimeSec: number } | null): void {
    this.dirty = false;
    this.staged.clear();
    this.finishedSerials.clear();
    this.stored = lap;
    this.best =
      lap && this.spans.length > 0
        ? splitIntoSegments(
            lap.samples,
            lap.lapTimeSec,
            this.spans,
            this.trackLengthM
          )
        : this.spans.map(() => null);
  }

  /** Forget every segment, keeping the segments themselves. */
  clear(): void {
    this.stored = null;
    this.best = this.spans.map(() => null);
    this.candidates = [];
    this.staged.clear();
    this.finishedSerials.clear();
    this.dirty = false;
    this.seeded = true;
    this.ignoreThroughSerial = -1;
    this.problemTimes = [];
    this.lastSeenProblem = Number.NEGATIVE_INFINITY;
    this.lastObservedAt = Number.NEGATIVE_INFINITY;
    this.lapSerial = -1;
    this.nextSegment = 0;
    this.leadIn = null;
  }

  restart(): void {
    const serial = this.lapSerial;
    this.clear();
    this.ignoreThroughSerial = serial;
  }

  /** Hold every report until `seed` brings in the stored optimal lap. */
  begin(): void {
    this.seeded = false;
  }

  /**
   * Bring in the stored optimal lap, keeping any segment already improved on
   * this session that beats it, and allow reports again.
   */
  seed(lap: { samples: LapTraceSamples; lapTimeSec: number } | null): void {
    this.seeded = true;
    if (!lap) return;
    this.stored = lap;
    if (this.spans.length === 0) return;
    const stored = splitIntoSegments(
      lap.samples,
      lap.lapTimeSec,
      this.spans,
      this.trackLengthM
    );
    let liveWins = false;
    this.best = this.spans.map((_, i) => {
      const live = this.best[i];
      const kept = stored[i];
      if (live && (!kept || live.durationSec < kept.durationSec)) {
        liveWins = true;
        return live;
      }
      return kept;
    });
    this.dirty = liveWins;
  }

  /** Whether the track has segments to build from. */
  get hasSegments(): boolean {
    return this.spans.length > 0;
  }

  /** Whether every segment has a time, so there is a whole lap. */
  get isComplete(): boolean {
    return this.spans.length > 0 && this.best.every((slice) => slice !== null);
  }

  /**
   * Whether a lap before this one still has improvements to merge. Changing
   * the segments now would drop them.
   */
  hasUnmergedLaps(currentSerial: number): boolean {
    return (
      this.candidates.some((c) => c.lapSerial < currentSerial) ||
      [...this.staged.keys()].some((serial) => serial < currentSerial)
    );
  }

  /** The optimal lap time: the sum of the segment times. */
  get lapTimeSec(): number {
    return this.isComplete
      ? this.best.reduce((sum, slice) => sum + (slice?.durationSec ?? 0), 0)
      : -1;
  }

  /** The optimal lap's samples, or null until every segment has a time. */
  stitched(): LapTraceSamples | null {
    if (!this.isComplete) return null;
    return stitchSegments(this.best as SegmentSlice[]);
  }

  /**
   * Follow the live lap. True when a new optimal lap is ready to show and
   * store: after the line, once every improving segment is confirmed.
   */
  observe(lap: TrackedLap, sessionTime: number): boolean {
    if (this.spans.length === 0) return false;
    this.syncLap(lap);
    this.noteProblem(lap, sessionTime);

    const n = lap.samples.length;
    if (n > 0) {
      const lastM = lap.samples.distanceM[n - 1];
      while (
        this.nextSegment < this.spans.length &&
        this.spans[this.nextSegment].endM < this.trackLengthM &&
        lastM >= this.spans[this.nextSegment].endM
      ) {
        this.consider(this.nextSegment, lap, null, sessionTime);
        this.nextSegment += 1;
      }
    }

    this.confirm(lap, sessionTime);
    this.mergeFinishedLaps(lap.lapSerial);

    if (this.seeded && this.dirty && this.isComplete) {
      this.dirty = false;
      return true;
    }
    return false;
  }

  /**
   * The car has reached the line. Measure the segments up to it, using the
   * first frame past the line as their end, and keep the lap's last row to
   * start the next lap's first segment from.
   *
   * `crossing` is that frame, in this lap's distance and time: past
   * trackLengthM, timed from this lap's first sample.
   */
  finishLap(lap: TrackedLap, crossing: SamplePoint, sessionTime: number): void {
    if (this.spans.length === 0) return;
    this.syncLap(lap);
    this.noteProblem(lap, sessionTime);
    this.finishedSerials.add(lap.lapSerial);
    for (let i = this.nextSegment; i < this.spans.length; i += 1) {
      this.consider(i, lap, crossing, sessionTime);
    }
    this.nextSegment = this.spans.length;

    const n = lap.samples.length;
    if (n > 0) {
      const i = n - 1;
      this.leadIn = {
        distanceM: lap.samples.distanceM[i] - this.trackLengthM,
        timeSec: lap.samples.timeSec[i] - crossing.timeSec,
        throttle: lap.samples.throttle[i],
        brake: lap.samples.brake[i],
        speed: lap.samples.speed[i],
        gear: lap.samples.gear[i],
        absActive: lap.samples.absActive[i],
      };
      this.leadInSerial = lap.lapSerial + 1;
    }
  }

  private wholeLap(): { samples: LapTraceSamples; lapTimeSec: number } | null {
    const samples = this.stitched();
    if (samples) return { samples, lapTimeSec: this.lapTimeSec };
    return this.stored;
  }

  private noteProblem(lap: TrackedLap, sessionTime: number): void {
    if (sessionTime < this.lastObservedAt) {
      this.problemTimes = [];
      this.lastSeenProblem = Number.NEGATIVE_INFINITY;
    }
    this.lastObservedAt = sessionTime;
    if (lap.lastProblemTime !== this.lastSeenProblem) {
      this.lastSeenProblem = lap.lastProblemTime;
      if (Number.isFinite(lap.lastProblemTime)) {
        this.problemTimes.push(lap.lastProblemTime);
      }
    }
    const keepFrom = sessionTime - PROBLEM_HISTORY_SEC;
    while (this.problemTimes.length > 0 && this.problemTimes[0] < keepFrom) {
      this.problemTimes.shift();
    }
  }

  private problemBetween(from: number, to: number): boolean {
    return this.problemTimes.some((at) => at >= from && at <= to);
  }

  private syncLap(lap: TrackedLap): void {
    if (lap.lapSerial === this.lapSerial) return;
    if (lap.lapSerial < this.lapSerial) this.ignoreThroughSerial = -1;
    this.lapSerial = lap.lapSerial;
    this.nextSegment = 0;
    if (this.leadInSerial !== lap.lapSerial) this.leadIn = null;
  }

  private consider(
    index: number,
    lap: TrackedLap,
    leadOut: SamplePoint | null,
    sessionTime: number
  ): void {
    if (lap.lapSerial <= this.ignoreThroughSerial) return;
    const measured = measureSegment(
      lap.samples,
      this.spans[index],
      this.leadIn,
      leadOut
    );
    if (!measured) return;
    const current = this.best[index];
    if (current && measured.durationSec >= current.durationSec) return;
    const startedAt = lap.firstSampleTime + measured.startTimeSec;
    const completedAt = startedAt + measured.durationSec;
    this.candidates.push({
      index,
      slice: { samples: measured.samples, durationSec: measured.durationSec },
      startedAt,
      completedAt,
      createdAt: sessionTime,
      lapSerial: lap.lapSerial,
      problem: this.problemBetween(
        startedAt,
        completedAt + SEGMENT_CONFIRM_DELAY_SEC
      ),
    });
  }

  private confirm(lap: TrackedLap, sessionTime: number): void {
    if (this.candidates.length === 0) return;
    const waiting: Candidate[] = [];
    for (const candidate of this.candidates) {
      // Time running backwards is a replay or a restarted session: drop it.
      if (sessionTime < candidate.createdAt) continue;
      const deadline = candidate.completedAt + SEGMENT_CONFIRM_DELAY_SEC;
      if (
        lap.lastProblemTime >= candidate.startedAt &&
        lap.lastProblemTime <= deadline
      ) {
        candidate.problem = true;
      }
      if (sessionTime < deadline) {
        waiting.push(candidate);
        continue;
      }
      if (candidate.problem) continue;
      let stage = this.staged.get(candidate.lapSerial);
      if (!stage) {
        stage = new Map();
        this.staged.set(candidate.lapSerial, stage);
      }
      stage.set(candidate.index, candidate.slice);
    }
    this.candidates = waiting;
  }

  private mergeFinishedLaps(currentSerial: number): void {
    for (const [serial, stage] of this.staged) {
      if (serial >= currentSerial) continue;
      if (!this.finishedSerials.has(serial)) {
        this.staged.delete(serial);
        continue;
      }
      if (this.candidates.some((c) => c.lapSerial === serial)) continue;
      for (const [index, slice] of stage) {
        const current = this.best[index];
        if (current && slice.durationSec >= current.durationSec) continue;
        this.best[index] = slice;
        this.dirty = true;
      }
      this.staged.delete(serial);
    }
    for (const serial of this.finishedSerials) {
      if (
        serial < currentSerial &&
        !this.staged.has(serial) &&
        !this.candidates.some((c) => c.lapSerial === serial)
      ) {
        this.finishedSerials.delete(serial);
      }
    }
  }
}
