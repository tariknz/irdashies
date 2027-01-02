import { PitStrategyProcessor } from './PitStrategyProcessor';
import type {
  LapTimesSnapshot,
  RadarProcessorTuning,
  ReferenceLapsSnapshot,
  Telemetry,
} from '@irdashies/types';
import type { ReferenceLapPersistence } from './ReferenceLapProcessor';
import { CameraStateProcessor } from './CameraStateProcessor';
import { CarSpeedsProcessor } from './CarSpeedsProcessor';
import { BlindSpotProcessor } from './BlindSpotProcessor';
import { DriverControlsProcessor } from './DriverControlsProcessor';
import { FuelProjectionProcessor } from './FuelProjectionProcessor';
import { LapLogProcessor } from './LapLogProcessor';
import { LapTimesProcessor } from './LapTimesProcessor';
import { LapTraceSampleProcessor } from './LapTraceSampleProcessor';
import {
  SessionBestLapProcessor,
  type SessionBestLapStore,
} from './SessionBestLapProcessor';
import { SessionBestLapHolder } from '../services/sessionBestLapHolder';
import {
  memoryOverlay,
  PitStopEstimateProcessor,
  type PitStopEstimateDependencies,
} from './PitStopEstimateProcessor';
import type {
  AnyProcessorDefinition,
  ProcessorMetrics,
  ProcessorDefinition,
} from './ProcessorHost';
import { officialRace } from './pitStop/observer';
import { ProcessorHost } from './ProcessorHost';
import type { ChannelBus } from '../bridge/channelBus';
import type { SessionLifecycle } from '../sessionLifecycle';
import {
  noRacePlanHistory,
  RacePlanProgressProcessor,
  type RacePlanHistoryPersistence,
  type RacePlanSelection,
} from './RacePlanProgressProcessor';
import { RadarProcessor } from './RadarProcessor';
import { RadioProcessor } from './RadioProcessor';
import { ReferenceLapProcessor } from './ReferenceLapProcessor';
import { RelativeGapProcessor } from './RelativeGapProcessor';
import { SectorTimingProcessor } from './SectorTimingProcessor';
import { SessionBarProcessor } from './SessionBarProcessor';
import { CarSystemsProcessor } from './CarSystemsProcessor';
import { CarConditionProcessor } from './CarConditionProcessor';
import { CarDynamicsProcessor } from './CarDynamicsProcessor';
import { SessionTimingProcessor } from './SessionTimingProcessor';
import { StandingsProcessor } from './StandingsProcessor';
import { TrackStateProcessor } from './TrackStateProcessor';
import { MapDriverStatusProcessor } from './MapDriverStatusProcessor';
import type { PoleSideSettings } from '@irdashies/types';

interface ProcessorRegistryOptions {
  referenceLapPersistence: ReferenceLapPersistence;
  fuelClock?: () => number;
  /** The radar's dev tuning from the current dashboard; defaults without. */
  radarTuning?: () => RadarProcessorTuning;
  /** The player's own pole side per track; the table's without. */
  radarPoleSides?: PoleSideSettings;
  sessionBest?: {
    store: SessionBestLapStore;
    maxDrivers: () => number;
  };
  /** The race plan in use and its history; without it there is no plan. */
  racePlan?: {
    getPlan: () => RacePlanSelection | null;
    persistence: RacePlanHistoryPersistence;
    /** Epoch milliseconds; defaults to Date.now. */
    now?: () => number;
  };
  validatePitStops?: boolean;
  /** Learned pit timings. Without it the pit exit estimate stays hidden. */
  pitStopEstimate?: Pick<
    PitStopEstimateDependencies,
    | 'persistence'
    | 'pitLane'
    | 'onPitLaneChange'
    | 'personalBest'
    | 'report'
    | 'now'
    | 'pitTimingCatalogue'
    | 'catalogueWithdrawal'
  >;
}

interface DefaultProcessorHostOptions extends ProcessorRegistryOptions {
  bus: ChannelBus;
  lifecycle?: SessionLifecycle;
  metrics: ProcessorMetrics;
  aggregateReplay?: boolean;
  frameClock?: (frame: Telemetry) => number | undefined;
  logError?: (message: string, error: unknown) => void;
}

