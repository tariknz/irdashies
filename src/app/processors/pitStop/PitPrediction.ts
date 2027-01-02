import type {
  FuelProjectionSnapshot,
  PitLaneMarkers,
  PitServiceStartForecast,
  PitStopEstimateBreakdown,
  PitStopEstimateSnapshot,
  PitStopModelFile,
  PitStopReport,
  ReferenceLap,
  Telemetry,
} from '@irdashies/types';
import { resolvePitLane } from '../../../shared/pitLane';
import type { PitTimingCatalogue } from '../../../shared/pitTimingCatalogue';
import { TrackLocation, PitSvFlags } from '../../../types/irSdk/enums';
import type { PitStopModelPersistence } from '../../storage/pitStopModel';
import type {
  DetectorFrame,
  PitStopDetector,
  PlayerStopProgress,
} from './PitStopDetector';
import {
  booleanAt,
  numberAt,
  type CarInfo,
  type PitSession,
} from './PitSession';
import {
  displayTraffic,
  type Include,
  type RejoinTraffic,
  type TrafficPlan,
} from './RejoinTraffic';
import { catalogueLane, catalogueService } from './pitTimingCatalogue';
import {
  advanceTyres,
  adjustModelApproach,
  circularMedian,
  forwardPct,
  fuelStopNeeded,
  lapSeconds,
  liveServiceEstimate,
  longestStopSeconds,
  MAX_LANE_SAMPLE_STATIONARY_SECONDS,
  modelLaneLoss,
  newTyreClock,
  resolveLaneLoss,
  resolveServiceRule,
  serviceEstimate,
  spanSeconds,
  transitionLoss,
  tyreCount,
  verifiedLane,
  wrap01,
  type Estimate,
  type ResolvedServiceRule,
  type ServiceRequest,
  type Traffic,
  type TyreClock,
} from './pitStopModel';

const MAX_APPROACH_DELTA_SECONDS = 6;
const ENTRY_TOLERANCE_PCT = 0.002;

export interface PredictionInputs {
  persistence: Pick<PitStopModelPersistence, 'read'>;
  fuel: () => FuelProjectionSnapshot | undefined;
  pitTimingCatalogue?: () => PitTimingCatalogue | undefined;
  catalogueWithdrawal?: () => AbortSignal | undefined;
}

export interface EntryPrediction extends Traffic {
  breakdown: PitStopEstimateBreakdown | null;
  serviceStart?: PitServiceStartForecast;
  lap: number | null;
  coldLane: number | null;
  markers: PitLaneMarkers | null;
  reference: NonNullable<PitStopReport['validation']>['reference'];
  uncertain: boolean;

  exitTraffic?: Traffic;
}

/** The estimate as it stood at pit entry, counted down during the stop. */
interface StopPlan extends TrafficPlan {
  approachCorrection?: number;
  exitLoss?: number | null;
  lane: Estimate;
  service: Estimate;
  serviceRule: ResolvedServiceRule;
  weak: boolean;
  reference: ReferenceLap | null;
  fallbackLap: number | null;
}

export const HIDDEN: PitStopEstimateSnapshot = {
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
  version: 0,
};

/** A driving forecast becomes a fixed lane plan at entry. Service evolves in the stall. */
export class PitPrediction {
  private markers: PitLaneMarkers | null = null;
  private approachStart: number | null = null;
  private approachLength = 0;
  private resolvedEnd: number | null = null;
  private coldLane: number | null = null;
  private catalogue: PitTimingCatalogue | null = null;
  private catalogueWithdrawal?: AbortSignal;
  maxStopSeconds = MAX_LANE_SAMPLE_STATIONARY_SECONDS;
  private resolvedService: ResolvedServiceRule | null = null;
  private resolvedLane: Estimate | null = null;
  private resolvedFor: PitStopModelFile | null = null;
  private resolvedReference: ReferenceLap | null = null;
  private resolvedFallback: number | null = null;
  private lastBreakdown: PitStopEstimateBreakdown | null = null;
  private lastPlan: StopPlan | null = null;
  private tyres: TyreClock = newTyreClock();
  private stopPlan: StopPlan | null = null;

  private pendingPrediction: EntryPrediction | null = null;

  constructor(
    private readonly session: Readonly<PitSession>,
    private readonly detector: PitStopDetector,
    private readonly traffic: RejoinTraffic,
    private readonly dependencies: PredictionInputs
  ) {}

  get inStop() {
    return this.stopPlan !== null;
  }

  invalidate() {
    this.resolvedFor = null;
  }

  init(changedWeekend: boolean) {
    this.invalidate();
    // Pin the catalogue for the whole weekend, including session YAML updates.
    if (!this.catalogue || changedWeekend) {
      this.catalogueWithdrawal = this.session.isReplay()
        ? undefined
        : this.dependencies.catalogueWithdrawal?.();
      this.catalogue =
        this.session.isReplay() || !this.dependencies.pitTimingCatalogue
          ? {}
          : (this.dependencies.pitTimingCatalogue() ?? null);
    }
  }

