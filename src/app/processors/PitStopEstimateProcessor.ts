import { resolveRoadBoundary } from '../../shared/pitLane';
import type {
  LapTimesSnapshot,
  PitRejoinProjection,
  PitRejoinTraffic,
  PitStopEstimateSnapshot,
  PitStopReport,
  ReferenceLap,
  ReferenceLapsSnapshot,
  Session,
  SessionLifecycleEvent,
  Telemetry,
} from '@irdashies/types';
import {
  GlobalFlags,
  TrackLocation,
  SessionState,
} from '../../types/irSdk/enums';
import type { PitStopModelPersistence } from '../storage/pitStopModel';
import type { TelemetryProcessor } from './TelemetryProcessor';
import {
  capTransitSamples,
  capServiceSamples,
  emptyPitStopModel,
} from '../../shared/pitTransitHistory';
import { PitStopDetector, type DetectorFrame } from './pitStop/PitStopDetector';
import {
  PitSession,
  type PitLaneInputs,
  numberAt,
  booleanAt,
} from './pitStop/PitSession';
import {
  HIDDEN,
  PitPrediction,
  type PredictionInputs,
} from './pitStop/PitPrediction';
import { RejoinTraffic, type Include } from './pitStop/RejoinTraffic';
import { PitStopRecorder } from './pitStop/PitStopRecorder';

export const PIT_STOP_ESTIMATE_CHANNEL = 'pit-stop-estimate.snapshot';
const CAUTION = GlobalFlags.Caution | GlobalFlags.CautionWaving;

export interface PitStopEstimateDependencies extends PredictionInputs {
  persistence: PitStopModelPersistence;
  referenceLaps: () => ReferenceLapsSnapshot | undefined;
  /** Each car's recent pace, so cars move at their own speed during a stop. */
  lapTimes?: () => LapTimesSnapshot | undefined;
  /** Load both sources on session or marker changes, outside the telemetry loop. */
  pitLane?: (trackId: string, layout: string) => Promise<PitLaneInputs | null>;
  onPitLaneChange?: (listener: (trackId: string) => void) => () => void;
  personalBest?: (
    layout: string,
    car: string,
    user: number,
    length: number
  ) => Promise<ReferenceLap | null>;
  report?: (report: PitStopReport) => void;
  now?: () => number;
}

function sameTraffic(current?: PitRejoinTraffic, next?: PitRejoinTraffic) {
  if (current === next) return true;
  if (!current || !next) return false;
  return (
    current.position?.classBefore === next.position?.classBefore &&
    current.position?.classAfter === next.position?.classAfter &&
    current.position?.overallBefore === next.position?.overallBefore &&
    current.position?.overallAfter === next.position?.overallAfter &&
    current.trafficUncertain === next.trafficUncertain &&
    current.classTraffic?.ahead === next.classTraffic?.ahead &&
    current.classTraffic?.behind === next.classTraffic?.behind &&
    current.classTraffic?.aheadGap === next.classTraffic?.aheadGap &&
    current.classTraffic?.behindGap === next.classTraffic?.behindGap &&
    current.classTraffic?.uncertain === next.classTraffic?.uncertain &&
    current.aheadCarIdx === next.aheadCarIdx &&
    current.aheadGapSeconds === next.aheadGapSeconds &&
    current.behindCarIdx === next.behindCarIdx &&
    current.behindGapSeconds === next.behindGapSeconds
  );
}

const sameProjection = (a?: PitRejoinProjection, b?: PitRejoinProjection) =>
  a?.lossSeconds === b?.lossSeconds && sameTraffic(a, b);

/** In-memory copy for tape replays, so they never change saved data. */
export const memoryOverlay = (
  base?: Pick<PitStopModelPersistence, 'read'>
): PitStopModelPersistence => {
  const data = base ? structuredClone(base.read()) : emptyPitStopModel();
  return {
    read: () => data,
    addTransit: (key, sample) => {
      data.transit[key] = capTransitSamples([
        ...(data.transit[key] ?? []),
        sample,
      ]);
    },
    addService: (key, sample) => {
      data.service[key] = capServiceSamples([
        ...(data.service[key] ?? []),
        sample,
      ]);
    },
  };
};

export class PitStopEstimateProcessor implements TelemetryProcessor<
  PitStopEstimateSnapshot,
  typeof PIT_STOP_ESTIMATE_CHANNEL