const noReferenceLaps: ReferenceLapsSnapshot = {
  bestLaps: [],
  persistedLaps: [],
  sessionNum: null,
  version: 0,
};

const noLapTimes: LapTimesSnapshot = {
  lapTimes: [],
  lapTimeHistory: [],
  sessionNum: null,
  version: 0,
};

const tapeClock = () => 0;

const defineProcessor = <K extends AnyProcessorDefinition['channel']>(
  definition: ProcessorDefinition<K>
): ProcessorDefinition<K> => definition;

export const createProcessorDefinitions = ({
  referenceLapPersistence,
  fuelClock,
  radarTuning,
  radarPoleSides,
  racePlan,
  sessionBest,
  pitStopEstimate,
  validatePitStops,
}: ProcessorRegistryOptions): readonly AnyProcessorDefinition[] => [
  defineProcessor({
    channel: 'blind-spot.snapshot',
    metricsPrefix: 'blindSpot',
    create: () => new BlindSpotProcessor(),
  }),
  defineProcessor({
    channel: 'fuel.projection',
    retainWhenInactive: true,
    metricsPrefix: 'fuelProjection',
    create: ({ sourceReplay }) =>
      new FuelProjectionProcessor({ sourceReplay, clock: fuelClock }),
  }),
  defineProcessor({
    channel: 'lap-times.snapshot',
    // Gantry's last-lap columns need the history built while it was minimised.
    processWhileHidden: true,
    processWhileUnsubscribed: true,
    metricsPrefix: 'lapTimes',
    create: () => new LapTimesProcessor(),
  }),
  defineProcessor({
    channel: 'car-speeds.snapshot',
    metricsPrefix: 'carSpeeds',
    create: () => new CarSpeedsProcessor(),
  }),
  defineProcessor({
    channel: 'reference-laps.snapshot',
    retainWhenInactive: true,
    metricsPrefix: 'referenceLap',
    create: ({ aggregateReplay }) =>
      new ReferenceLapProcessor(
        aggregateReplay
          ? { load: () => null, save: () => undefined }
          : referenceLapPersistence
      ),
  }),
  defineProcessor({
    channel: 'relative-gaps.snapshot',
    dependencies: ['reference-laps.snapshot'],
    followSubscriberRate: true,
    metricsPrefix: 'relativeGap',
    create: ({ snapshot }) =>
      new RelativeGapProcessor({
        snapshot: () => snapshot('reference-laps.snapshot') ?? noReferenceLaps,
      }),
  }),
  defineProcessor({
    channel: 'pit-stop-estimate.snapshot',
    dependencies: [
      'reference-laps.snapshot',
      'fuel.projection',
      'lap-times.snapshot',
    ],
    // Keep learning from other cars' stops while the map is minimised.
    processWhileHidden: true,
    recordWithoutSubscribers: validatePitStops,
    sessionRecorder: pitStopEstimate && {
      when: officialRace,
      dependencies: ['reference-laps.snapshot'],
    },
    metricsPrefix: 'pitStopEstimate',
    create: ({ aggregateReplay, snapshot }) =>
      new PitStopEstimateProcessor(
        pitStopEstimate
          ? {
              // Tape playback gets only the inputs it can use offline.
              ...(aggregateReplay
                ? {
                    pitLane: pitStopEstimate.pitLane,
                    persistence: memoryOverlay(pitStopEstimate.persistence),
                    now: tapeClock,
                  }
                : pitStopEstimate),
              referenceLaps: () => snapshot('reference-laps.snapshot'),
              fuel: () => snapshot('fuel.projection'),
              lapTimes: () => snapshot('lap-times.snapshot'),
            }
          : null
      ),
  }),
  defineProcessor({
    channel: 'sector-timing.snapshot',
    metricsPrefix: 'sectorTiming',
    create: () => new SectorTimingProcessor(),
  }),
  defineProcessor({
    channel: 'standings.snapshot',
    metricsPrefix: 'standings',
    // Retain finish crossings when subscribed overlays are temporarily hidden.
    processWhileHidden: true,
    processWhileUnsubscribed: true,
    create: () => new StandingsProcessor(),
  }),
  defineProcessor({
    channel: 'radar.snapshot',
    metricsPrefix: 'radar',
    create: () => new RadarProcessor(radarTuning, radarPoleSides),
  }),
  defineProcessor({
    channel: 'radio.snapshot',
    metricsPrefix: 'radio',
    create: () => new RadioProcessor(),
  }),
  defineProcessor({
    channel: 'session-timing.snapshot',
    dependencies: ['lap-times.snapshot'],
    retainWhenInactive: true,
    metricsPrefix: 'sessionTiming',
    create: ({ snapshot }) =>
      new SessionTimingProcessor(
        () => (snapshot('lap-times.snapshot') ?? noLapTimes).lapTimes
      ),
  }),
  defineProcessor({
    channel: 'pit-strategy.snapshot',
    dependencies: ['standings.snapshot', 'session-timing.snapshot'],
    metricsPrefix: 'pitStrategy',
    create: (context) =>
      new PitStrategyProcessor(
        context,
        pitStopEstimate ? () => pitStopEstimate.persistence.read() : undefined
      ),
  }),
  defineProcessor({
    channel: 'session-bar.snapshot',
    retainWhenInactive: true,
    metricsPrefix: 'sessionBar',
    create: () => new SessionBarProcessor(),
  }),
  defineProcessor({
    channel: 'car-systems.snapshot',
    metricsPrefix: 'carSystems',
    create: () => new CarSystemsProcessor(),
  }),
  defineProcessor({
    channel: 'car-dynamics.snapshot',
    metricsPrefix: 'carDynamics',
    create: () => new CarDynamicsProcessor(),
  }),
  defineProcessor({
    channel: 'car-condition.snapshot',
    metricsPrefix: 'carCondition',
    create: () => new CarConditionProcessor(),
  }),
  defineProcessor({
    channel: 'driver-controls.snapshot',
    metricsPrefix: 'driverControls',
    create: () => new DriverControlsProcessor(),
  }),
  defineProcessor({
    channel: 'track-state.snapshot',
    metricsPrefix: 'trackState',
    create: () => new TrackStateProcessor(),
  }),
  defineProcessor({
    channel: 'map-driver-status.snapshot',
    metricsPrefix: 'mapDriverStatus',
    create: () => new MapDriverStatusProcessor(),
  }),
  defineProcessor({
    channel: 'camera.state',
    metricsPrefix: 'cameraState',
    create: () => new CameraStateProcessor(),
  }),
  defineProcessor({
    channel: 'lap-trace.sample',
    metricsPrefix: 'lapTraceSample',
    create: () => new LapTraceSampleProcessor(),
  }),
  defineProcessor({
    channel: 'lap-trace.session-best',
    processWhileHidden: true,
    metricsPrefix: 'sessionBestLap',
    create: ({ aggregateReplay }) =>
      new SessionBestLapProcessor({
        store:
          sessionBest && !aggregateReplay
            ? sessionBest.store
            : new SessionBestLapHolder(),
        maxDrivers: sessionBest?.maxDrivers,
      }),
  }),
  defineProcessor({
    channel: 'lap-log.snapshot',
    metricsPrefix: 'lapLog',
    create: () => new LapLogProcessor(),
  }),
  defineProcessor({
    channel: 'race-plan.progress',
    // Stint history is built over the whole race, so a minimised Gantry keeps it.
    processWhileHidden: true,
    processWhileUnsubscribed: true,
    metricsPrefix: 'racePlanProgress',
    create: ({ aggregateReplay, sourceReplay }) =>
      new RacePlanProgressProcessor({
        getPlan: racePlan?.getPlan ?? (() => null),
        persistence:
          racePlan && !aggregateReplay
            ? racePlan.persistence
            : noRacePlanHistory,
        now: racePlan?.now,
        // An aggregated tape replay is tracked like a live race.
        sourceReplay: sourceReplay && !aggregateReplay,
      }),
  }),
];

export const createDefaultProcessorHost = (
  options: DefaultProcessorHostOptions
): ProcessorHost =>
  new ProcessorHost({
    bus: options.bus,
    lifecycle: options.lifecycle,
    metrics: options.metrics,
    aggregateReplay: options.aggregateReplay,
    frameClock: options.frameClock,
    logError: options.logError,
    definitions: createProcessorDefinitions(options),
  });