  disconnect() {
    this.catalogue = null;
    this.catalogueWithdrawal = undefined;
  }

  checkWithdrawal() {
    const withdrawn = this.catalogueWithdrawal?.aborted;
    if (withdrawn) {
      // Invalidate future estimates, leaving the captured stopPlan intact.
      this.catalogueWithdrawal = undefined;
      this.catalogue = {};
      this.resolvedFor = null;
      if (!this.stopPlan) this.clearForecast();
    }

    return withdrawn;
  }

  clearForecast() {
    this.lastPlan = null;
    this.lastBreakdown = null;
    this.traffic.clearForecast();
  }

  resetStop() {
    this.clearForecast();
    this.finish();
  }

  resetSession() {
    this.resolvedFor = null;
    this.coldLane = null;
    this.markers = null;
    this.approachStart = null;
    this.resolvedEnd = null;
  }

  enter(lap: number | undefined, latest: PitStopEstimateSnapshot) {
    this.pendingPrediction = {
      coldLane: this.coldLane,
      markers: this.markers,
      reference: this.traffic.referenceSource(),
      uncertain: latest.trafficUncertain ?? false,
      breakdown: this.lastBreakdown,
      lap: typeof lap === 'number' && lap >= 0 ? lap : null,
      ...this.traffic.lastTraffic,
    };
    this.stopPlan = this.lastPlan;
    if (this.stopPlan) this.stopPlan.heldTraffic = displayTraffic(latest);
    this.tyres = newTyreClock();
  }

  rivalsEntered(indices: readonly number[]) {
    const plan = this.stopPlan;
    // A long optional repair can span multiple pit cycles. Keep the
    // finish-repairs order stable until the player leaves the stall.
    if (!plan || plan.heldAt === 'repair') return;
    if (indices.some((idx) => this.traffic.affectsRejoin(idx, plan)))
      plan.refreshTraffic = true;
  }

  captureExit(include: Include) {
    if (this.pendingPrediction && !this.pendingPrediction.exitTraffic)
      this.pendingPrediction.exitTraffic = this.traffic.actual(
        include,
        this.stopPlan
      );
  }

  finish() {
    const prediction = this.pendingPrediction;
    this.pendingPrediction = null;
    this.stopPlan = null;
    return prediction;
  }
  private entryExit(file: PitStopModelFile): PitLaneMarkers {
    const prefix = `${this.session.trackId}:`;
    const entries: number[] = [];
    const exits: number[] = [];
    for (const [key, samples] of Object.entries(file.transit)) {
      if (!key.startsWith(prefix)) continue;
      for (const sample of samples) {
        if (
          this.session.kind === 'official' &&
          sample.source === 'opponent' &&
          sample.raceKind !== 'official'
        )
          continue;
        entries.push(sample.entryPct);
        exits.push(sample.exitPct);
      }
    }
    const markers = resolvePitLane(
      this.session.calibration?.lovely,
      this.session.calibration?.saved,
      {
        pitEntryPct: circularMedian(entries),
        pitExitPct: circularMedian(exits),
      },
      this.session.calibration?.community
    );
    // A cold start can precede the asynchronous calibration lookup. Keep
    // measured and configured endpoints authoritative when they arrive.
    const lane = verifiedLane(
      this.session.trackId,
      this.session.trackLengthMetres
    );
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
    const deps = this.dependencies;
    // A cold launch can enter a session before the authenticated GET returns.
    // Pin the first result once, without changing an active stop plan.
    if (
      this.catalogue === null &&
      !this.session.isReplay() &&
      deps.pitTimingCatalogue
    ) {
      this.catalogue = deps.pitTimingCatalogue() ?? null;
      if (this.catalogue) this.resolvedFor = null;
    }
    const file = deps.persistence.read();
    if (
      this.resolvedFor === file &&
      this.resolvedReference === reference &&
      this.resolvedFallback === fallbackLap &&
      this.resolvedService !== null
    ) {
      return this.resolvedService;
    }
    this.resolvedFor = file;
    this.resolvedReference = reference;
    this.resolvedFallback = fallbackLap;
    this.markers = this.entryExit(file);
    const { pitEntryPct: entryPct, pitExitPct: exitPct } = this.markers;
    const window = this.session.window;
    this.approachStart =
      entryPct === null ? null : wrap01(entryPct - window.before);
    this.approachLength = window.before + ENTRY_TOLERANCE_PCT;
    this.resolvedEnd = exitPct === null ? null : wrap01(exitPct + window.after);
    const table = this.catalogue ?? {};
    this.resolvedService = resolveServiceRule({
      catalogue: catalogueService(table, player.carId, this.session.ruleSet),
      file,
      ruleSet: this.session.ruleSet,
      carId: player.carId,
      carClassId: player.carClassId,
      carPath: player.carPath,
      tankLitres: this.session.tankLitres,
    });
    this.maxStopSeconds = longestStopSeconds(
      this.resolvedService.rule,
      this.session.tankLitres * this.session.tankPct
    );
    const input = {
      raceKind: this.session.kind,
      maxStationarySeconds: this.maxStopSeconds,
      ...catalogueLane(
        table,
        this.session.trackId,
        player.carClassId,
        this.session.pitSpeedLimitKph,
        player.carId,
        this.session.kind === 'ai' ? this.session.ruleSet : undefined
      ),
      nominalLapSeconds: fallbackLap ?? 0,
      file,
      trackId: this.session.trackId,
      carId: player.carId,
      carClassId: player.carClassId,
      reference,
      entryPct,
      exitPct,
      trackLengthMetres: this.session.trackLengthMetres,
      pitSpeedLimitKph: this.session.pitSpeedLimitKph,
    };
    this.coldLane = modelLaneLoss(input)?.seconds ?? null;
    this.resolvedLane = resolveLaneLoss(input);
    return this.resolvedService;
  }

