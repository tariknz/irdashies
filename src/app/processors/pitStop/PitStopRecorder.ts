import type {
  PitSampleRejection,
  PitStopReport,
  Telemetry,
} from '@irdashies/types';
import type { PitStopModelPersistence } from '../../storage/pitStopModel';
import type {
  CompletedStop,
  DetectorEvents,
  PitStopDetector,
} from './PitStopDetector';
import { type PitSession, round } from './PitSession';
import type { EntryPrediction } from './PitPrediction';
import type { Include, RejoinTraffic } from './RejoinTraffic';
import { PitObserver, type ObserverField } from './observer';
import {
  MAX_LANE_SAMPLE_STATIONARY_SECONDS,
  MIN_LANE_SAMPLE_STATIONARY_SECONDS,
  overheadExclusion,
  serviceKey,
  spanSeconds,
  transitKey,
  transitionLoss,
  tyreCount,
} from './pitStopModel';

export interface RecordingInputs {
  persistence: PitStopModelPersistence;
  now?: () => number;
  report?: (report: PitStopReport) => void;
}
const sampleTime = (
  byKey: Readonly<Record<string, readonly { at: number }[]>>,
  now: number
) =>
  Object.values(byKey).reduce(
    (latest, samples) =>
      samples.reduce((last, sample) => Math.max(last, sample.at + 1), latest),
    now
  );

/** Learns only from completed stops and scores the forecast frozen at pit entry. */
export class PitStopRecorder {
  private readonly observer = new PitObserver();

  constructor(
    private readonly session: Readonly<PitSession>,
    private readonly traffic: RejoinTraffic,
    private readonly dependencies: RecordingInputs
  ) {}

  reset() {
    this.observer.reset();
  }