> {
  readonly channel = PIT_STOP_ESTIMATE_CHANNEL;
  readonly tickRateHz = 10;

  private readonly detector = new PitStopDetector();
  private latest = { ...HIDDEN };
  private highWaterTime: number | null = null;
  private rewound = false;
  private personalKey = '';
  private personalRequest = 0;
  private calibrationTrack = '';
  private readonly unsubscribeCalibration?: () => void;
  private calibrationRequest = 0;

  private readonly session = new PitSession();
  private readonly traffic: RejoinTraffic;
  private readonly prediction?: PitPrediction;
  private readonly recorder?: PitStopRecorder;

  constructor(
    private readonly dependencies: PitStopEstimateDependencies | null
  ) {
    this.traffic = new RejoinTraffic(
      this.session,
      this.detector,
      dependencies?.lapTimes
    );
    if (dependencies) {
      this.prediction = new PitPrediction(
        this.session,
        this.detector,
        this.traffic,
        dependencies
      );
      this.recorder = new PitStopRecorder(
        this.session,
        this.traffic,
        dependencies
      );
      this.unsubscribeCalibration = dependencies.onPitLaneChange?.(
        (trackId) => {
          if (trackId === this.calibrationTrack) this.loadCalibration(trackId);
        }
      );
    }
  }

  init(session: Session): void {
    const changedWeekend = this.session.update(session);
    this.prediction?.init(changedWeekend);
    if (changedWeekend) {
      this.forgetCalibrationLookup();
      this.resetSession();
    }
    const subSessionId = this.session.subSessionId;
    const trackId = String(this.session.trackId);
    if (trackId !== this.calibrationTrack) {
      this.session.calibration = null;
      this.calibrationTrack = trackId;
      this.loadCalibration(trackId);
    }
    const player = this.session.cars.get(this.session.playerCarIdx);
    const user = session.DriverInfo?.DriverUserID;
    const key = JSON.stringify([
      this.session.layout,
      player?.carPath,
      user,
      subSessionId,
    ]);
    if (this.personalKey !== key) {
      this.personalKey = key;
      this.session.personal = null;
      const request = ++this.personalRequest;
      if (player && user && !this.session.isReplay()) {
        this.dependencies
          ?.personalBest?.(
            this.session.layout,
            player.carPath,
            user,
            this.session.trackLengthMetres
          )
          .then((lap) => {
            if (request === this.personalRequest) {
              this.session.personal = lap;
              this.prediction?.invalidate();
            }
          })
          .catch(() => undefined);
      }
    }
  }

  private loadCalibration(trackId: string) {
    const pitLane = this.dependencies?.pitLane;
    if (!pitLane) return;
    const request = ++this.calibrationRequest;
    pitLane(trackId, this.session.layout)
      .then((data) => {
        if (request !== this.calibrationRequest) return;
        this.session.calibration = data;
        this.prediction?.invalidate();
      })
      .catch(() => undefined);
  }

  private forgetCalibrationLookup() {
    this.personalRequest++;
    this.session.personal = null;
    this.personalKey = '';
    this.calibrationTrack = '';
    this.calibrationRequest++;
  }

  dispose(): void {
    this.unsubscribeCalibration?.();
    this.forgetCalibrationLookup();
  }

  onFrame(frame: Telemetry): void {
    const { dependencies, traffic, prediction, recorder } = this;
    if (!dependencies || !prediction || !recorder) return;
    const time = numberAt(frame, 'SessionTime');
    const rawPcts = frame.CarIdxLapDistPct?.value;
    const onPitRoad = frame.CarIdxOnPitRoad?.value;
    const surfaces = frame.CarIdxTrackSurface?.value;
    if (time === null || !rawPcts || !onPitRoad || !surfaces) return;

    const sessionNum = numberAt(frame, 'SessionNum');
    // Restarting an offline AI race can reuse both session IDs. A fresh
    // grid with a reset clock must not wait for the old race to catch up.
    const gridReset =
      this.highWaterTime !== null &&
      time < this.highWaterTime &&
      time < 1 &&
      traffic.race !== undefined &&
      this.session.subSessionId === '0' &&
      !this.session.isReplay() &&
      !booleanAt(frame, 'IsReplayPlaying') &&
      numberAt(frame, 'SessionState') === SessionState.GetInCar &&
      !booleanAt(frame, 'IsOnTrack');
    if (sessionNum !== this.session.sessionNum || gridReset) {
      this.session.sessionNum = sessionNum;
      this.highWaterTime = null;
      this.rewound = false;
      this.dropStopState();
    }
    if (this.highWaterTime !== null && time <= this.highWaterTime) {
      if (time < this.highWaterTime && !this.rewound) {
        this.rewound = true;
        prediction.clearForecast();
        this.publish(HIDDEN);
      }
      return;
    }
    if (this.rewound) {
      this.rewound = false;
      this.dropStopState();
    }
    const completed = frame.CarIdxLapCompleted?.value;

    traffic.updateProgress(
      rawPcts,
      completed,
      surfaces,
      this.highWaterTime !== null && time - this.highWaterTime < 1,
      prediction.inStop,
      frame.CarIdxLastLapTime?.value
    );
    const pcts = traffic.fractions;
    this.highWaterTime = time;
    const withdrawn = prediction.checkWithdrawal();
    const flags = numberAt(frame, 'SessionFlags') ?? 0;
    const caution = (flags & CAUTION) !== 0;
    const pitSvFlags = numberAt(frame, 'PitSvFlags') ?? 0;
    const window = this.session.window;

    const sample: DetectorFrame = {
      time,
      pct: pcts,
      onPitRoad,
      surface: surfaces,
      caution,
      playerCarIdx: this.session.playerCarIdx,
      pitstopActive: booleanAt(frame, 'PitstopActive'),
      fuelLevel: numberAt(frame, 'FuelLevel') ?? 0,
      pitSvFlags,
      repairLeft: numberAt(frame, 'PitRepairLeft') ?? 0,
      fastRepairUsed: numberAt(frame, 'FastRepairUsed') ?? undefined,
      speed: numberAt(frame, 'Speed'),
      optionalRepairLeft: numberAt(frame, 'PitOptRepairLeft') ?? 0,
      playerTowing: (numberAt(frame, 'PlayerCarTowTime') ?? 0) > 0,
      playerReversing: (numberAt(frame, 'Gear') ?? 0) < 0,
      trackLengthMetres: this.session.trackLengthMetres,
      roadEntryPct: resolveRoadBoundary(
        this.session.calibration?.saved?.pitRoadEntryPct,
        this.session.calibration?.saved?.pitRoadEntrySource,
        this.session.calibration?.community?.pitRoadEntryPct
      ),
      roadExitPct: resolveRoadBoundary(
        this.session.calibration?.saved?.pitRoadExitPct,
        this.session.calibration?.saved?.pitRoadExitSource,
        this.session.calibration?.community?.pitRoadExitPct
      ),
      beforePct: window.before,
      afterPct: window.after,
    };
    const events = this.detector.update(sample);

    traffic.updateField(
      dependencies.referenceLaps(),
      surfaces,
      !!completed &&
        this.session.sessionType === 'Race' &&
        numberAt(frame, 'SessionState') === SessionState.Racing
    );
    const include: Include = (carIdx) =>
      carIdx !== this.session.playerCarIdx &&
      !this.session.cars.get(carIdx)?.ignored &&
      onPitRoad[carIdx] !== true &&
      surfaces[carIdx] !== TrackLocation.NotInWorld;

    // The approach surface also covers pit exit. Only stop projecting
    // a car at racing speed when it is on the known entry side.
    const includeTraffic: Include = (i) =>
      include(i) &&
      !(
        surfaces[i] === TrackLocation.ApproachingPits &&
        prediction.onApproach(pcts[i])
      );
    if (events.playerEntered) {
      // The previous driving forecast was just revoked. Rebuild it before
      // freezing the entry traffic, then use the normal in-lane countdown.
      if (withdrawn && !prediction.inStop) {
        this.publish(prediction.predict(frame, sample, includeTraffic, true));
      }
      prediction.enter(
        frame.CarIdxLap?.value?.[this.session.playerCarIdx],
        this.latest
      );
    }
    if (!onPitRoad[this.session.playerCarIdx]) prediction.captureExit(include);

    if (
      events.playerEntered ||
      events.opponentsEntered.length ||
      events.completed.length
    ) {
      if (prediction.inStop && events.opponentsEntered.length)
        prediction.rivalsEntered(events.opponentsEntered);
      const field = recorder.observe(
        events,
        this.detector,
        frame,
        time,
        onPitRoad
      );
      for (const stop of events.completed) {
        const car = this.session.cars.get(stop.carIdx);
        if (!car || car.ignored) continue;
        const entry =
          stop.carIdx === this.session.playerCarIdx
            ? prediction.finish()
            : null;
        if (
          recorder.record(
            stop,
            include,
            prediction.maxStopSeconds,
            entry,
            field
          )
        )
          prediction.invalidate();
      }
    }

    this.publish(
      prediction.predict(
        frame,
        sample,
        includeTraffic,
        onPitRoad[this.session.playerCarIdx] !== true
      )
    );
  }

  private publish(next: PitStopEstimateSnapshot) {
    const current = this.latest;
    if (
      current.state === next.state &&
      sameProjection(current, next) &&
      sameTraffic(current.fuelTraffic, next.fuelTraffic) &&
      sameProjection(current.leaveNow, next.leaveNow) &&
      current.offsetPct === next.offsetPct &&
      current.offsetNearPct === next.offsetNearPct &&
      current.offsetFarPct === next.offsetFarPct &&
      current.lapsLost === next.lapsLost &&
      current.fuelStopNeeded === next.fuelStopNeeded &&
      current.inStop === next.inStop &&
      current.sessionNum === next.sessionNum
    ) {
      return;
    }
    this.latest = { ...next, version: current.version + 1 };
  }

  private dropStopState(): void {
    this.prediction?.resetStop();
    this.traffic.resetProgress();
    this.detector.reset();
    this.recorder?.reset();
  }

  private resetSession() {
    this.dropStopState();
    this.session.sessionNum = null;
    this.highWaterTime = null;
    this.rewound = false;

    this.traffic.clearReferences();
    this.prediction?.resetSession();
    this.publish(HIDDEN);
  }

  onLifecycle(event: SessionLifecycleEvent): void {
    if (event.type === 'enter') this.session.watchingReplay = event.replay;
    if (event.type === 'disconnect') {
      this.prediction?.disconnect();
      this.forgetCalibrationLookup();
    }
    this.resetSession();
  }

  snapshot(): PitStopEstimateSnapshot {
    return this.latest;
  }
}
