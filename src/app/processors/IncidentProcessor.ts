import type {
  ReferenceLapsSnapshot,
  Session,
  SessionLifecycleEvent,
  Telemetry,
} from '@irdashies/types';
import type { Incident, IncidentThresholds } from '../../types/raceControl';
import {
  IncidentDetector,
  type LmuIncidentSignals,
} from '../services/incidentDetector';
import { SessionState, TrackLocation } from '../../types/irSdk/enums';
import { simSessionOf } from '../league/simSession';
import { RaceFinishTracker } from './RaceFinishTracker';
import type { TelemetryProcessor } from './TelemetryProcessor';
import logger from '../logger';

/** LMU supplies metres. Keep the iRacing kilometre default for unitless lengths. */
function parseTrackLengthM(raw: string): number {
  const [value, unit] = raw.trim().split(/\s+/);
  const length = Number.parseFloat(value);
  return unit === 'm' ? length : length * 1000;
}

export const defaultIncidentThresholds: IncidentThresholds = {
  slowSpeedThreshold: 15,
  slowDurationSeconds: 1,
  impactDecelKmhPerSec: 150,
  impactMinSpeed: 20,
  offTrackDurationSeconds: 0.3,
  pitEntryDurationSeconds: 0.6,
  cooldownSeconds: 5,
};

const defaultThresholds = defaultIncidentThresholds;

export interface IncidentProcessorOptions {
  referenceLaps?: () => ReferenceLapsSnapshot | undefined;
  thresholds?: IncidentThresholds;
  isDev?: boolean;
}

export class IncidentProcessor implements TelemetryProcessor<Incident[]> {
  // Required by TelemetryProcessor but inert here: IncidentRuntime drives this
  // processor directly, so ProcessorHost never reads either value.
  readonly channel = 'raceControl.incidents';
  readonly tickRateHz = 'event' as const;

  private readonly detector: IncidentDetector;
  private readonly raceFinish = new RaceFinishTracker();
  private trackLengthM = 0;
  private currentSessionNum: number | null = null;
  private lastSession: Session | null = null;
  private emittedThisFrame: Incident[] = [];
  /** Furthest session time already detected on, so rewinds can be skipped. */
  private maxSessionTimeSeen: number | null = null;
  private rewound = false;
  /** Reused every frame, so LMU's surfaces allocate nothing. */
  private readonly lmuSurfaces: number[] = [];

  constructor(private readonly options: IncidentProcessorOptions = {}) {
    const thresholds = options.thresholds ?? defaultThresholds;
    this.detector = new IncidentDetector(thresholds, options.isDev ?? false);
    this.detector.onIncident((incident) => {
      this.emittedThisFrame.push(incident);
    });
  }

  init(leagueSession: Session): void {
    const session = simSessionOf(leagueSession);
    this.lastSession = session;
    this.detector.updateSession(session, this.currentSessionNum ?? undefined);
    const trackLen = session?.WeekendInfo?.TrackLength;
    if (trackLen) {
      const parsed = parseTrackLengthM(trackLen);
      if (Number.isFinite(parsed) && parsed > 0) {
        this.trackLengthM = parsed;
      } else {
        logger.warn('[RaceControl] Could not parse track length:', trackLen);
      }
    }
  }