  observe(
    events: DetectorEvents,
    detector: PitStopDetector,
    frame: Telemetry,
    time: number,
    onPitRoad: readonly boolean[]
  ) {
    if (
      this.session.kind !== 'official' ||
      !this.traffic.race ||
      this.session.isReplay()
    )
      return;
    const pcts = this.traffic.fractions;
    const observerField: ObserverField = {
      race: this.traffic.race,
      pcts,
      onPitRoad,
      laps: this.traffic.bestLaps,
    };
    const inLane = (idx: number) => !!detector.opponentStop(idx);
    const player = this.session.playerCarIdx;
    if (events.playerEntered && inLane(player))
      this.observer.committed(
        player,
        observerField.race.classOf(player),
        inLane
      );
    for (const idx of events.opponentsEntered) {
      const stop = detector.opponentStop(idx);
      if (!stop) continue;
      this.observer.committed(idx, observerField.race.classOf(idx), inLane);
      const reference = this.traffic.bestLaps.get(idx);
      if (!reference) continue;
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

    return observerField;
  }

  /** True when the cached model needs to be resolved again. */
  record(
    stop: CompletedStop,
    include: Include,
    maxStopSeconds: number,
    prediction: EntryPrediction | null,
    observerField?: ObserverField
  ): boolean {
    const deps = this.dependencies;
    const car = this.session.cars.get(stop.carIdx);
    if (!car || car.ignored) return false;
    const isPlayer = stop.carIdx === this.session.playerCarIdx;
    const reference = this.traffic.referenceFor(stop.carIdx);
    const referenceSeconds = reference
      ? spanSeconds(reference, stop.windowStartPct, stop.windowEndPct)
      : null;
    const now = (deps.now ?? Date.now)();
    const file = deps.persistence.read();
    const context = {
      build: this.session.build,
      seriesId: this.session.seriesId,
      trackId: this.session.trackId,
      carId: car.carId,
      carClassId: car.carClassId,
      ruleSet: this.session.ruleSet,
    };

    const laneRejected = this.laneRejection(stop, maxStopSeconds);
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
    const key = transitKey(this.session.trackId, car.carId);
    const observation =
      !isPlayer &&
      !laneRejected &&
      stop.stationarySeconds <= MAX_LANE_SAMPLE_STATIONARY_SECONDS &&
      observerField &&
      referenceSeconds !== null &&
      this.session.sessionNum !== null
        ? this.observer.finish(
            observerField,
            stop.carIdx,
            Number(this.session.subSessionId),
            this.session.sessionNum,
            stop.windowSeconds - referenceSeconds,
            stop.windowEndPct
          )
        : undefined;
    if (!isPlayer && this.session.kind === 'official' && !observation)
      return false;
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
      return false;
    if (laneRejected === null) {
      if (!isPlayer)
        this.traffic.rememberStop(car.carClassId, stop.stationarySeconds);
      deps.persistence.addTransit(key, {
        raceKind: this.session.kind,
        ...(!isPlayer ? { observation } : {}),
        ...context,
        ...transitions,
        at: sampleTime(file.transit, now),
        source: isPlayer ? 'player' : 'opponent',
        pitSpeedLimitKph: this.session.pitSpeedLimitKph,
        entryPct: stop.entryPct,
        exitPct: stop.exitPct,
        windowSeconds: stop.windowSeconds,
        stationarySeconds: stop.stationarySeconds,
        referenceSeconds,
        windowStartPct: stop.windowStartPct,
        windowEndPct: stop.windowEndPct,
      });
    }
    if (!isPlayer) return laneRejected === null;

    const sessionType = this.session.sessionType;
    const service = stop.service;
    const serviceRejected: PitSampleRejection | null = this.session.isReplay()
      ? 'replay'
      : stop.tainted
        ? 'tainted'
        : !service || service.serviceSeconds <= 0
          ? 'noService'
          : service.repeated
            ? 'repeatedService'
            : null;
    if (service && serviceRejected === null) {
      const key = serviceKey(this.session.ruleSet, car.carId);
      deps.persistence.addService(key, {
        raceKind: this.session.kind,
        sessionType,
        ...context,
        at: sampleTime(file.service, now),
        serviceSeconds: service.serviceSeconds,
        stationarySeconds: stop.stationarySeconds,
        fuelAddedLitres: service.fuelAddedLitres,
        fuelSeconds: service.fuelSeconds,
        tankLitres: this.session.tankLitres,
        tankPct: this.session.tankPct,
        tyresChanged: service.tyresChanged,
        repairSeconds: service.repairSeconds,
        optionalRepairSeconds: service.optionalRepairSeconds,
        fastRepair: service.fastRepair,
        tearOff: service.tearOff,
      });
    }

    const learned = laneRejected === null || serviceRejected === null;
    if (this.session.isReplay() || !deps.report) return learned;
    // The car is at the window end, back to racing speed.
    const actual = this.traffic.actual(include);
    const racingSegment = reference
      ? spanSeconds(reference, stop.entryPct, stop.exitPct)
      : null;
    const motion = stop.pitRoadSeconds - stop.stationarySeconds;
    const laneLoss =
      !stop.tainted && referenceSeconds !== null
        ? stop.windowSeconds - stop.stationarySeconds - referenceSeconds
        : null;
    deps.report({
      validation: {
        layout: this.session.layout,
        reference: prediction?.reference ?? this.traffic.referenceSource(),
        pitSpeedLimitKph: this.session.pitSpeedLimitKph,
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
        exitAhead: prediction?.exitTraffic?.ahead ?? null,
        exitBehind: prediction?.exitTraffic?.behind ?? null,
        trafficUncertain: prediction?.uncertain ?? false,
        predictedClassTraffic: prediction?.classTraffic,
        actualClassTraffic: actual.classTraffic,
        position: prediction?.position,
        actualClassPosition: actual.position?.classBefore,
        actualOverallPosition: actual.position?.overallBefore,
      },
      at: now,
      seriesId: this.session.seriesId,
      sessionType: sessionType ?? '',
      lap: prediction?.lap ?? null,
      cautionDuringStop: stop.caution,
      taintReasons: stop.taintReasons,
      firstTaintSeconds: stop.firstTaintSeconds,
      trackId: this.session.trackId,
      carId: car.carId,
      carClassId: car.carClassId,
      carPath: car.carPath,
      ruleSet: this.session.ruleSet,
      build: this.session.build,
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

    return learned;
  }

  private laneRejection(
    stop: CompletedStop,
    maxStopSeconds: number
  ): PitSampleRejection | null {
    if (this.session.isReplay()) return 'replay';
    if (stop.tainted || !(stop.windowSeconds > 0)) return 'tainted';

    if (this.session.sessionType !== 'Race') return 'notRace';
    if (stop.stationarySeconds < MIN_LANE_SAMPLE_STATIONARY_SECONDS) {
      return 'driveThrough';
    }
    if (stop.stationarySeconds > maxStopSeconds) return 'longStop';
    // A car that needed repairs may have limped through the lane.
    if (stop.requiredRepairSeconds > 0 || stop.optionalRepairSeconds > 0)
      return 'repair';
    return null;
  }
}
