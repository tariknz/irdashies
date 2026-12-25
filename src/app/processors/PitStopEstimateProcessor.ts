import type {
  FuelProjectionSnapshot,
  PitSampleRejection,
  PitStopEstimateBreakdown,
  PitStopEstimateSnapshot,
  PitStopModelFile,
  PitStopReport,
  ReferenceLap,
  LapTimesSnapshot,
  PitStopTaintReason,
  ReferenceLapsSnapshot,
  SavedPitLaneData,
  Session,
  SessionLifecycleEvent,
  Telemetry,
} from '@irdashies/types';
import { GlobalFlags, TrackLocation } from '@irdashies/types';
import { PitSvFlags } from '../../types/irSdk/enums';
import type { PitStopModelPersistence } from '../storage/pitStopModel';
import type { TelemetryProcessor } from './TelemetryProcessor';
import { PitStopDetector } from './pitStop/PitStopDetector';
import type {
  CompletedStop,
  PlayerStopProgress,
} from './pitStop/PitStopDetector';
import {
  circularMedian,
  advanceTyres,
  fuelStopNeeded,
  isProvisionalLane,
  lapSeconds,
  liveServiceEstimate,
  longestStopSeconds,
  newTyreClock,
  normaliseLapPct,
  parseSpeedKph,
  projectTraffic,
  parseTrackLengthMetres,
  rejoinOffset,
  resolveLaneLoss,
  resolveServiceRule,
  serviceEstimate,
  serviceKey,
  forwardPct,
  median,
  spanSeconds,
  MAX_LANE_SAMPLE_STATIONARY_SECONDS,
  MIN_LANE_SAMPLE_STATIONARY_SECONDS,
  transitKey,
  tyreCount,
  type Estimate,
  type ResolvedServiceRule,
  type ServiceRequest,
  type TyreClock,
} from './pitStop/pitStopModel';
import { ruleSetKey } from './pitStop/pitServiceRules';

export const PIT_STOP_ESTIMATE_CHANNEL = 'pit-stop-estimate.snapshot';

/** Measuring window around the lane, in metres. */
const WINDOW_BEFORE_METRES = 300;
const WINDOW_AFTER_METRES = 500;
const FALLBACK_WINDOW_PCT = 0.05;
/** Recent stops kept per class to guess how long one in progress will last. */
const MAX_OPPONENT_STOPS = 15;
/** The service itself was still seen in full on these stops. */
const SERVICE_SAFE_TAINTS: ReadonlySet<PitStopTaintReason> = new Set([
  'caution',
  'approachNotSeen',
  'approachTooOld',
  'longStop',
]);
const CAUTION = GlobalFlags.Caution | GlobalFlags.CautionWaving;

export interface PitStopEstimateDependencies {
  persistence: PitStopModelPersistence;
  referenceLaps: () => ReferenceLapsSnapshot | undefined;
  /** Each car's recent pace, so cars move at their own speed during a stop. */
  lapTimes?: () => LapTimesSnapshot | undefined;
  fuel: () => FuelProjectionSnapshot | undefined;
  /** Saved pit lane calibration, used until a stop has been seen here. */
  pitLane?: (trackId: string) => Promise<SavedPitLaneData | null>;
  report?: (report: PitStopReport) => void;
  now?: () => number;
}

interface Around {
  ahead: number | null;
  behind: number | null;
  aheadGap: number | null;
  behindGap: number | null;
}

const NO_AROUND: Around = {
  ahead: null,
  behind: null,
  aheadGap: null,
  behindGap: null,
};

interface CarInfo {
  carId: number;
  carClassId: number;
  carPath: string;
  classEstLapSeconds: number;
  ignored: boolean;
}

/** The estimate at pit entry. `service` follows the pit menu until it starts. */
interface StopPlan {
  lane: Estimate;
  service: Estimate;
  rule: ResolvedServiceRule;
  tyres: TyreClock;
  weak: boolean;
  reference: ReferenceLap | null;
  fallbackLap: number | null;
}

type Include = (carIdx: number) => boolean;

const numberAt = (frame: Telemetry, key: keyof Telemetry): number | null => {
  const value = frame[key]?.value?.[0];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
};

const booleanAt = (frame: Telemetry, key: keyof Telemetry): boolean =>
  frame[key]?.value?.[0] === true;

const wrap01 = (value: number) => ((value % 1) + 1) % 1;

const round = (value: number | null, places: number) =>
  value === null ? null : Number(value.toFixed(places));

const sampleTime = (
  byKey: Readonly<Record<string, readonly { at: number }[]>>,
  now: number
) =>
  Object.values(byKey).reduce(
    (latest, samples) =>
      samples.reduce((last, sample) => Math.max(last, sample.at + 1), latest),
    now
  );

const hiddenSnapshot = (version: number): PitStopEstimateSnapshot => ({
  state: 'hidden',
  offsetPct: null,
  offsetFarPct: null,
  offsetNearPct: null,
  lapsLost: 0,
  lossSeconds: null,
  fuelStopNeeded: null,
  inStop: false,
  aheadCarIdx: null,
  aheadGapSeconds: null,
  behindCarIdx: null,
  behindGapSeconds: null,
  trafficUncertain: false,
  sessionNum: null,
  version,
});