  onFrame(frame: Telemetry): void {
    this.emittedThisFrame = [];
    if (!this.trackLengthM) return;

    // Only detect on session time we have not already covered. Reviewing an
    // incident rewinds the replay and replays frames we detected live, which
    // would append duplicates; those frames sit at or behind the high-water
    // mark and are skipped.
    //
    // Deliberately not gated on IsReplayPlaying: spectating a session without
    // a car of your own reports as replay playing for the whole race, and
    // gating on it silently disables detection for the Gantry's main use case.
    const frameSessionTime = frame.SessionTime?.value?.[0] ?? 0;
    // Session time restarts with each session, so a phase change is not a
    // rewind. Drop the high-water mark first or the new session would be
    // suppressed for as long as the previous one ran.
    if ((frame.SessionNum?.value?.[0] ?? 0) !== this.currentSessionNum) {
      this.maxSessionTimeSeen = null;
      this.rewound = false;
      this.raceFinish.reset();
    }
    const lmu = this.lmuSignals(frame);
    if (
      this.maxSessionTimeSeen !== null &&
      frameSessionTime <= this.maxSessionTimeSeen
    ) {
      // LMU is read faster than its clock moves, so the same time twice is
      // ordinary there. A clock that really goes back is a new session id.
      if (!lmu) this.rewound = true;
      return;
    }
    this.maxSessionTimeSeen = frameSessionTime;

    const snap = {
      sessionTime: frame.SessionTime?.value?.[0] ?? 0,
      sessionNum: frame.SessionNum?.value?.[0] ?? 0,
      sessionState: frame.SessionState?.value?.[0] ?? 0,
      replayFrameNum: frame.ReplayFrameNum?.value?.[0] ?? 0,
      carIdxLapDistPct: frame.CarIdxLapDistPct?.value ?? [],
      carIdxLap: frame.CarIdxLap?.value ?? [],
      carIdxTrackSurface: lmu
        ? this.surfacesWithOffTrack(frame, lmu)
        : (frame.CarIdxTrackSurface?.value ?? []),
      carIdxPosition:
        frame.LeagueSimCarIdxPosition?.value ??
        frame.CarIdxPosition?.value ??
        [],
      carIdxSessionFlags: frame.CarIdxSessionFlags?.value ?? [],
      carIdxOnPitRoad: frame.CarIdxOnPitRoad?.value ?? [],
      carIdxSpeedMs: frame.LmuCarIdxSpeed?.value,
      referenceLaps: this.options.referenceLaps?.(),
      trackWetness: frame.TrackWetness?.value?.[0] ?? 0,
      sessionFlags: frame.SessionFlags?.value?.[0] ?? 0,
      raceFinishTimings: this.raceFinish.timings,
      lmu,
    };

    // Detect session-phase change (e.g. Practice -> Qualify -> Race within the
    // same SubSessionID). When it changes, immediately re-run updateSession so
    // the detector resets cleanly before the next tick.
    if (snap.sessionNum !== this.currentSessionNum) {
      const prev = this.currentSessionNum;
      this.currentSessionNum = snap.sessionNum;
      logger.info(
        `[RaceControl] telemetry SessionNum changed: ${prev ?? '(none)'} -> ${snap.sessionNum}`
      );
      if (this.lastSession) {
        this.detector.updateSession(this.lastSession, this.currentSessionNum);
      }
    }

    if (this.rewound) {
      this.rewound = false;
      // Only the first new frame can confirm whether a stop we were
      // checking before the rewind is still at the same location.
      this.detector.reseedCarStates(snap);
      this.raceFinish.breakContinuity();
    }
    if (
      snap.sessionState < SessionState.Checkered &&
      this.raceFinish.timings.length > 0
    ) {
      this.raceFinish.reset();
    }
    this.raceFinish.update(
      snap,
      frame.CarIdxLapCompleted?.value,
      this.lastSession ?? undefined
    );
    this.detector.processTelemetry(snap, this.trackLengthM);
  }

  /** The signals only LMU publishes, or undefined for iRacing. */
  private lmuSignals(frame: Telemetry): LmuIncidentSignals | undefined {
    const finishStatus = frame.LmuCarIdxFinishStatus?.value;
    if (!finishStatus) return undefined;
    return {
      sessionOver: frame.LmuSessionOver?.value[0] === true,
      finishStatus,
      penalties: frame.LmuCarIdxPenalties?.value,
      contactTimes: frame.LmuCarIdxContactTime?.value,
      contactStrengths: frame.LmuCarIdxContactStrength?.value,
    };
  }

  /**
   * LMU's surfaces never say off track. Its position against the track edge
   * does, but the grid, the formation lap and a car that has finished all
   * leave the road without an incident.
   */
  private surfacesWithOffTrack(
    frame: Telemetry,
    lmu: LmuIncidentSignals
  ): number[] {
    const surfaces = frame.CarIdxTrackSurface?.value ?? [];
    const offTrack = frame.LmuCarIdxOffTrack?.value;
    const started =
      (frame.SessionState?.value?.[0] ?? 0) >= SessionState.Racing;
    const out = this.lmuSurfaces;
    out.length = surfaces.length;
    for (let carIdx = 0; carIdx < surfaces.length; carIdx += 1) {
      const isOff =
        started &&
        !lmu.sessionOver &&
        offTrack?.[carIdx] === 1 &&
        (lmu.finishStatus[carIdx] ?? 0) === 0 &&
        surfaces[carIdx] === TrackLocation.OnTrack;
      out[carIdx] = isOff ? TrackLocation.OffTrack : surfaces[carIdx];
    }
    return out;
  }

  /** Keep the time high-water mark, but seed fresh deltas on the next live frame. */
  resumeAfterSeek(): void {
    this.rewound = true;
  }

  /** Rebuild speed history after a pause while retaining confirmed finishes. */
  resetDetectionHistory(): void {
    this.maxSessionTimeSeen = null;
    this.rewound = false;
    this.detector.resetCarStates();
    this.raceFinish.breakContinuity();
  }

  onLifecycle(event: SessionLifecycleEvent): void {
    // onFrame owns phase transitions.
    if (event.type === 'sessionNumChange') return;

    this.resetDetectionHistory();
    this.raceFinish.reset();
    if (event.type === 'disconnect') {
      this.lastSession = null;
      this.trackLengthM = 0;
      this.currentSessionNum = null;
    }
  }

  snapshot(): Incident[] {
    return this.emittedThisFrame;
  }

  updateThresholds(thresholds: IncidentThresholds): void {
    this.detector.updateThresholds(thresholds);
  }
}
