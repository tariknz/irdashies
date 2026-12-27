import type {
  FuelProjectionSnapshot,
  PitLaneMarkers,
  PitLaneTrackData,
  SavedPitLaneData,
  PitSampleRejection,
  PitStopEstimateBreakdown,
  PitStopEstimateSnapshot,
  PitRejoinNeighbours,
  PitRejoinPosition,
  PitRejoinProjection,
  PitRejoinTraffic,
  PitServiceStartForecast,
  PitStopModelFile,
  PitStopReport,
  ReferenceLap,
  LapTimesSnapshot,
  ReferenceLapsSnapshot,
  Session,
  SessionLifecycleEvent,
  Telemetry,
} from '@irdashies/types';
import { resolvePitLane } from '../../shared/pitLane';
import {
  GlobalFlags,
  TrackLocation,
  PitSvFlags,
  SessionState,
} from '../../types/irSdk/enums';
import type { PitStopModelPersistence } from '../storage/pitStopModel';
import type { TelemetryProcessor } from './TelemetryProcessor';
import {
  capTransitSamples,
  MAX_SAMPLES_PER_KEY,
} from '../../shared/pitTransitHistory';
import { PitStopDetector } from './pitStop/PitStopDetector';
import type {
  CompletedStop,
  PlayerStopProgress,
} from './pitStop/PitStopDetector';
import {
  circularMedian,
  advanceTyres,
  liveServiceEstimate,
  newTyreClock,
  type TyreClock,
  type ServiceRequest,
  fuelStopNeeded,
  lapSeconds,
  parseSpeedKph,
  projectTraffic,
  parseTrackLengthMetres,
  rejoinOffset,
  rejoinSplitSeconds,
  resolveLaneLoss,
  modelLaneLoss,
  verifiedLane,
  overheadExclusion,
  resolveServiceRule,
  serviceEstimate,
  serviceKey,
  forwardPct,
  adjustModelApproach,
  transitionLoss,
  median,
  spanSeconds,
  MAX_LANE_SAMPLE_STATIONARY_SECONDS,
  MIN_LANE_SAMPLE_STATIONARY_SECONDS,
  longestStopSeconds,
  transitKey,
  tyreCount,
  type Estimate,
  type RaceField,
  type ResolvedServiceRule,
} from './pitStop/pitStopModel';
import { catalogueLane, catalogueService } from './pitStop/pitTimingCatalogue';
import type { PitTimingCatalogue } from '../../shared/pitTimingCatalogue';
import { PitObserver, raceKind, type ObserverField } from './pitStop/observer';
import { ruleSetKey } from './pitStop/pitServiceRules';

export const PIT_STOP_ESTIMATE_CHANNEL = 'pit-stop-estimate.snapshot';

/** Measuring window around the lane, in metres. */
const WINDOW_BEFORE_METRES = 300;
const WINDOW_AFTER_METRES = 500;
const MAX_APPROACH_DELTA_SECONDS = 6;
const FALLBACK_WINDOW_PCT = 0.05;
const MAX_OPPONENT_STOPS = 15;
const PACE_AGREEMENT = 0.02;
const ENTRY_TOLERANCE_PCT = 0.002;
const CAUTION = GlobalFlags.Caution | GlobalFlags.CautionWaving;

interface PitLaneInputs {
  saved?: SavedPitLaneData | null;
  lovely?: PitLaneTrackData | null;
}

export interface PitStopEstimateDependencies {
  pitTimingCatalogue?: () => PitTimingCatalogue | undefined;
  catalogueWithdrawal?: () => AbortSignal | undefined;
  persistence: PitStopModelPersistence;
  referenceLaps: () => ReferenceLapsSnapshot | undefined;
  /** Each car's recent pace, so cars move at their own speed during a stop. */
  lapTimes?: () => LapTimesSnapshot | undefined;
  fuel: () => FuelProjectionSnapshot | undefined;
  /** Load both sources once per layout, outside the telemetry loop. */
  pitLane?: (trackId: string, layout: string) => Promise<PitLaneInputs | null>;
  personalBest?: (
    layout: string,
    car: string,
    user: number,
    length: number
  ) => Promise<ReferenceLap | null>;
  report?: (report: PitStopReport) => void;
  now?: () => number;
}

interface Around extends PitRejoinNeighbours {
  position?: PitRejoinPosition;
  classTraffic?: PitRejoinNeighbours;
}

const NO_AROUND: Around = {
  ahead: null,
  behind: null,
  aheadGap: null,
  behindGap: null,
};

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

interface CarInfo {
  carId: number;
  carClassId: number;
  carPath: string;
  classEstLapSeconds: number;
  ignored: boolean;
}

/** The estimate as it stood at pit entry, counted down during the stop. */
interface StopPlan {
  approachCorrection?: number;
  exitLoss?: number | null;
  entryTraffic?: PitRejoinTraffic;
  repairTraffic?: PitRejoinTraffic;
  releaseTraffic?: PitRejoinTraffic;
  lane: Estimate;
  service: Estimate;
  serviceChanged?: boolean;
  serviceRule: ResolvedServiceRule;
  weak: boolean;
  reference: ReferenceLap | null;
  fallbackLap: number | null;
}

// Copy only the published display fields. Never retain an entire snapshot
// (including the previous stop's order) or mutable detector state.
function displayTraffic(p: PitRejoinProjection): PitRejoinTraffic {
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
  sessionNum: null,
  version,
});

export const OVERLAY_SAMPLES_PER_KEY = MAX_SAMPLES_PER_KEY;