export const OVERLAY_SAMPLES_PER_KEY = 12;

/** In-memory copy for tape replays, so they never change saved data. */
export const memoryOverlay = (
  base: PitStopModelPersistence
): PitStopModelPersistence => {
  const data: PitStopModelFile = structuredClone(base.read());
  return {
    read: () => data,
    addTransit: (key, sample) => {
      const samples = [...(data.transit[key] ?? []), sample];
      const sameSource = samples.filter(
        (entry) => entry.source === sample.source
      );
      if (sameSource.length > OVERLAY_SAMPLES_PER_KEY) {
        samples.splice(samples.indexOf(sameSource[0]), 1);
      }
      data.transit[key] = samples;
    },
    addService: (key, sample) => {
      data.service[key] = [...(data.service[key] ?? []), sample].slice(
        -OVERLAY_SAMPLES_PER_KEY
      );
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
  private latest: PitStopEstimateSnapshot = hiddenSnapshot(0);
  private version = 0;

  private cars = new Map<number, CarInfo>();
  private playerCarIdx = -1;
  private trackId = 0;
  private seriesId = 0;
  private ruleSet = 'default';
  private build = '';
  private trackLengthMetres = 0;
  private pitSpeedLimitKph = 0;
  private tankLitres = 0;
  private tankPct = 1;
  private sessionTypes = new Map<number, string>();
  private sessionNum: number | null = null;
  private watchingReplay = false;
  private simReplay = false;
  private highWaterTime: number | null = null;
  private rewound = false;
  private calibration: SavedPitLaneData | null = null;
  private calibrationTrack = '';
  private calibrationScope = '';
  private calibrationRequest = 0;
  private subSessionId = '';

  private resolvedService: ResolvedServiceRule | null = null;
  private resolvedLane: Estimate | null = null;
  private resolvedFor: unknown = null;
  private resolvedReferenceVersion = -1;
  private samplesAdded = 0;
  private resolvedSamples = -1;
  private referenceVersion = -1;
  private bestLaps = new Map<number, ReferenceLap>();
  private classLaps = new Map<number, ReferenceLap>();

  private lastBreakdown: PitStopEstimateBreakdown | null = null;
  private lastPlan: StopPlan | null = null;
  private lastTraffic: Around = NO_AROUND;
  private stopPlan: StopPlan | null = null;
  private lastExitTraffic: Around = NO_AROUND;
  private readonly pcts: number[] = [];
  private readonly paces: number[] = [];
  private pacesFor: unknown = null;
  private readonly pitLosses: number[] = [];
  private opponentStops = new Map<
    number,
    { stops: number[]; typical: number }
  >();
  private maxStopSeconds = MAX_LANE_SAMPLE_STATIONARY_SECONDS;
  private pitLanePositions: {
    entryPct: number | null;
    exitPct: number | null;
  } | null = null;
  private pendingPrediction:
    | ({
        breakdown: PitStopEstimateBreakdown | null;
        lap: number | null;
      } & Around)
    | null = null;

  constructor(
    private readonly dependencies: PitStopEstimateDependencies | null
  ) {}

  init(session: Session): void {
    const weekend = session.WeekendInfo;
    const driverInfo = session.DriverInfo;
    this.cars = new Map();
    for (const driver of driverInfo?.Drivers ?? []) {
      this.cars.set(driver.CarIdx, {
        carId: driver.CarID,
        carClassId: driver.CarClassID,
        carPath: driver.CarPath ?? '',
        classEstLapSeconds: driver.CarClassEstLapTime,
        ignored: driver.CarIsPaceCar === 1 || driver.IsSpectator === 1,
      });
    }
    this.playerCarIdx = driverInfo?.DriverCarIdx ?? -1;
    this.trackId = weekend?.TrackID ?? 0;
    this.seriesId = weekend?.SeriesID ?? 0;
    this.ruleSet = ruleSetKey(weekend?.AltAssetTag);
    this.build = weekend?.BuildVersion ?? '';
    this.simReplay = weekend?.SimMode === 'replay';
    this.trackLengthMetres = parseTrackLengthMetres(weekend?.TrackLength);
    this.pitSpeedLimitKph = parseSpeedKph(weekend?.TrackPitSpeedLimit);
    this.tankLitres = driverInfo?.DriverCarFuelMaxLtr ?? 0;
    this.tankPct = driverInfo?.DriverCarMaxFuelPct || 1;
    this.sessionTypes = new Map(
      (session.SessionInfo?.Sessions ?? []).map((entry) => [
        entry.SessionNum,
        entry.SessionType,
      ])
    );
    this.resolvedFor = null;
    this.pitLanePositions = null;
    const subSessionId = String(weekend?.SubSessionID ?? '');
    if (subSessionId !== this.subSessionId) {
      this.subSessionId = subSessionId;
      this.highWaterTime = null;
      this.rewound = false;
      this.dropStopState();
    }
    this.loadCalibration(subSessionId);
  }

  private loadCalibration(scope: string) {
    const pitLane = this.dependencies?.pitLane;
    const trackId = String(this.trackId);
    if (
      !pitLane ||
      (trackId === this.calibrationTrack && scope === this.calibrationScope)
    )
      return;
    if (trackId !== this.calibrationTrack) this.calibration = null;
    this.calibrationTrack = trackId;
    this.calibrationScope = scope;
    const request = ++this.calibrationRequest;
    pitLane(trackId)
      .then((data) => {
        if (request !== this.calibrationRequest) return;
        this.calibration = data ?? this.calibration;
        this.resolvedFor = null;
        this.pitLanePositions = null;
      })
      .catch(() => undefined);
  }

  private forgetCalibrationLookup() {
    this.calibrationTrack = '';
    this.calibrationScope = '';
    this.calibrationRequest++;
  }

  onFrame(frame: Telemetry): void {
    if (!this.dependencies) return;
    const time = numberAt(frame, 'SessionTime');
    const rawPcts = frame.CarIdxLapDistPct?.value;
    const onPitRoad = frame.CarIdxOnPitRoad?.value;
    const surfaces = frame.CarIdxTrackSurface?.value;
    if (time === null || !rawPcts || !onPitRoad || !surfaces) return;

    const sessionNum = numberAt(frame, 'SessionNum');
    if (sessionNum !== this.sessionNum) {
      this.sessionNum = sessionNum;
      this.highWaterTime = null;
      this.rewound = false;
      this.dropStopState();
    }
    if (this.highWaterTime !== null && time <= this.highWaterTime) {
      if (time < this.highWaterTime && !this.rewound) {
        this.rewound = true;
        this.lastBreakdown = null;
        this.lastPlan = null;
        this.lastTraffic = NO_AROUND;
        this.publish(hiddenSnapshot(0));
      }
      return;
    }
    if (this.rewound) {
      this.rewound = false;
      this.dropStopState();
    }
    this.highWaterTime = time;

    const pcts = this.pcts;
    pcts.length = rawPcts.length;
    for (let i = 0; i < rawPcts.length; i++) {
      pcts[i] = normaliseLapPct(rawPcts[i]);
    }

    const flags = numberAt(frame, 'SessionFlags') ?? 0;
    const caution = (flags & CAUTION) !== 0;
    const pitSvFlags = numberAt(frame, 'PitSvFlags') ?? 0;
    const window = this.windowPct();

    const events = this.detector.update({
      time,
      pct: pcts,
      onPitRoad,
      surface: surfaces,
      caution,
      playerCarIdx: this.playerCarIdx,
      pitstopActive: booleanAt(frame, 'PitstopActive'),
      fuelLevel: numberAt(frame, 'FuelLevel') ?? 0,
      pitSvFlags,
      repairLeft: numberAt(frame, 'PitRepairLeft') ?? 0,
      optRepairLeft: numberAt(frame, 'PitOptRepairLeft') ?? 0,
      playerTowing: (numberAt(frame, 'PlayerCarTowTime') ?? 0) > 0,
      playerReversing: (numberAt(frame, 'Gear') ?? 0) < 0,
      beforePct: window.before,
      afterPct: window.after,
    });

    this.refreshReferenceLaps();
    const include: Include = (carIdx) =>
      carIdx !== this.playerCarIdx &&
      !this.cars.get(carIdx)?.ignored &&
      surfaces[carIdx] !== TrackLocation.NotInWorld;
    const racing: Include = (carIdx) =>
      include(carIdx) && onPitRoad[carIdx] !== true;

    if (events.playerEntered) {
      const lap = frame.CarIdxLap?.value?.[this.playerCarIdx];
      this.pendingPrediction = {
        breakdown: this.lastBreakdown,
        lap: typeof lap === 'number' && lap >= 0 ? lap : null,
        ...this.lastTraffic,
      };
      this.stopPlan = this.lastPlan;
    }
    if (events.playerExited) {
      this.lastExitTraffic = this.actualTraffic(pcts, racing);
    }
    for (const stop of events.completed) this.recordStop(stop, pcts, racing);

    this.predict(
      frame,
      time,
      pcts,
      include,
      onPitRoad,
      surfaces,
      caution,
      pitSvFlags
    );
  }

  /**
   * Cars around the rejoin point when the player gets there, each moved at its
   * own pace: its recent laps, or its class estimate scaled to the player's
   * pace against the player's class estimate.
   */
  private projectedTraffic(
    pcts: readonly number[],
    include: Include,
    offsetPct: number | null,
    lossSeconds: number,
    rejoinPct: number | null,
    reference: ReferenceLap | null,
    fallbackLap: number | null,
    carLossSeconds?: (carIdx: number) => number
  ): Around {
    const player = this.cars.get(this.playerCarIdx);
    if (offsetPct === null || !player) return NO_AROUND;

    this.refreshPaces();
    const cleanPace = (carIdx: number) => this.paces[carIdx] ?? 0;
    const playerPace =
      cleanPace(this.playerCarIdx) > 0
        ? cleanPace(this.playerCarIdx)
        : reference
          ? reference.finishTime - reference.startTime
          : (fallbackLap ?? 0);
    const scale =
      player.classEstLapSeconds > 0
        ? playerPace / player.classEstLapSeconds
        : 1;
    const traffic = projectTraffic({
      playerPct: pcts[this.playerCarIdx],
      offsetPct,
      lossSeconds,
      exitPct: rejoinPct,
      reference,
      fallbackLapSeconds: fallbackLap,
      playerLapSeconds: playerPace,
      carPcts: pcts,
      carLapSeconds: (carIdx) => {
        const own = cleanPace(carIdx);
        if (own > 0) return own;
        const estimate = this.cars.get(carIdx)?.classEstLapSeconds ?? 0;
        return estimate > 0 ? estimate * scale : 0;
      },
      carLossSeconds,
      include,
    });
    const round2 = (value: number | null) =>
      value === null ? null : Number(value.toFixed(2));
    return {
      ahead: traffic.ahead,
      behind: traffic.behind,
      aheadGap: round2(traffic.aheadGap),
      behindGap: round2(traffic.behindGap),
    };
  }

  private refreshPaces() {
    const clean = this.dependencies?.lapTimes?.()?.cleanLapTimeHistory;
    if (clean === this.pacesFor) return;
    this.pacesFor = clean;
    this.paces.length = 0;
    for (const laps of clean ?? []) this.paces.push(median(laps ?? []) ?? 0);
  }

  /** The cars either side right now, with nothing left to lose. */
  private actualTraffic(pcts: readonly number[], include: Include): Around {
    const classLap = this.cars.get(this.playerCarIdx)?.classEstLapSeconds ?? 0;
    return this.projectedTraffic(
      pcts,
      include,
      0,
      0,
      null,
      this.referenceFor(this.playerCarIdx),
      classLap > 0 ? classLap : null
    );
  }

  /**
   * Seconds each car in the pits still has to lose, or -1 when it cannot be
   * placed: its entry was not seen, or it is parked rather than being served.
   */
  private refreshPitLosses(
    time: number,
    pcts: readonly number[],
    onPitRoad: readonly boolean[],
    reference: ReferenceLap | null,
    fallbackLap: number | null,
    laneSeconds: number,
    playerService: number
  ) {
    const lap = reference ? lapSeconds(reference) : (fallbackLap ?? 0);
    this.pitLosses.length = pcts.length;
    for (let carIdx = 0; carIdx < pcts.length; carIdx++) {
      const stop =
        carIdx === this.playerCarIdx
          ? null
          : this.detector.stopProgress(carIdx);
      if (!stop || !(pcts[carIdx] >= 0)) {
        this.pitLosses[carIdx] = onPitRoad[carIdx] ? -1 : 0;
        continue;
      }
      if (stop.stationarySeconds > this.maxStopSeconds) {
        this.pitLosses[carIdx] = -1;
        continue;
      }
      const anchored = Number.isFinite(stop.windowStartTime);
      const startPct = anchored ? stop.windowStartPct : stop.entryPct;
      const startTime = anchored ? stop.windowStartTime : stop.entryTime;
      const driven =
        (reference && spanSeconds(reference, startPct, pcts[carIdx])) ??
        forwardPct(startPct, pcts[carIdx]) * lap;
      const classId = this.cars.get(carIdx)?.carClassId ?? -1;
      const expected = this.opponentStops.get(classId)?.typical;
      const stationary =
        onPitRoad[carIdx] && !stop.leftStall
          ? Math.max(expected ?? playerService, stop.stationarySeconds)
          : stop.stationarySeconds;
      this.pitLosses[carIdx] = Math.max(
        0,
        laneSeconds + stationary - (time - startTime - driven)
      );
    }
  }

  private windowPct() {
    if (!(this.trackLengthMetres > 0)) {
      return { before: FALLBACK_WINDOW_PCT, after: FALLBACK_WINDOW_PCT };
    }
    return {
      before: Math.min(0.1, WINDOW_BEFORE_METRES / this.trackLengthMetres),
      after: Math.min(0.1, WINDOW_AFTER_METRES / this.trackLengthMetres),
    };
  }

  private refreshReferenceLaps() {
    const snapshot = this.dependencies?.referenceLaps();
    if (!snapshot || snapshot.version === this.referenceVersion) return;
    this.referenceVersion = snapshot.version;
    this.bestLaps = new Map(snapshot.bestLaps);
    this.classLaps = new Map(snapshot.persistedLaps);
  }

  private referenceFor(carIdx: number): ReferenceLap | null {
    const car = this.cars.get(carIdx);
    return (
      this.bestLaps.get(carIdx) ??
      (car ? this.classLaps.get(car.carClassId) : undefined) ??
      null
    );
  }

  private recordStop(
    stop: CompletedStop,
    pcts: readonly number[],
    include: Include
  ) {
    const deps = this.dependencies;
    const car = this.cars.get(stop.carIdx);
    if (!deps || !car || car.ignored) return;
    const isPlayer = stop.carIdx === this.playerCarIdx;
    if (isPlayer) this.stopPlan = null;
    const laneRejected = this.laneRejection(stop);
    if (!isPlayer && laneRejected === null) {
      const stops = [
        ...(this.opponentStops.get(car.carClassId)?.stops ?? []),
        stop.stationarySeconds,
      ].slice(-MAX_OPPONENT_STOPS);
      this.opponentStops.set(car.carClassId, {
        stops,
        typical: median(stops) ?? stop.stationarySeconds,
      });
    }
    const reference = this.referenceFor(stop.carIdx);
    const referenceSeconds = reference
      ? spanSeconds(reference, stop.windowStartPct, stop.windowEndPct)
      : null;
    const now = (deps.now ?? Date.now)();
    const file = deps.persistence.read();
    const context = {
      build: this.build,
      seriesId: this.seriesId,
      trackId: this.trackId,
      carId: car.carId,
      carClassId: car.carClassId,
      ruleSet: this.ruleSet,
    };

    if (laneRejected === null) {
      const key = transitKey(this.trackId, car.carId);
      deps.persistence.addTransit(key, {
        ...context,
        at: sampleTime(file.transit, now),
        source: isPlayer ? 'player' : 'opponent',
        pitSpeedLimitKph: this.pitSpeedLimitKph,
        entryPct: stop.entryPct,
        exitPct: stop.exitPct,
        windowSeconds: stop.windowSeconds,
        stationarySeconds: stop.stationarySeconds,
        referenceSeconds,
        windowStartPct: stop.windowStartPct,
        windowEndPct: stop.windowEndPct,
      });
      this.samplesAdded++;
    }

    if (!isPlayer) return;
    const service = stop.service;
    const serviceRejected: PitSampleRejection | null = this.isReplay()
      ? 'replay'
      : stop.taintReasons.some((reason) => !SERVICE_SAFE_TAINTS.has(reason))
        ? 'tainted'
        : !service || service.serviceSeconds <= 0
          ? 'noService'
          : service.repeated
            ? 'repeatedService'
            : null;
    if (service && serviceRejected === null) {
      const key = serviceKey(this.ruleSet, car.carId);
      deps.persistence.addService(key, {
        ...context,
        at: sampleTime(file.service, now),
        serviceSeconds: service.serviceSeconds,
        stationarySeconds: stop.stationarySeconds,
        fuelAddedLitres: service.fuelAddedLitres,
        fuelSeconds: service.fuelSeconds,
        tankLitres: this.tankLitres,
        tankPct: this.tankPct,
        tyresChanged: service.tyresChanged,
        repairSeconds: service.repairSeconds,
        optionalRepairSeconds: service.optionalRepairSeconds,
        fastRepair: service.fastRepair,
        tearOff: service.tearOff,
      });
      this.samplesAdded++;
    }

    const prediction = this.pendingPrediction;
    this.pendingPrediction = null;
    if (this.isReplay()) return;
    // The car is at the window end, back to racing speed.
    const actual = this.actualTraffic(pcts, include);
    const atExit = this.lastExitTraffic;
    this.lastExitTraffic = NO_AROUND;
    deps.report?.({
      at: now,
      seriesId: this.seriesId,
      sessionType:
        (this.sessionNum !== null
          ? this.sessionTypes.get(this.sessionNum)
          : undefined) ?? '',
      lap: prediction?.lap ?? null,
      cautionDuringStop: stop.caution,
      taintReasons: stop.taintReasons,
      firstTaintSeconds: stop.firstTaintSeconds,
      trackId: this.trackId,
      carId: car.carId,
      carClassId: car.carClassId,
      carPath: car.carPath,
      ruleSet: this.ruleSet,
      build: this.build,
      predicted: prediction?.breakdown ?? null,
      actualLossSeconds:
        !stop.tainted && referenceSeconds !== null
          ? Number((stop.windowSeconds - referenceSeconds).toFixed(2))
          : null,
      actualStationarySeconds: Number(stop.stationarySeconds.toFixed(2)),
      actualServiceSeconds: Number((service?.serviceSeconds ?? 0).toFixed(2)),
      actualFuelLitres: Number((service?.fuelAddedLitres ?? 0).toFixed(2)),
      actualFuelSeconds:
        service?.fuelSeconds != null
          ? Number(service.fuelSeconds.toFixed(2))
          : null,
      actualTyres: tyreCount(service?.tyresChanged ?? 0),
      predictedAheadCarIdx: prediction?.ahead ?? null,
      predictedBehindCarIdx: prediction?.behind ?? null,
      actualAheadCarIdx: actual.ahead,
      actualBehindCarIdx: actual.behind,
      predictedAheadGapSeconds: prediction?.aheadGap ?? null,
      predictedBehindGapSeconds: prediction?.behindGap ?? null,
      actualAheadGapSeconds: actual.aheadGap,
      actualBehindGapSeconds: actual.behindGap,
      exitAheadCarIdx: atExit.ahead,
      exitBehindCarIdx: atExit.behind,
      exitAheadGapSeconds: atExit.aheadGap,
      exitBehindGapSeconds: atExit.behindGap,
      actualLaneSeconds:
        !stop.tainted && referenceSeconds !== null
          ? Number(
              (
                stop.windowSeconds -
                stop.stationarySeconds -
                referenceSeconds
              ).toFixed(2)
            )
          : null,
      actualRepairSeconds: Number((service?.repairSeconds ?? 0).toFixed(1)),
      actualOptionalRepairSeconds: Number(
        (service?.optionalRepairSeconds ?? 0).toFixed(1)
      ),
      referenceSource: this.bestLaps.has(stop.carIdx)
        ? 'best'
        : reference
          ? 'class'
          : 'none',
      laneRejected,
      serviceRejected,
    });
  }

  private laneRejection(stop: CompletedStop): PitSampleRejection | null {
    if (this.isReplay()) return 'replay';
    if (stop.tainted || !(stop.windowSeconds > 0)) return 'tainted';
    if (!this.isRace()) return 'notRace';
    if (stop.stationarySeconds < MIN_LANE_SAMPLE_STATIONARY_SECONDS) {
      return 'driveThrough';
    }
    if (stop.stationarySeconds > this.maxStopSeconds) return 'longStop';
    // A car that needed repairs may have limped through the lane.
    if ((stop.service?.repairSeconds ?? 0) > 0) return 'repair';
    return null;
  }

  private isRace(): boolean {
    return (
      this.sessionNum !== null &&
      this.sessionTypes.get(this.sessionNum) === 'Race'
    );
  }

  /**
   * Confirmed or hand-set markers first, then the median of stops seen here,
   * then an unconfirmed marker. Cached, as every saved stop is read.
   */
  private entryExit(): { entryPct: number | null; exitPct: number | null } {
    if (this.pitLanePositions) return this.pitLanePositions;
    const saved = this.calibration;
    const file = (
      this.dependencies as PitStopEstimateDependencies
    ).persistence.read();
    const prefix = `${this.trackId}:`;
    const entries: number[] = [];
    const exits: number[] = [];
    for (const [key, samples] of Object.entries(file.transit)) {
      if (!key.startsWith(prefix)) continue;
      for (const sample of samples) {
        entries.push(sample.entryPct);
        exits.push(sample.exitPct);
      }
    }
    this.pitLanePositions = {
      entryPct:
        (saved?.pitEntrySource ? saved.pitEntryPct : null) ??
        circularMedian(entries) ??
        saved?.pitEntryPct ??
        null,
      exitPct:
        (saved?.pitExitSource ? saved.pitExitPct : null) ??
        circularMedian(exits) ??
        saved?.pitExitPct ??
        null,
    };
    return this.pitLanePositions;
  }

  private resolve(player: CarInfo, reference: ReferenceLap | null) {
    const deps = this.dependencies as PitStopEstimateDependencies;
    const file = deps.persistence.read();
    if (
      this.resolvedFor === file &&
      this.resolvedSamples === this.samplesAdded &&
      this.resolvedReferenceVersion === this.referenceVersion &&
      this.resolvedService !== null
    ) {
      return;
    }
    this.resolvedFor = file;
    this.resolvedSamples = this.samplesAdded;
    this.resolvedReferenceVersion = this.referenceVersion;
    this.pitLanePositions = null;
    const { entryPct, exitPct } = this.entryExit();
    this.resolvedService = resolveServiceRule({
      file,
      ruleSet: this.ruleSet,
      carId: player.carId,
      carClassId: player.carClassId,
      carPath: player.carPath,
      tankLitres: this.tankLitres,
    });
    this.maxStopSeconds = longestStopSeconds(
      this.resolvedService.rule,
      this.tankLitres * this.tankPct
    );
    this.resolvedLane = resolveLaneLoss({
      file,
      trackId: this.trackId,
      carId: player.carId,
      carClassId: player.carClassId,
      maxStationarySeconds: this.maxStopSeconds,
      reference,
      entryPct,
      exitPct,
      trackLengthMetres: this.trackLengthMetres,
      pitSpeedLimitKph: this.pitSpeedLimitKph,
    });
  }

  private predict(
    frame: Telemetry,
    time: number,
    pcts: readonly number[],
    include: Include,
    onPitRoad: readonly boolean[],
    surfaces: readonly number[],
    caution: boolean,
    pitSvFlags: number
  ) {
    const player = this.cars.get(this.playerCarIdx);
    const playerPct = pcts[this.playerCarIdx];
    const progress = this.detector.playerStop(this.playerCarIdx);
    const plan = progress ? this.stopPlan : null;
    const visible =
      !!player &&
      !this.isReplay() &&
      this.isRace() &&
      booleanAt(frame, 'IsOnTrack') &&
      playerPct >= 0 &&
      (plan !== null || onPitRoad[this.playerCarIdx] !== true) &&
      surfaces[this.playerCarIdx] !== TrackLocation.NotInWorld;
    if (!visible || !player) {
      this.lastBreakdown = null;
      this.lastPlan = null;
      this.lastTraffic = NO_AROUND;
      this.publish(hiddenSnapshot(0));
      return;
    }

    const reference = this.referenceFor(this.playerCarIdx);
    const fallbackLap =
      player.classEstLapSeconds > 0 ? player.classEstLapSeconds : null;
    const fuel = this.dependencies?.fuel();
    const stopNeeded = fuel
      ? fuelStopNeeded(
          fuel.fuelLevel,
          fuel.estimatedLapsRemaining,
          fuel.hasValidRaceEstimate,
          fuel.completedLaps
        )
      : null;

    if (plan && progress) {
      this.publishStop(
        plan,
        progress,
        frame,
        time,
        pcts,
        include,
        onPitRoad,
        caution,
        pitSvFlags,
        stopNeeded
      );
      return;
    }

    this.resolve(player, reference);
    const lane = this.resolvedLane;
    const service = this.resolvedService as ResolvedServiceRule;

    const request = this.serviceRequest(frame, pitSvFlags);
    const serviceTime = serviceEstimate(service, request);

    if (!lane) {
      this.lastBreakdown = null;
      this.lastPlan = null;
      this.lastTraffic = NO_AROUND;
      this.publish({
        ...hiddenSnapshot(0),
        state: 'calibrating',
        fuelStopNeeded: stopNeeded,
        sessionNum: this.sessionNum,
      });
      return;
    }

    const loss = lane.seconds + serviceTime.seconds;
    const near = lane.nearSeconds + serviceTime.nearSeconds;
    const far = lane.farSeconds + serviceTime.farSeconds;

    this.lastBreakdown = {
      lossSeconds: loss,
      lossFarSeconds: far,
      lossNearSeconds: near,
      laneSeconds: lane.seconds,
      laneSource: lane.source,
      serviceSeconds: serviceTime.seconds,
      fuelRateSource: service.fuelRateSource,
      tyreSource: service.tyreSource,
      overheadSeconds:
        request.fuelLitres > 0 || request.tyres > 0 || request.repairSeconds > 0
          ? service.rule.overheadSeconds
          : 0,
      overheadSource: service.overheadSource,
      fuelLitres: request.fuelLitres,
      fuelSource: request.fuelLitres > 0 ? 'pitMenu' : 'none',
      tyres: request.tyres,
      repairSeconds: request.repairSeconds,
      tableRow: service.tableRow,
      ruleFamily: service.family,
    };

    const weak =
      isProvisionalLane(lane.source) ||
      (request.fuelLitres > 0 && service.fuelRateSource === 'generic') ||
      (request.tyres > 0 && service.tyreSource === 'generic');
    this.lastPlan = {
      lane,
      service: serviceTime,
      rule: service,
      tyres: newTyreClock(),
      weak,
      reference,
      fallbackLap,
    };
    this.refreshPitLosses(
      time,
      pcts,
      onPitRoad,
      reference,
      fallbackLap,
      lane.seconds,
      serviceTime.seconds
    );
    this.publishRejoin({
      losses: { mid: loss, near, far },
      pcts,
      include,
      reference,
      fallbackLap,
      rejoinPct: this.windowEndPct(),
      state: caution ? 'unreliable' : weak ? 'calibrating' : 'ok',
      stopNeeded,
      inStop: false,
    });
  }

  /** What the pit menu asks for now. Flags clear as each job is finished. */
  private serviceRequest(
    frame: Telemetry,
    pitSvFlags: number,
    fuelAdded = 0
  ): ServiceRequest {
    const fuelAtStart = (numberAt(frame, 'FuelLevel') ?? 0) - fuelAdded;
    const space = Math.max(0, this.tankLitres * this.tankPct - fuelAtStart);
    return {
      fuelLitres:
        (pitSvFlags & PitSvFlags.FuelFill) !== 0
          ? Math.min(space, Math.max(0, numberAt(frame, 'PitSvFuel') ?? 0))
          : 0,
      tyres: tyreCount(pitSvFlags),
      repairSeconds:
        (pitSvFlags & PitSvFlags.FastRepair) !== 0
          ? 0
          : Math.max(0, numberAt(frame, 'PitRepairLeft') ?? 0),
    };
  }

  /**
   * During a stop: the lane loss planned at pit entry plus the service as it
   * stands now, less the time already lost since the window start.
   */
  private publishStop(
    plan: StopPlan,
    progress: PlayerStopProgress,
    frame: Telemetry,
    time: number,
    pcts: readonly number[],
    include: Include,
    onPitRoad: readonly boolean[],
    caution: boolean,
    pitSvFlags: number,
    stopNeeded: boolean | null
  ) {
    const { reference, fallbackLap } = plan;
    const playerPct = pcts[this.playerCarIdx];
    const anchored = Number.isFinite(progress.windowStartTime);
    const startTime = anchored ? progress.windowStartTime : progress.entryTime;
    const startPct = anchored ? progress.windowStartPct : progress.entryPct;
    const driven = reference
      ? (spanSeconds(reference, startPct, playerPct) ??
        forwardPct(startPct, playerPct) * lapSeconds(reference))
      : forwardPct(startPct, playerPct) * (fallbackLap ?? 0);
    const lostSoFar = time - startTime - driven;
    const request = this.serviceRequest(
      frame,
      pitSvFlags,
      progress.fuelAddedLitres
    );
    const gone = progress.exited || progress.leftStall;
    const started = progress.serviceActive || progress.serviceDone || gone;
    if (!started) plan.service = serviceEstimate(plan.rule, request);
    const fastRepair = (pitSvFlags & PitSvFlags.FastRepair) !== 0;
    const live = {
      stationarySeconds: progress.stationarySeconds,
      active: progress.serviceActive,
      done: progress.serviceDone,
      exited: gone,
      request,
      fuelAddedLitres: progress.fuelAddedLitres,
      repairLeftSeconds: request.repairSeconds,
      optRepairLeftSeconds: fastRepair
        ? 0
        : Math.max(0, numberAt(frame, 'PitOptRepairLeft') ?? 0),
    };
    const service = liveServiceEstimate(plan.rule, {
      ...live,
      tyresLeftSeconds: advanceTyres(plan.tyres, plan.rule.rule, live),
    });
    const left = (lane: number, stationary: number) =>
      Math.max(0, lane + stationary - lostSoFar);

    const windowEnd = this.windowEndPct();
    const rejoinPct =
      windowEnd !== null && forwardPct(playerPct, windowEnd) < 0.5
        ? windowEnd
        : playerPct;

    this.refreshPitLosses(
      time,
      pcts,
      onPitRoad,
      reference,
      fallbackLap,
      plan.lane.seconds,
      plan.service.seconds
    );
    this.publishRejoin({
      losses: {
        mid: left(plan.lane.seconds, service.seconds),
        near: left(plan.lane.nearSeconds, service.nearSeconds),
        far: left(plan.lane.farSeconds, service.farSeconds),
      },
      pcts,
      include,
      reference,
      fallbackLap,
      rejoinPct,
      state: caution ? 'unreliable' : plan.weak ? 'calibrating' : 'ok',
      stopNeeded,
      inStop: true,
    });
  }

  private publishRejoin(input: {
    losses: { mid: number; near: number; far: number };
    pcts: readonly number[];
    include: Include;
    reference: ReferenceLap | null;
    fallbackLap: number | null;
    rejoinPct: number | null;
    state: PitStopEstimateSnapshot['state'];
    stopNeeded: boolean | null;
    inStop: boolean;
  }) {
    const { losses, pcts, reference, fallbackLap } = input;
    const playerPct = pcts[this.playerCarIdx];
    const offset = (loss: number) =>
      rejoinOffset(playerPct, loss, reference, fallbackLap);
    const mid = offset(losses.mid);
    const near = offset(losses.near);
    const far = offset(losses.far);
    const include: Include = (carIdx) =>
      input.include(carIdx) && this.pitLosses[carIdx] >= 0;
    const trafficAt = (offsetPct: number | null, loss: number) =>
      this.projectedTraffic(
        pcts,
        include,
        offsetPct,
        loss,
        input.rejoinPct,
        reference,
        fallbackLap,
        (carIdx) => this.pitLosses[carIdx]
      );
    const traffic = trafficAt(mid?.offsetPct ?? null, losses.mid);
    const nearTraffic = trafficAt(near?.offsetPct ?? null, losses.near);
    const farTraffic = trafficAt(far?.offsetPct ?? null, losses.far);
    const trafficUncertain =
      nearTraffic.ahead !== traffic.ahead ||
      farTraffic.ahead !== traffic.ahead ||
      nearTraffic.behind !== traffic.behind ||
      farTraffic.behind !== traffic.behind;
    this.lastTraffic = traffic;
    this.publish({
      state: input.state,
      offsetPct: round(mid?.offsetPct ?? null, 4),
      offsetNearPct: round(near?.offsetPct ?? null, 4),
      offsetFarPct: round(far?.offsetPct ?? null, 4),
      lapsLost: mid?.lapsLost ?? 0,
      lossSeconds: round(losses.mid, 1),
      fuelStopNeeded: input.stopNeeded,
      inStop: input.inStop,
      aheadCarIdx: traffic.ahead,
      aheadGapSeconds: round(traffic.aheadGap, 1),
      behindCarIdx: traffic.behind,
      behindGapSeconds: round(traffic.behindGap, 1),
      trafficUncertain,
      sessionNum: this.sessionNum,
      version: 0,
    });
  }

  private publish(next: PitStopEstimateSnapshot) {
    const current = this.latest;
    if (
      current.state === next.state &&
      current.offsetPct === next.offsetPct &&
      current.offsetNearPct === next.offsetNearPct &&
      current.offsetFarPct === next.offsetFarPct &&
      current.lapsLost === next.lapsLost &&
      current.lossSeconds === next.lossSeconds &&
      current.fuelStopNeeded === next.fuelStopNeeded &&
      current.inStop === next.inStop &&
      current.aheadCarIdx === next.aheadCarIdx &&
      current.aheadGapSeconds === next.aheadGapSeconds &&
      current.behindCarIdx === next.behindCarIdx &&
      current.behindGapSeconds === next.behindGapSeconds &&
      current.trafficUncertain === next.trafficUncertain &&
      current.sessionNum === next.sessionNum
    ) {
      return;
    }
    this.version++;
    this.latest = { ...next, version: this.version };
  }

  private windowEndPct(): number | null {
    const { exitPct } = this.entryExit();
    return exitPct === null ? null : wrap01(exitPct + this.windowPct().after);
  }

  private isReplay(): boolean {
    return this.watchingReplay || this.simReplay;
  }

  private dropStopState(): void {
    this.detector.reset();
    this.opponentStops.clear();
    this.lastExitTraffic = NO_AROUND;
    this.pendingPrediction = null;
    this.stopPlan = null;
  }

  onLifecycle(event: SessionLifecycleEvent): void {
    if (event.type === 'enter') this.watchingReplay = event.replay;
    if (event.type === 'disconnect') this.forgetCalibrationLookup();
    if (event.type === 'enter' || event.type === 'disconnect') {
      this.dropStopState();
      this.sessionNum = null;
      this.lastBreakdown = null;
      this.lastPlan = null;
      this.lastTraffic = NO_AROUND;
      this.publish(hiddenSnapshot(0));
    }
    if (event.type === 'sessionNumChange') {
      this.dropStopState();
    }
  }

  snapshot(): PitStopEstimateSnapshot {
    return this.latest;
  }
}