  onApproach(pct: number) {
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
      this.session.playerCarIdx,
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

  predict(
    frame: Telemetry,
    sample: DetectorFrame,
    include: Include,
    canPlan: boolean
  ): PitStopEstimateSnapshot {
    const { time, caution, pitSvFlags, surface: surfaces } = sample;
    const pcts = this.traffic.fractions;
    const player = this.session.cars.get(this.session.playerCarIdx);
    const playerPct = pcts[this.session.playerCarIdx];
    const progress = this.detector.playerStop(this.session.playerCarIdx);
    const plan = progress ? this.stopPlan : null;
    const visible =
      !!player &&
      !this.session.isReplay() &&
      this.session.sessionNum !== null &&
      ['Race', 'Practice', 'Offline Testing'].includes(
        this.session.sessionType ?? ''
      ) &&
      booleanAt(frame, 'IsOnTrack') &&
      playerPct >= 0 &&
      (plan !== null || canPlan) &&
      surfaces[this.session.playerCarIdx] !== TrackLocation.NotInWorld;
    if (!visible || !player) {
      this.clearForecast();

      return HIDDEN;
    }

    const reference = this.traffic.referenceFor(this.session.playerCarIdx);
    const fallbackLap = reference ? null : this.traffic.fallbackLap();
    const fuel = this.dependencies.fuel();
    const stopNeeded = fuel
      ? fuelStopNeeded(
          fuel.fuelLevel,
          fuel.estimatedLapsRemaining,
          fuel.hasValidRaceEstimate,
          fuel.completedLaps
        )
      : null;

    if (plan && progress) {
      return this.countdown(plan, progress, frame, sample, include, stopNeeded);
    }

    const service = this.resolve(player, reference, fallbackLap);
    const measured = this.approachLoss(
      time,
      playerPct,
      reference,
      surfaces[this.session.playerCarIdx] === TrackLocation.ApproachingPits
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
              this.session.trackLengthMetres
          )
        : this.resolvedLane;

    const request = this.serviceRequest(frame, pitSvFlags);
    const serviceTime = serviceEstimate(service, request);

    if (!lane) {
      this.clearForecast();

      return {
        ...HIDDEN,
        state: 'calibrating',
        fuelStopNeeded: stopNeeded,
        sessionNum: this.session.sessionNum,
      };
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

    return this.traffic.projectRejoin({
      plan: this.stopPlan,
      maxStopSeconds: this.maxStopSeconds,
      losses: {
        mid: Math.max(0, loss - approach),
        near: Math.max(0, near - approach),
        far: Math.max(0, far - approach),
      },
      include,
      reference,
      fallbackLap,
      rejoinPct: this.resolvedEnd,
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
    const space = Math.max(
      0,
      this.session.tankLitres * this.session.tankPct - fuelAtStart
    );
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
  private countdown(
    plan: StopPlan,
    progress: PlayerStopProgress,
    frame: Telemetry,
    sample: DetectorFrame,
    include: Include,
    stopNeeded: boolean | null
  ) {
    const { time, caution, pitSvFlags } = sample;
    const { reference, fallbackLap, serviceRule } = plan;
    const { rule } = serviceRule;
    const playerPct = this.traffic.fractions[this.session.playerCarIdx];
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
    let windowEnd = this.resolvedEnd;
    let remaining = 1;
    if (progress.exitPct !== null) {
      const { after } = this.session.window;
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

    const snapshot = this.traffic.projectRejoin({
      plan,
      entryPosition: this.pendingPrediction?.position,
      maxStopSeconds: this.maxStopSeconds,
      losses: {
        mid: left(plan.lane.seconds, service.seconds),
        leaveNow:
          service.leaveNowSeconds === undefined
            ? undefined
            : left(plan.lane.seconds, service.leaveNowSeconds),
        near: left(plan.lane.nearSeconds, service.nearSeconds),
        far: left(plan.lane.farSeconds, service.farSeconds),
      },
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
        ...this.traffic.lastTraffic,
        lossSeconds:
          plan.lane.seconds + plan.approachCorrection + service.seconds,
        serviceSeconds: service.seconds,
      };
    }

    return snapshot;
  }
}