/** In-memory copy for tape replays, so they never change saved data. */
export const memoryOverlay = (
  base: PitStopModelPersistence
): PitStopModelPersistence => {
  const data: PitStopModelFile = structuredClone(base.read());
  return {
    read: () => data,
    addTransit: (key, sample) => {
      data.transit[key] = capTransitSamples([
        ...(data.transit[key] ?? []),
        sample,
      ]);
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
  private readonly fractions: number[] = [];
  private readonly completedLaps: number[] = [];
  private readonly missingLapTime: boolean[] = [];
  private readonly recentMedians = new WeakMap<readonly number[], number>();
  private latest: PitStopEstimateSnapshot = hiddenSnapshot(0);
  private version = 0;

  private cars = new Map<number, CarInfo>();
  private readonly observer = new PitObserver();
  private kind: ReturnType<typeof raceKind> = 'other';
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
  private calibration: PitLaneInputs | null = null;
  private markers: PitLaneMarkers | null = null;
  private layout = '';
  private personal: ReferenceLap | null = null;
  private personalKey = '';
  private personalRequest = 0;
  private approachStart: number | null = null;
  private approachLength = 0;
  private resolvedEnd: number | null = null;
  private coldLane: number | null = null;
  private exitTraffic: Around | null = null;
  private calibrationTrack = '';
  private calibrationScope = '';
  private calibrationRequest = 0;
  private subSessionId = '';
  private catalogue: PitTimingCatalogue | null = null;
  private catalogueWithdrawal?: AbortSignal;

  private readonly opponentStops = new Map<
    number,
    { stops: number[]; typical: number }
  >();
  private maxStopSeconds = MAX_LANE_SAMPLE_STATIONARY_SECONDS;
  private resolvedService: ResolvedServiceRule | null = null;
  private resolvedLane: Estimate | null = null;
  private resolvedFor: unknown = null;
  private resolvedReference: ReferenceLap | null = null;
  private resolvedFallback: number | null = null;
  private samplesAdded = 0;
  private resolvedSamples = -1;
  private referenceVersion = -1;
  private bestLaps = new Map<number, ReferenceLap>();
  private classLaps = new Map<number, ReferenceLap>();

  private lastBreakdown: PitStopEstimateBreakdown | null = null;
  private lastPlan: StopPlan | null = null;
  private race?: RaceField;
  private lastTraffic: Around = NO_AROUND;
  private entryGaps = new Float64Array(0);
  private tyres: TyreClock = newTyreClock();
  private stopPlan: StopPlan | null = null;
  private pendingPrediction:
    | ({
        breakdown: PitStopEstimateBreakdown | null;
        serviceStart?: PitServiceStartForecast;
        lap: number | null;
        coldLane: number | null;
        markers: PitLaneMarkers | null;
        reference: NonNullable<PitStopReport['validation']>['reference'];
        uncertain: boolean;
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
      if (!driver) continue;
      this.cars.set(driver.CarIdx, {
        carId: driver.CarID,
        carClassId: driver.CarClassID,
        carPath: driver.CarPath ?? '',
        // Offline sessions can supply 1.0000 for the whole field.
        classEstLapSeconds:
          Number.isFinite(driver.CarClassEstLapTime) &&
          driver.CarClassEstLapTime > 1
            ? driver.CarClassEstLapTime
            : 0,
        ignored: driver.CarIsPaceCar === 1 || driver.IsSpectator === 1,
      });
    }
    this.kind = raceKind(session);
    this.playerCarIdx = driverInfo?.DriverCarIdx ?? -1;
    if (this.cars.get(this.playerCarIdx)?.ignored) this.playerCarIdx = -1;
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
    const subSessionId = String(weekend?.SubSessionID ?? '');
    const changedWeekend =
      subSessionId !== this.subSessionId ||
      this.layout !== (weekend?.TrackName ?? '');
    // Pin the catalogue for the whole weekend, including session YAML updates.
    if (!this.catalogue || changedWeekend) {
      this.catalogueWithdrawal = this.isReplay()
        ? undefined
        : this.dependencies?.catalogueWithdrawal?.();
      this.catalogue =
        this.isReplay() || !this.dependencies?.pitTimingCatalogue
          ? {}
          : (this.dependencies.pitTimingCatalogue() ?? null);
    }
    if (changedWeekend) {
      this.forgetCalibrationLookup();
      this.clearReferences();
      this.subSessionId = subSessionId;
      this.highWaterTime = null;
      this.rewound = false;
      this.dropStopState();
    }
    this.layout = weekend?.TrackName ?? '';
    this.loadCalibration(subSessionId);
    const player = this.cars.get(this.playerCarIdx);
    const user = driverInfo?.DriverUserID;
    const key = JSON.stringify([
      this.layout,
      player?.carPath,
      user,
      subSessionId,
    ]);
    if (this.personalKey !== key) {
      this.personalKey = key;
      this.personal = null;
      const request = ++this.personalRequest;
      if (player && user && !this.isReplay()) {
        this.dependencies
          ?.personalBest?.(
            this.layout,
            player.carPath,
            user,
            this.trackLengthMetres
          )
          .then((lap) => {
            if (request === this.personalRequest) {
              this.personal = lap;
              this.resolvedFor = null;
            }
          })
          .catch(() => undefined);
      }
    }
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
    pitLane(trackId, this.layout)
      .then((data) => {
        if (request !== this.calibrationRequest) return;
        this.calibration = data ?? this.calibration;
        this.resolvedFor = null;
      })
      .catch(() => undefined);
  }

  private forgetCalibrationLookup() {
    this.personalRequest++;
    this.personal = null;
    this.personalKey = '';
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
    // Restarting an offline AI race can reuse both session IDs. A fresh
    // grid with a reset clock must not wait for the old race to catch up.
    const gridReset =
      this.highWaterTime !== null &&
      time < this.highWaterTime &&
      time < 1 &&
      this.race !== undefined &&
      this.subSessionId === '0' &&
      !this.isReplay() &&
      !booleanAt(frame, 'IsReplayPlaying') &&
      numberAt(frame, 'SessionState') === SessionState.GetInCar &&
      !booleanAt(frame, 'IsOnTrack');
    if (sessionNum !== this.sessionNum || gridReset) {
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
    const completed = frame.CarIdxLapCompleted?.value;
    this.updateProgress(
      rawPcts,
      completed,
      surfaces,
      time,
      frame.CarIdxLastLapTime?.value
    );
    const pcts = this.fractions;
    this.highWaterTime = time;

    const withdrawn = this.catalogueWithdrawal?.aborted;
    if (withdrawn) {
      // Invalidate future estimates, leaving the captured stopPlan intact.
      this.catalogueWithdrawal = undefined;
      this.catalogue = {};
      this.resolvedFor = null;
      if (!this.stopPlan) {
        this.lastPlan = null;
        this.lastBreakdown = null;
        this.lastTraffic = NO_AROUND;
      }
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
      fastRepairUsed: numberAt(frame, 'FastRepairUsed') ?? undefined,
      speed: numberAt(frame, 'Speed'),
      optionalRepairLeft: numberAt(frame, 'PitOptRepairLeft') ?? 0,
      playerTowing: (numberAt(frame, 'PlayerCarTowTime') ?? 0) > 0,
      playerReversing: (numberAt(frame, 'Gear') ?? 0) < 0,
      trackLengthMetres: this.trackLengthMetres,
      roadEntryPct: this.calibration?.saved?.pitRoadEntryPct,
      roadExitPct: this.calibration?.saved?.pitRoadExitPct,
      beforePct: window.before,
      afterPct: window.after,
    });

    this.refreshReferenceLaps();
    this.race =
      completed &&
      sessionNum !== null &&
      this.sessionTypes.get(sessionNum) === 'Race' &&
      numberAt(frame, 'SessionState') === SessionState.Racing
        ? {
            completed: this.completedLaps,
            playerIdx: this.playerCarIdx,
            classOf: (idx) => {
              const car = this.cars.get(idx);
              return car &&
                !car.ignored &&
                surfaces[idx] !== TrackLocation.NotInWorld
                ? car.carClassId
                : undefined;
            },
          }
        : undefined;
    const include: Include = (carIdx) =>
      carIdx !== this.playerCarIdx &&
      !this.cars.get(carIdx)?.ignored &&
      onPitRoad[carIdx] !== true &&
      surfaces[carIdx] !== TrackLocation.NotInWorld;

    // The approach surface also covers pit exit. Only stop projecting
    // a car at racing speed when it is on the known entry side.
    const includeTraffic: Include = (i) =>
      include(i) &&
      !(
        surfaces[i] === TrackLocation.ApproachingPits &&
        this.onApproach(pcts[i])
      );
    if (events.playerEntered) {
      // The previous driving forecast was just revoked. Rebuild it before
      // freezing the entry traffic, then use the normal in-lane countdown.
      if (withdrawn && !this.stopPlan) {
        this.predict(
          frame,
          time,
          pcts,
          includeTraffic,
          surfaces,
          caution,
          pitSvFlags,
          true
        );
      }
      const lap = frame.CarIdxLap?.value?.[this.playerCarIdx];
      this.exitTraffic = null;
      this.pendingPrediction = {
        coldLane: this.coldLane,
        markers: this.markers,
        reference: this.referenceSource(),
        uncertain: this.latest.trafficUncertain ?? false,
        breakdown: this.lastBreakdown,
        lap: typeof lap === 'number' && lap >= 0 ? lap : null,
        ...this.lastTraffic,
      };
      this.stopPlan = this.lastPlan;
      if (this.stopPlan)
        this.stopPlan.entryTraffic = displayTraffic(this.latest);
      this.tyres = newTyreClock();
    }
    if (
      this.pendingPrediction &&
      !this.exitTraffic &&
      !onPitRoad[this.playerCarIdx]
    ) {
      this.exitTraffic = this.projectedTraffic(
        pcts,
        include,
        0,
        0,
        null,
        this.referenceFor(this.playerCarIdx),
        this.fallbackLap()
      );
    }
    // Only scan the field for observer projections at a pit transition.
    const observerField: ObserverField | undefined =
      (events.opponentsEntered.length || events.completed.length) &&
      this.kind === 'official' &&
      this.race &&
      !this.isReplay()
        ? { race: this.race, pcts, onPitRoad, laps: this.bestLaps }
        : undefined;
    if (observerField) {
      for (const idx of events.opponentsEntered) {
        const stop = this.detector.opponentStop(idx);
        const reference = this.bestLaps.get(idx);
        if (!stop || !reference) continue;
        const expected = spanSeconds(reference, stop.windowStartPct, pcts[idx]);
        const approach =
          expected === null
            ? 0
            : Math.max(0, time - stop.windowStartTime - expected);
        this.observer.enter(
          observerField,
          idx,
          frame.CarIdxLap?.value?.[idx] ?? -1,
          approach
        );
      }
    }
    for (const stop of events.completed)
      this.recordStop(stop, pcts, include, observerField);

    this.predict(
      frame,
      time,
      pcts,
      includeTraffic,
      surfaces,
      caution,
      pitSvFlags,
      onPitRoad[this.playerCarIdx] !== true
    );
  }

  /** Keep the SDK frame immutable and use the same crossing for stops and traffic. */
  private updateProgress(
    pcts: readonly number[],
    completed: readonly number[] | undefined,
    surfaces: readonly number[],
    time: number,
    lastLapTimes: readonly number[] | undefined
  ) {
    const continuous =
      this.highWaterTime !== null && time - this.highWaterTime < 1;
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
        i === this.playerCarIdx &&
        this.stopPlan &&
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
    laps: LapTimesSnapshot | undefined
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
      carIdx === this.playerCarIdx ? undefined : this.bestLaps.get(carIdx);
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
      if (carIdx === this.playerCarIdx) return latest;
      const rolling = this.detector.greenLapSeconds(carIdx);
      return rolling !== null && rolling < latest && rolling > latest * 0.9
        ? (latest + rolling) / 2
        : latest;
    }

    if (carIdx === this.playerCarIdx) return base;
    const car = this.cars.get(carIdx);
    const player = this.cars.get(this.playerCarIdx);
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
      !ref || (this.stopPlan && car?.carClassId === player?.carClassId)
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
    pcts: readonly number[],
    include: Include,
    offsetPct: number | null,
    lossSeconds: number,
    rejoinPct: number | null,
    reference: ReferenceLap | null,
    fallbackLap: number | null,
    pitLossSeconds?: (carIdx: number) => number | null,
    tieSeconds = 0,
    pitNeighbour?: Include
  ): Around {
    const player = this.cars.get(this.playerCarIdx);
    if (offsetPct === null || !player) return NO_AROUND;

    const laps = this.dependencies?.lapTimes?.();
    const ownPace = this.cleanPace(this.playerCarIdx, laps);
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
    const traffic = projectTraffic({
      race: this.race,
      sameClass: (idx) => this.cars.get(idx)?.carClassId === player.carClassId,
      playerPct: pcts[this.playerCarIdx],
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
        rejoinPct === null || this.stopPlan?.serviceChanged
          ? undefined
          : this.entryGaps,
      inStop: !!this.stopPlan,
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
        const own = this.cleanPace(carIdx, laps);
        if (own > 0) return own;
        const estimate = this.cars.get(carIdx)?.classEstLapSeconds ?? 0;
        return estimate > 0 ? estimate * scale : 0;
      },
      include,
    });
    const round2 = (value: number | null) =>
      value === null ? null : Number(value.toFixed(2));
    traffic.aheadGap = round2(traffic.aheadGap);
    traffic.behindGap = round2(traffic.behindGap);
    if (traffic.classTraffic) {
      traffic.classTraffic.aheadGap = round2(traffic.classTraffic.aheadGap);
      traffic.classTraffic.behindGap = round2(traffic.classTraffic.behindGap);
    }
    return traffic;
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

  private clearReferences() {
    this.bestLaps.clear();
    this.classLaps.clear();
    this.referenceVersion = -1;
    this.resolvedFor = null;
    this.coldLane = null;
    this.markers = null;
    this.approachStart = null;
    this.resolvedEnd = null;
  }

  private refreshReferenceLaps() {
    const snapshot = this.dependencies?.referenceLaps();
    if (!snapshot || snapshot.version === this.referenceVersion) return;
    this.referenceVersion = snapshot.version;
    this.bestLaps = new Map(snapshot.bestLaps);
    this.classLaps = new Map(snapshot.persistedLaps);
  }

  private fallbackLap(): number | null {
    const nominal = this.cars.get(this.playerCarIdx)?.classEstLapSeconds;
    if (nominal) return nominal;
    const pace = this.cleanPace(
      this.playerCarIdx,
      this.dependencies?.lapTimes?.()
    );
    return Number.isFinite(pace) && pace > 1 ? pace : null;
  }

  private referenceSource(): NonNullable<
    PitStopReport['validation']
  >['reference'] {
    if (this.bestLaps.has(this.playerCarIdx)) return 'session';
    if (this.personal) return 'personalBest';
    const player = this.cars.get(this.playerCarIdx);
    if (player && this.classLaps.has(player.carClassId)) return 'class';
    return this.detector.playerReference(this.playerCarIdx)
      ? 'observed'
      : 'nominal';
  }

  private referenceFor(carIdx: number): ReferenceLap | null {
    const car = this.cars.get(carIdx);
    return (
      this.bestLaps.get(carIdx) ??
      (carIdx === this.playerCarIdx ? this.personal : null) ??
      (car ? this.classLaps.get(car.carClassId) : undefined) ??
      this.detector.playerReference(carIdx)
    );
  }

  private recordStop(
    stop: CompletedStop,
    pcts: readonly number[],
    include: Include,
    observerField?: ObserverField
  ) {
    const deps = this.dependencies;
    const car = this.cars.get(stop.carIdx);
    if (!deps || !car || car.ignored) return;
    const isPlayer = stop.carIdx === this.playerCarIdx;
    if (isPlayer) this.stopPlan = null;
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

    const laneRejected = this.laneRejection(stop);
    const transitions =
      laneRejected === null && reference && (stop.approach || stop.exitWindow)
        ? {
            approachSeconds: transitionLoss(
              reference,
              stop.approach,
              stop.entryPct,
              true
            ),
            mergeSeconds: transitionLoss(
              reference,
              stop.exitWindow,
              stop.exitPct,
              false
            ),
          }
        : undefined;
    const key = transitKey(this.trackId, car.carId);
    const observation =
      !isPlayer &&
      !laneRejected &&
      stop.stationarySeconds <= MAX_LANE_SAMPLE_STATIONARY_SECONDS &&
      observerField &&
      referenceSeconds !== null &&
      this.sessionNum !== null
        ? this.observer.finish(
            observerField,
            stop.carIdx,
            Number(this.subSessionId),
            this.sessionNum,
            stop.windowSeconds - referenceSeconds,
            stop.windowEndPct
          )
        : undefined;
    if (!isPlayer && this.kind === 'official' && !observation) return;
    if (
      observation &&
      file.transit[key]?.some(
        ({ observation: previous }) =>
          previous?.subSessionId === observation.subSessionId &&
          previous.sessionNum === observation.sessionNum &&
          previous.carIdx === observation.carIdx &&
          previous.lap === observation.lap
      )
    )
      return;
    if (laneRejected === null) {
      if (!isPlayer) {
        const stops = this.opponentStops.get(car.carClassId)?.stops ?? [];
        stops.push(stop.stationarySeconds);
        if (stops.length > MAX_OPPONENT_STOPS) stops.shift();
        this.opponentStops.set(car.carClassId, {
          stops,
          typical: median(stops) ?? stop.stationarySeconds,
        });
      }
      deps.persistence.addTransit(key, {
        raceKind: this.kind,
        ...(!isPlayer ? { observation } : {}),
        ...context,
        ...transitions,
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
    const sessionType =
      this.sessionNum === null
        ? undefined
        : this.sessionTypes.get(this.sessionNum);
    const service = stop.service;
    const serviceRejected: PitSampleRejection | null = this.isReplay()
      ? 'replay'
      : stop.tainted
        ? 'tainted'
        : !service || service.serviceSeconds <= 0
          ? 'noService'
          : service.repeated
            ? 'repeatedService'
            : null;
    if (service && serviceRejected === null) {
      const key = serviceKey(this.ruleSet, car.carId);
      deps.persistence.addService(key, {
        raceKind: this.kind,
        sessionType,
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
    const actual = this.projectedTraffic(
      pcts,
      include,
      0,
      0,
      null,
      this.referenceFor(this.playerCarIdx),
      this.fallbackLap()
    );
    const racingSegment = reference
      ? spanSeconds(reference, stop.entryPct, stop.exitPct)
      : null;
    const motion = stop.pitRoadSeconds - stop.stationarySeconds;
    const laneLoss =
      !stop.tainted && referenceSeconds !== null
        ? stop.windowSeconds - stop.stationarySeconds - referenceSeconds
        : null;
    deps.report?.({
      validation: {
        layout: this.layout,
        reference: prediction?.reference ?? this.referenceSource(),
        pitSpeedLimitKph: this.pitSpeedLimitKph,
        distanceMetres: round(stop.distanceMetres, 2),
        pitRoadMotion: Number(motion.toFixed(2)),
        racingSegment: round(racingSegment, 2),
        transitions,
        toRoadExitSeconds: transitions
          ? transitionLoss(reference, stop.merge, stop.exitPct, false)
          : undefined,
        transitionLoss:
          laneLoss !== null && racingSegment !== null
            ? round(laneLoss - motion + racingSegment, 2)
            : null,
        laneLoss: round(laneLoss, 2),
        coldLane: round(prediction?.coldLane ?? null, 2),
        forecastMarkers: prediction?.markers ?? null,
        measuredMarkers: {
          pitRoadEntryPct: stop.approach?.roadPct,
          pitRoadExitPct: stop.merge?.roadPct,
          pitEntryPct: stop.entryPct,
          pitExitPct: stop.exitPct,
        },
        peakRepair: Math.max(
          stop.requiredRepairSeconds,
          stop.optionalRepairSeconds
        ),
        optionalRepairSeconds: stop.optionalRepairSeconds,
        fastRepair: service?.fastRepair,
        serviceStart: prediction?.serviceStart,
        laneRejected,
        serviceRejected,
        overheadExcluded: stop.tainted
          ? 'invalid stop'
          : service
            ? overheadExclusion({
                ...service,
                stationarySeconds: stop.stationarySeconds,
              })
            : 'no service',
        exitAhead: this.exitTraffic?.ahead ?? null,
        exitBehind: this.exitTraffic?.behind ?? null,
        trafficUncertain: prediction?.uncertain ?? false,
        predictedClassTraffic: prediction?.classTraffic,
        actualClassTraffic: actual.classTraffic,
        position: prediction?.position,
        actualClassPosition: actual.position?.classBefore,
        actualOverallPosition: actual.position?.overallBefore,
      },
      at: now,
      seriesId: this.seriesId,
      sessionType: sessionType ?? '',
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
    });
  }

  private laneRejection(stop: CompletedStop): PitSampleRejection | null {
    if (this.isReplay()) return 'replay';
    if (stop.tainted || !(stop.windowSeconds > 0)) return 'tainted';
    if (
      this.sessionNum === null ||
      this.sessionTypes.get(this.sessionNum) !== 'Race'
    )
      return 'notRace';
    if (stop.stationarySeconds < MIN_LANE_SAMPLE_STATIONARY_SECONDS) {
      return 'driveThrough';
    }
    if (stop.stationarySeconds > this.maxStopSeconds) return 'longStop';
    // A car that needed repairs may have limped through the lane.
    if (stop.requiredRepairSeconds > 0 || stop.optionalRepairSeconds > 0)
      return 'repair';
    return null;
  }

  private entryExit(file: PitStopModelFile): PitLaneMarkers {
    const prefix = `${this.trackId}:`;
    const entries: number[] = [];
    const exits: number[] = [];
    for (const [key, samples] of Object.entries(file.transit)) {
      if (!key.startsWith(prefix)) continue;
      for (const sample of samples) {
        if (
          this.kind === 'official' &&
          sample.source === 'opponent' &&
          sample.raceKind !== 'official'
        )
          continue;
        entries.push(sample.entryPct);
        exits.push(sample.exitPct);
      }
    }
    const markers = resolvePitLane(
      this.calibration?.lovely,
      this.calibration?.saved,
      {
        pitEntryPct: circularMedian(entries),
        pitExitPct: circularMedian(exits),
      }
    );
    // A cold start can precede the asynchronous calibration lookup. Keep
    // measured and configured endpoints authoritative when they arrive.
    const lane = verifiedLane(this.trackId, this.trackLengthMetres);
    if (lane && markers.pitEntryPct === null) {
      markers.pitEntryPct = lane.entry;
      markers.pitEntrySource = 'geometry';
    }
    if (lane && markers.pitExitPct === null) {
      markers.pitExitPct = lane.exit;
      markers.pitExitSource = 'geometry';
    }
    return markers;
  }

  private resolve(
    player: CarInfo,
    reference: ReferenceLap | null,
    fallbackLap: number | null
  ) {
    const deps = this.dependencies as PitStopEstimateDependencies;
    // A cold launch can enter a session before the authenticated GET returns.
    // Pin the first result once, without changing an active stop plan.
    if (
      this.catalogue === null &&
      !this.isReplay() &&
      deps.pitTimingCatalogue
    ) {
      this.catalogue = deps.pitTimingCatalogue() ?? null;
      if (this.catalogue) this.resolvedFor = null;
    }
    const file = deps.persistence.read();
    if (
      this.resolvedFor === file &&
      this.resolvedSamples === this.samplesAdded &&
      this.resolvedReference === reference &&
      this.resolvedFallback === fallbackLap &&
      this.resolvedService !== null
    ) {
      return;
    }
    this.resolvedFor = file;
    this.resolvedSamples = this.samplesAdded;
    this.resolvedReference = reference;
    this.resolvedFallback = fallbackLap;
    this.markers = this.entryExit(file);
    const { pitEntryPct: entryPct, pitExitPct: exitPct } = this.markers;
    const window = this.windowPct();
    this.approachStart =
      entryPct === null ? null : wrap01(entryPct - window.before);
    this.approachLength = window.before + ENTRY_TOLERANCE_PCT;
    this.resolvedEnd = exitPct === null ? null : wrap01(exitPct + window.after);
    const table = this.catalogue ?? {};
    this.resolvedService = resolveServiceRule({
      catalogue: catalogueService(table, player.carId, this.ruleSet),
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
    const input = {
      raceKind: this.kind,
      maxStationarySeconds: this.maxStopSeconds,
      ...catalogueLane(
        table,
        this.trackId,
        player.carClassId,
        this.pitSpeedLimitKph,
        player.carId,
        this.kind === 'ai' ? this.ruleSet : undefined
      ),
      nominalLapSeconds: fallbackLap ?? 0,
      file,
      trackId: this.trackId,
      carId: player.carId,
      carClassId: player.carClassId,
      reference,
      entryPct,
      exitPct,
      trackLengthMetres: this.trackLengthMetres,
      pitSpeedLimitKph: this.pitSpeedLimitKph,
    };
    this.coldLane = modelLaneLoss(input)?.seconds ?? null;
    this.resolvedLane = resolveLaneLoss(input);
  }

  private onApproach(pct: number) {
    return (
      this.approachStart !== null &&
      forwardPct(this.approachStart, pct) <= this.approachLength
    );
  }

  // The measured lane loss starts 300 m before entry. Cars have already
  // closed up while we brake, so only project the loss still to come.
  private approachLoss(
    time: number,
    pct: number,
    reference: ReferenceLap | null,
    approaching: boolean
  ) {
    let start = this.approachStart;
    // Allow a little marker jitter at the last frame before OnPitRoad.
    if (!reference || start === null) return null;
    if (!this.onApproach(pct)) {
      // Some markers describe the pit road fork, well before the limiter.
      // While still approaching, measure the same rolling window as the detector.
      const before = this.approachLength - ENTRY_TOLERANCE_PCT;
      if (!approaching || forwardPct(start, pct) > before * 2) return null;
      start = wrap01(pct - before);
    }
    const elapsed = this.detector.approachSeconds(
      this.playerCarIdx,
      start,
      time
    );
    if (elapsed === null) return null;
    const expected = spanSeconds(reference, start, pct);
    if (expected === null) return null;
    const lost = elapsed - expected;
    // An entry bypassing the last corner may be faster than the racing line.
    return Math.abs(lost) <= MAX_APPROACH_DELTA_SECONDS ? lost : null;
  }

  private predict(
    frame: Telemetry,
    time: number,
    pcts: readonly number[],
    include: Include,
    surfaces: readonly number[],
    caution: boolean,
    pitSvFlags: number,
    canPlan: boolean
  ) {
    const player = this.cars.get(this.playerCarIdx);
    const playerPct = pcts[this.playerCarIdx];
    const progress = this.detector.playerStop(this.playerCarIdx);
    const plan = progress ? this.stopPlan : null;
    const visible =
      !!player &&
      !this.isReplay() &&
      this.sessionNum !== null &&
      ['Race', 'Practice', 'Offline Testing'].includes(
        this.sessionTypes.get(this.sessionNum) ?? ''
      ) &&
      booleanAt(frame, 'IsOnTrack') &&
      playerPct >= 0 &&
      (plan !== null || canPlan) &&
      surfaces[this.playerCarIdx] !== TrackLocation.NotInWorld;
    if (!visible || !player) {
      this.lastBreakdown = null;
      this.lastPlan = null;
      this.lastTraffic = NO_AROUND;
      this.publish(hiddenSnapshot(0));
      return;
    }

    const reference = this.referenceFor(this.playerCarIdx);
    const fallbackLap = reference ? null : this.fallbackLap();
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
        pitSvFlags,
        time,
        pcts,
        include,
        caution,
        stopNeeded
      );
      return;
    }

    this.resolve(player, reference, fallbackLap);
    const measured = this.approachLoss(
      time,
      playerPct,
      reference,
      surfaces[this.playerCarIdx] === TrackLocation.ApproachingPits
    );
    const lane =
      this.resolvedLane &&
      measured !== null &&
      this.approachStart !== null &&
      this.onApproach(playerPct)
        ? adjustModelApproach(
            this.resolvedLane,
            measured,
            (this.approachLength -
              ENTRY_TOLERANCE_PCT -
              forwardPct(this.approachStart, playerPct)) *
              this.trackLengthMetres
          )
        : this.resolvedLane;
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

    const approach = measured ?? 0;
    this.lastBreakdown = {
      approachLossSeconds: approach,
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
      lane.source === 'baseline' ||
      lane.source === 'observed' ||
      lane.source === 'model' ||
      lane.source === 'consensus' ||
      lane.source === 'otherCars' ||
      (request.fuelLitres > 0 &&
        (service.fuelRateSource === 'generic' ||
          service.fuelRateSource === 'baseline' ||
          service.fuelRateSource === 'consensus')) ||
      (request.tyres > 0 &&
        (service.tyreSource === 'generic' ||
          service.tyreSource === 'baseline' ||
          service.tyreSource === 'consensus')) ||
      ((request.fuelLitres > 0 || request.tyres > 0) &&
        service.overheadSource === 'consensus');
    this.lastPlan = {
      lane,
      service: serviceTime,
      serviceRule: service,
      weak,
      reference,
      fallbackLap,
    };
    this.publishRejoin({
      losses: {
        mid: Math.max(0, loss - approach),
        near: Math.max(0, near - approach),
        far: Math.max(0, far - approach),
      },
      pcts,
      include,
      reference,
      fallbackLap,
      rejoinPct: this.windowEndPct(),
      state: caution ? 'unreliable' : weak ? 'calibrating' : 'ok',
      stopNeeded,
      inStop: false,
      laneSeconds: lane.seconds,
      serviceSeconds: serviceTime.seconds,
      time,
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
    pitSvFlags: number,
    time: number,
    pcts: readonly number[],
    include: Include,
    caution: boolean,
    stopNeeded: boolean | null
  ) {
    const { reference, fallbackLap, serviceRule } = plan;
    const { rule } = serviceRule;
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
    // A second axle can be requested after the first flags have cleared.
    if (progress.serviceActive) request.tyres = tyreCount(progress.tyreFlags);
    const gone = progress.exitPct !== null || progress.leftStall;
    const fastRepair = (pitSvFlags & PitSvFlags.FastRepair) !== 0;
    // Some sources supply a request without usable tank telemetry. Until
    // flow is observable, count down the plan instead of charging the entire
    // request again on every service tick.
    const measuredFuel = (numberAt(frame, 'FuelLevel') ?? 0) > 0;
    const live = {
      stationarySeconds: progress.stationarySeconds,
      active: progress.serviceActive,
      done: progress.serviceDone,
      exited: gone,
      request,
      fuelAddedLitres: measuredFuel
        ? progress.fuelAddedLitres
        : Math.max(
            0,
            progress.stationarySeconds -
              rule.overheadSeconds +
              Math.min(1, rule.overheadSeconds)
          ) * rule.fuelLitresPerSecond,
      repairLeftSeconds: request.repairSeconds,
      optRepairLeftSeconds: fastRepair
        ? 0
        : Math.max(0, numberAt(frame, 'PitOptRepairLeft') ?? 0),
    };
    const service = liveServiceEstimate(serviceRule, {
      ...live,
      tyresLeftSeconds: advanceTyres(this.tyres, rule, live),
    });
    // New work or an unplanned wait can put us in an entirely different
    // group. Discard the entry order once the original service range fails.
    if (
      service.seconds < plan.service.nearSeconds ||
      service.seconds > plan.service.farSeconds
    )
      plan.serviceChanged = true;
    // Once the car leaves the lane, use the same finish as the detector.
    // Fade any model error out of the countdown as the actual order takes over.
    let windowEnd = this.windowEndPct();
    let remaining = 1;
    if (progress.exitPct !== null) {
      const { after } = this.windowPct();
      windowEnd = wrap01(progress.exitPct + after);
      const travelled = forwardPct(progress.exitPct, playerPct);
      if (travelled < 0.5) remaining = Math.max(0, 1 - travelled / after);
    }
    // Replace just the learned entry loss once the real approach is known.
    // The total already includes both legs, so never add them a second time.
    if (plan.approachCorrection === undefined) {
      const actual = transitionLoss(
        reference,
        progress.approach,
        progress.entryPct,
        true
      );
      plan.approachCorrection =
        actual !== undefined && plan.lane.approachSeconds !== undefined
          ? actual - plan.lane.approachSeconds
          : 0;
    }
    let correction = plan.approachCorrection;
    if (
      progress.exitPct !== null &&
      progress.exitTime !== undefined &&
      reference &&
      plan.lane.mergeSeconds !== undefined
    ) {
      // Once across the line, the only remaining loss is acceleration
      // and merging. Capture the full-window target once per stop.
      if (plan.exitLoss === undefined) {
        const green = spanSeconds(reference, startPct, progress.exitPct);
        plan.exitLoss =
          green === null
            ? null
            : progress.exitTime - startTime - green + plan.lane.mergeSeconds;
      }
      if (plan.exitLoss !== null)
        correction = plan.exitLoss - plan.lane.seconds - service.seconds;
    }
    const left = (lane: number, planned: number) =>
      remaining * Math.max(0, lane + planned + correction - lostSoFar);

    const rejoinPct =
      windowEnd !== null && forwardPct(playerPct, windowEnd) < 0.5
        ? windowEnd
        : playerPct;

    this.publishRejoin({
      losses: {
        mid: left(plan.lane.seconds, service.seconds),
        leaveNow:
          service.leaveNowSeconds === undefined
            ? undefined
            : left(plan.lane.seconds, service.leaveNowSeconds),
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
      progress,
      laneSeconds: plan.lane.seconds,
      serviceSeconds:
        this.pendingPrediction?.breakdown?.serviceSeconds ?? service.seconds,
      time,
    });

    // Freeze the first active frame, including any menu edits on the way in.
    // Score the whole window, since the live countdown subtracts elapsed loss.
    const pending = this.pendingPrediction;
    if (progress.serviceActive && pending && !pending.serviceStart) {
      pending.serviceStart = {
        ...this.lastTraffic,
        lossSeconds:
          plan.lane.seconds + plan.approachCorrection + service.seconds,
        serviceSeconds: service.seconds,
      };
    }
  }

  private publishRejoin(input: {
    laneSeconds: number;
    serviceSeconds: number;
    time: number;
    losses: { mid: number; near: number; far: number; leaveNow?: number };
    pcts: readonly number[];
    include: Include;
    reference: ReferenceLap | null;
    fallbackLap: number | null;
    rejoinPct: number | null;
    state: PitStopEstimateSnapshot['state'];
    stopNeeded: boolean | null;
    inStop: boolean;
    progress?: PlayerStopProgress;
  }) {
    const { losses, pcts, reference, fallbackLap } = input;
    const playerPct = pcts[this.playerCarIdx];
    const offset = (loss: number) =>
      rejoinOffset(playerPct, loss, reference, fallbackLap);
    const mid = offset(losses.mid);
    const near = offset(losses.near);
    const far = offset(losses.far);
    const project = (loss: number, placement: typeof mid, tieSeconds: number) =>
      this.projectedTraffic(
        pcts,
        input.include,
        placement?.offsetPct ?? null,
        loss,
        input.rejoinPct,
        reference,
        fallbackLap,
        (idx) => {
          const stop = this.detector.opponentStop(idx);
          if (
            !stop ||
            idx === this.playerCarIdx ||
            stop.stationary > this.maxStopSeconds
          )
            return null;
          const car = this.cars.get(idx);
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
    const entry = input.inStop ? this.pendingPrediction?.position : undefined;
    const projection = (
      traffic: Around,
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
    const plan = this.stopPlan;
    let fuelTraffic: PitRejoinTraffic | undefined;
    if (progress && plan) {
      if (progress.exitPct !== null) {
        // Once back on track, report the observed order even if the map
        // is still fading out a residual lane-time error.
        const actual = this.projectedTraffic(
          pcts,
          input.include,
          0,
          0,
          null,
          reference,
          fallbackLap
        );
        fuelTraffic = displayTraffic(projection(actual, 0, true));
      } else {
        // If the menu changes to a repair decision, the original estimate
        // omits that wait. Hold the new finish order through the end of
        // repairs. The alternative "leave now" continues to move with time.
        if (leaveNow) plan.repairTraffic ??= displayTraffic(live);
        if (progress.leftStall) plan.releaseTraffic ??= displayTraffic(live);
        fuelTraffic =
          plan.releaseTraffic ?? plan.repairTraffic ?? plan.entryTraffic;
      }
    }
    this.lastTraffic = traffic;
    this.publish({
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
      sessionNum: this.sessionNum,
      version: 0,
    });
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
    this.version++;
    this.latest = { ...next, version: this.version };
  }

  private windowEndPct(): number | null {
    return this.resolvedEnd;
  }

  private isReplay(): boolean {
    return this.watchingReplay || this.simReplay;
  }

  private dropStopState(): void {
    this.entryGaps.fill(NaN);
    this.fractions.length = this.completedLaps.length = 0;
    this.race = undefined;
    this.lastPlan = null;
    this.lastBreakdown = null;
    this.lastTraffic = NO_AROUND;
    this.exitTraffic = null;
    this.detector.reset();
    this.opponentStops.clear();
    this.observer.reset();
    this.pendingPrediction = null;
    this.stopPlan = null;
  }

  onLifecycle(event: SessionLifecycleEvent): void {
    if (event.type === 'enter') this.watchingReplay = event.replay;
    if (event.type === 'disconnect') {
      this.catalogue = null;
      this.catalogueWithdrawal = undefined;
      this.forgetCalibrationLookup();
    }
    if (event.type === 'enter' || event.type === 'disconnect') {
      this.dropStopState();
      this.clearReferences();
      this.sessionNum = null;
      this.publish(hiddenSnapshot(0));
    }
    if (event.type === 'sessionNumChange') {
      this.dropStopState();
      this.clearReferences();
    }
  }

  snapshot(): PitStopEstimateSnapshot {
    return this.latest;
  }
}
