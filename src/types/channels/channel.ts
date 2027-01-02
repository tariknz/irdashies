import type { FuelLapData } from '../fuelCalculatorBridge';
import type { Incident } from '../raceControl';
import type { ReferenceLap } from '../referenceLaps';
import type { Sector } from '../session';
import type {
  StreamChatEmotesSnapshot,
  StreamChatMessagesSnapshot,
} from '../streamChat';
import type { ReplayContextSnapshot } from './replayContext';
import type { ReplayTimecodeSnapshot } from './replayTimecode';
import type { RacePlanProgressSnapshot } from './racePlanProgress';
import type { PitStopsSnapshot, TyreHistoryUpdate } from './pitStops';
import type { CameraStateSnapshot } from './camera';
import type { ReplayRebuildSnapshot } from './replayRebuild';
import type { PitLaneCalibration } from '../pitLane';
import type { SessionBestLapSnapshot } from '../lapTrace';
import type { PitStopEstimateSnapshot } from '../pitStop';

export type SessionLifecycleEvent =
  | { type: 'enter'; replay: boolean }
  | { type: 'sessionNumChange' }
  | { type: 'disconnect' };

export interface ChannelPayloads {
  'pit-lane.reset': PitLaneCalibration;
  'blind-spot.snapshot': BlindSpotSnapshot;
  'car-speeds.snapshot': CarSpeedsSnapshot;
  'car-systems.snapshot': CarSystemsSnapshot;
  'car-condition.snapshot': CarConditionSnapshot;
  'car-dynamics.snapshot': CarDynamicsSnapshot;
  'driver-controls.snapshot': DriverControlsSnapshot;
  'fuel.projection': FuelProjectionSnapshot;
  'lap-times.snapshot': LapTimesSnapshot;
  'lap-log.snapshot': LapLogSnapshot;
  'lap-history.snapshot': LapHistorySnapshot;
  'pit-stop-estimate.snapshot': PitStopEstimateSnapshot;
  'reference-laps.snapshot': ReferenceLapsSnapshot;
  'radar.snapshot': RadarSnapshot;
  'radio.snapshot': RadioSnapshot;
  'relative-gaps.snapshot': RelativeGapsSnapshot;
  'sector-timing.snapshot': SectorTimingSnapshot;
  'session-timing.snapshot': SessionTimingSnapshot;
  'session-bar.snapshot': SessionBarSnapshot;
  'standings.snapshot': StandingsSnapshot;
  'pit-strategy.snapshot': import('../pitStrategy').StrategySnapshot;
  'track-state.snapshot': TrackStateSnapshot;
  'map-driver-status.snapshot': MapDriverStatusSnapshot;
  'lap-trace.sample': LapTraceSampleSnapshot;
  'lap-trace.session-best': SessionBestLapSnapshot;
  'session.lifecycle': SessionLifecycleEvent;
  'raceControl.incidents': Incident;
  'replay.rebuild.incident': Incident;
  /**
   * Fires when the SubSessionID the incident store is keyed on changes; '' when
   * disconnected. The Gantry reloads its persisted incidents on each change.
   */
  'raceControl.sessionId': string;
  'replay.context': ReplayContextSnapshot;
  'replay.timecode': ReplayTimecodeSnapshot;
  'streamchat.messages': StreamChatMessagesSnapshot;
  'streamchat.emotes': StreamChatEmotesSnapshot;
  'race-plan.progress': RacePlanProgressSnapshot;
  'pit-stops.snapshot': PitStopsSnapshot;
  'grid.playback': import('../gridPlayback').GridPlayback;
  'tyre-history.snapshot': TyreHistoryUpdate | null;
  'camera.state': CameraStateSnapshot;
  'replay.rebuild': ReplayRebuildSnapshot;
}

export type MapDriverStatus = 'repair' | 'penalty' | 'slowdown';
export type MapDriverStatusByCarIdx = Readonly<
  Partial<Record<number, MapDriverStatus>>
>;

export interface MapDriverStatusSnapshot {
  readonly statusByCarIdx: MapDriverStatusByCarIdx | null;
  readonly version: number;
}

export interface TrackStateSnapshot {
  focusCarIdx: number | null;
  carIdxLapDistPct: readonly number[];
  carIdxOnPitRoad: readonly boolean[];
  carIdxTrackSurface: readonly number[];
  carIdxClassPosition: readonly number[];
  carLeftRight: number;
  isOnTrack: boolean;
  /**
   * True when the frame is the last one the sim wrote rather than a current
   * reading. Nothing about where the player is can be trusted while it is set.
   */
  dataStale: boolean;
  /**
   * True while LMU says it is running and in no session, or in no game at
   * all. Session visibility treats it as Offline Testing. Always false under
   * iRacing.
   */
  notInSession: boolean;
  /**
   * True while LMU says the player is out of the car: at the monitor, or in no
   * session or game. The driving gate reads false while it is set, whatever
   * the pit flags say. Always false under iRacing.
   */
  outOfCar: boolean;
  /**
   * True while the player is alone on track in an LMU private qualifying. The
   * per-car arrays still hold every car. Always false under iRacing.
   */
  privateQualifying: boolean;
  playerCarInPitStall: boolean;
  playerTrackSurface: number;
  onPitRoad: boolean;
  isInGarage: boolean;
  isGarageVisible: boolean;
  isReplayPlaying: boolean;
  sessionTime: number;
  sessionState: number;
  sessionFlags: number;
  speed: number;
  displayUnits: number;
  pitSpeedLimiterToggle: boolean;
  pitstopActive: boolean;
  engineWarnings: number;
  lapDistPct: number;
  sessionNum: number | null;
  /**
   * Official time of the last completed lap (LapLastLapTime), full precision.
   * Optional so existing snapshot literals compile unchanged. Note this updates
   * a few ticks *after* the start/finish line is crossed, not on the crossing.
   */
  lastLapTime?: number;
  /** Completed lap count (LapCompleted) — pairs with lastLapTime. */
  lapCompleted?: number;
  version: number;
}

/**
 * One telemetry frame's worth of what the LapTrace recorder needs, every field
 * read from the SAME frame so pedals, speed, position and time are exactly
 * co-sampled — the same semantics as one row of an .ibt file. Published at
 * 60 Hz (input-style, R5.3) so the live trace has the density of the sim.
 *
 * `version` bumps only when a field other than `sessionTime` changes: a parked
 * car with the clock running publishes nothing, and a moving car publishes
 * every frame because `lapDistPct` moves.
 */
export interface LapTraceSampleSnapshot {
  /** SessionTime; -1 until the first frame. */
  sessionTime: number;
  /** LapDistPct; -1 until the first frame and after a lifecycle reset. */
  lapDistPct: number;
  /**
   * 0..1, direct pedal position (ThrottleRaw/BrakeRaw) — iRacing's own input
   * processing (auto-clutch, anti-stall) is deliberately bypassed: a lap trace
   * exists to show what the driver actually did with the pedals.
   */
  throttle: number;
  /** 0..1, direct pedal position — see `throttle`. */
  brake: number;
  /** metres per second */
  speed: number;
  /** raw iRacing gear */
  gear: number;
  brakeAbsActive: boolean;
  onPitRoad: boolean;
  isOnTrack: boolean;
  sessionNum: number | null;
  /** LapLastLapTime — lags the start/finish crossing by a few ticks. */
  lastLapTime: number;
  /** LapCompleted — pairs with lastLapTime. */
  lapCompleted: number;
  /**
   * PlayerCarMyIncidentCount — cumulative for the session, never per-lap.
   * Compared against the count at the start of a lap to detect whether that
   * lap picked up a new incident (off track, contact, etc.), so an invalid
   * lap never gets promoted to "my best lap".
   */
  incidentCount: number;
  /**
   * The sim's own "this lap is void" flag, from LMU's mLapInvalidated.
   *
   * Always false under iRacing, which has no equivalent channel and reports
   * the same thing through `incidentCount` instead. LMU is the other way
   * round — it publishes no incident count at all — so between the two every
   * supported sim has one working signal.
   */
  simLapInvalidated: boolean;
  /**
   * The player's car is off the track surface (PlayerTrackSurface OffTrack).
   * Both sims publish it; iRacing counts it from four wheels off.
   */
  offTrack: boolean;
  /**
   * LMU's track-limits penalty points for the player, cumulative; 0 on a sim
   * without them. A rise marks where on the lap a track-limits strike landed.
   */
  trackLimitsPoints: number;
  version: number;
}

export interface BlindSpotSnapshot {
  carLeftRight: number;
  /**
   * Only populated when the running sim reports no true relative position, so
   * the consumer has to reconstruct one by subtracting lap fractions. Left
   * empty when the offsets below are supplied, which also keeps a 100-plus
   * element array off the channel on every tick.
   */
  carIdxLapDistPct: readonly number[];
  isOnTrack: boolean;
  /**
   * Fore(+)/aft(-) metres of the nearest car on each side.
   *
   * null means the sim does not report it -- iRacing publishes no per-car
   * world position -- and the lap-fraction fallback applies. A sim that does
   * report it gives a signal in metres at the telemetry rate, rather than one
   * quantised by a slower scoring block.
   */
  leftLongitudinalM: number | null;
  rightLongitudinalM: number | null;
  version: number;
}

/** One rival close enough to the focus car to appear on the radar. */
export interface RadarCar {
  carIdx: number;
  /** Metres along the track from the focus car; positive is ahead. */
  dist: number;
  /** Rate of change of `dist` in m/s; positive means pulling away ahead. */
  relativeSpeed: number;
  /**
   * Lateral lane relative to the focus car, in lanes; 0 is our lane,
   * negative is left. iRacing publishes no lateral position, so this is an
   * estimate (see `laneSource`) and moves smoothly between whole lanes.
   */
  lane: number;
  /**
   * Where `lane` came from: the standing-start grid or the pace line (both
   * known from the sim), the spotter calling this car alongside, a side
   * remembered after the overlap ended, a guess that two rivals level with
   * each other must be side by side, a measured world position, or nothing
   * (drawn in our lane).
   */
  laneSource:
    'none' | 'grid' | 'pace' | 'spotter' | 'memory' | 'pair' | 'world';
  lateralM?: number;
  headingRad?: number;
  onPitRoad: boolean;
  offTrack: boolean;
}

/**
 * What makes a car ahead a hazard: a sudden stop or a stopped car, a car far
 * slower than the field runs at that spot, a car off the track, or one
 * coming back on.
 */
export type RadarHazardKind = 'crash' | 'slow' | 'off' | 'rejoin';

/** A car ahead in trouble, possibly far beyond the radar's range. */
export interface RadarHazard {
  carIdx: number;
  /** Metres along the track from the focus car; positive is ahead. */
  dist: number;
  kind: RadarHazardKind;
  /** The hazard car's own speed along the track, m/s. */
  speed: number;
}

export interface RadarSnapshot {
  focusCarIdx: number | null;
  /** Full-precision lap progress of the focus car, 0..1. */
  playerPct: number;
  /** Focus car speed along the track in m/s. */
  playerSpeed: number;
  /** Metres, from the session's WeekendInfo. 0 until a session arrives. */
  trackLength: number;
  focusOnPitRoad: boolean;
  /** The focus car is parked in its pit box. */
  focusInPitBox: boolean;
  isOnTrack: boolean;
  /**
   * The field is in a known formation: sitting on a standing-start grid, or
   * lined up behind the pace car. Lanes then come from the sim, not guesses.
   */
  formation: 'grid' | 'pace' | null;
  /**
   * While pacing, the car to line up behind (the pace car from the front
   * row). `dist` is in metres and not limited to the radar's range.
   */
  follow: { carIdx: number; dist: number; isPaceCar: boolean } | null;
  /**
   * Brake pedal 0..1 while we drive the focus car ourselves; null when the
   * camera is on someone else, whose pedals the sim does not report.
   */
  focusBrake: number | null;
  /** A yellow or caution is out, so position fights are off. */
  caution: boolean;
  /**
   * Set for a few seconds after the player flipped the pole side, naming the
   * side now in use, so the radar can confirm the key press.
   */
  poleSideNotice: 'left' | 'right' | null;
  /**
   * Where the middle of the road lies from the focus car, in lanes, positive
   * to the right: in a two-wide formation we sit in one column, so the road
   * is half a lane over. 0 outside formations.
   */
  roadLane: number;
  mapFrame?: readonly number[] | null;
  roadEdges?: readonly number[] | null;
  /** Only cars within the processor's range, nearest first. */
  cars: readonly RadarCar[];
  /**
   * Cars in trouble ahead, nearest first, out to `RADAR_HAZARD_MAX_M`. Empty
   * under a full-course caution and in formation, when everyone is slow.
   */
  hazards: readonly RadarHazard[];
  version: number;
}

/**
 * One driver-adjustable system, as the car actually reports it.
 *
 * `value` is the raw number from the SDK. Scales differ per car and are not
 * normalised: most run 0..n where 0 is off, but some are signed — the BMW M
 * Hybrid V8 reports ABS between -5 and -3 in recorded sessions — so a value of
 * 0 only means "off" on a scale that has no negative side. `isOff` carries
 * that judgement so consumers do not each re-derive it.
 */
export interface CarSystemAdjustment {
  /**
   * Telemetry variable name, e.g. 'dcABS'. Stable identity for the row. Its
   * name on screen comes from the catalogue at render, in the window's
   * language and via `resolveCarSystemDefinition`, because a car can wire the
   * channel to a different control.
   */
  key: string;
  value: number;
  /** True only when the car's scale is unsigned and the value is 0. */
  isOff: boolean;
  /** Decimal places this value is meaningful to. Brake bias needs one. */
  precision: number;
  /** Appended on display, e.g. '%' for brake bias. */
  unit?: string;
}

export interface CarDynamicsSnapshot {
  lateralAccel?: number;
  longitudinalAccel?: number;
  brakeLinePressure?: readonly (number | null)[];
  suspensionDeflection?: readonly (number | null)[];
  version: number;
}

export interface CarConditionSnapshot {
  steeringWheelAngleMax?: number;
  tyreTemperatureLeft?: readonly (number | null)[];
  tyreTemperatureMiddle?: readonly (number | null)[];
  tyreTemperatureRight?: readonly (number | null)[];
  tyrePressure?: readonly (number | null)[];
  tyreWear?: readonly (number | null)[];
  dentSeverity?: readonly number[];
  wheelDetached?: readonly boolean[];
  suspensionDamage?: readonly number[];
  aeroDamage?: number;
  lmuRepairTime?: number;
  pitRepairLeft?: number;
  pitOptRepairLeft?: number;
  repairNeeded?: boolean;
  optRepairNeeded?: boolean;
  bodyDetached?: boolean;
  version: number;
}

/**
 * Driver-adjustable systems for the player's car: brake bias, ABS, traction
 * control and similar.
 *
 * The set is discovered rather than fixed, because it varies by car — from
 * brake bias alone on a Formula Vee to a dozen entries on a GTP car — and the
 * generated telemetry types carry only the variables one recorded session
 * happened to expose.
 */
export interface CarSystemsSnapshot {
  adjustments: readonly CarSystemAdjustment[];
  /** False before any in-car frame has been seen, when the set is unknown. */
  discovered: boolean;
  sessionNum: number | null;
  version: number;
}

export interface DriverControlsSnapshot {
  brake?: number;
  brakeRaw?: number;
  throttle?: number;
  throttleRaw?: number;
  clutch?: number;
  clutchRaw?: number;
  gear?: number;
  speed?: number;
  displayUnits?: number;
  steeringWheelAngle?: number;
  brakeAbsActive?: boolean;
  rpm?: number;
  shiftGrindRpm?: number;
  oilTemp?: number;
  waterTemp?: number;
  engineWarnings?: number;
  shiftRpm?: number;
  blinkRpm?: number;
  version: number;
}

export interface SessionBarSnapshot {
  sessionName?: string;
  trackDisplayName?: string;
  displayUnits: number;
  brakeBias?: number;
  brakeBiasIsClio: boolean;
  incidents: number;
  incidentLimit?: number | string;
  incidentWarningInitialLimit?: number;
  incidentWarningSubsequentLimit?: number;
  trackWetness: number;
  /**
   * LMU's track-limits penalty points for the player, and the points a
   * drive-through is served at. Both undefined on a sim without them, and
   * the points are undefined rather than 0 when there is no reading.
   */
  trackLimitsPoints?: number;
  trackLimitsPointsMax?: number;
  precipitation?: number;
  relativeHumidity?: number;
  airTemp?: number;
  trackTemp?: number;
  windDirection?: number;
  windVelocity?: number;
  windYaw?: number;
  fuelLevel?: number;
  lastLapTime?: number;
  bestLapTime?: number;
  sessionBestLap?: number;
  sessionTimeOfDay?: number;
  playerCarIdx: number | null;
  playerCarId?: number;
  playerClassified: boolean;
  playerOverallPosition: number;
  playerClassPosition: number;
  playerClassSize: number;
  playerStrengthOfField?: number;
  competitorCarIds: readonly number[];
  competitorPositions: readonly number[];
  lastLapTopSpeed: number | null;
  sessionBestTopSpeed: number | null;
  sessionNum: number | null;
  version: number;
}

export interface LapLogSnapshot {
  lapCompleted: number;
  currentLapTime: number;
  lastLapTime: number;
  bestLapTime: number;
  carIdxBestLapTime: readonly number[];
  sessionNum: number | null;
  sessionTime: number;
  playerTrackSurface: number;
  incidentCount: number;
  lapDistPct: number;
  deltaToSessionLastLap: number;
  deltaToSessionLastLapOk: boolean;
  deltaToSessionBestLap: number;
  deltaToSessionBestLapOk: boolean;
  /** LMU's void flag for the player's lap in progress; always false in iRacing. */
  lapInvalidated: boolean;
  /** A full-course caution was seen during the most recently completed lap. */
  lastLapUnderCaution: boolean;
  version: number;
}

/** Bit flags recorded against a single lap crossing. */
export const LAP_CROSSING_IN_PIT = 1 << 0;
export const LAP_CROSSING_OFF_TRACK = 1 << 1;
export const LAP_CROSSING_LAPPED = 1 << 2;

/** Crossings retained per car. Documented cap - see LapHistoryProcessor. */
export const LAP_HISTORY_CAPACITY = 300;

/**
 * Raw lap-crossing record for every car, from which the Gantry derives race
 * traces, true gaps and position-by-lap.
 *
 * Storage is flat and preallocated: field `f` for crossing `i` of car `c` is at
 * `f[c * capacity + (start[c] + i) % capacity]`, for `i` in `0..count[c] - 1`.
 * Plain arrays rather than typed arrays, because channel payloads are JSON
 * serialised on the web-server transport and typed arrays do not survive it.
 * Once `count[c]` reaches `capacity` the buffer becomes a ring and the oldest
 * crossing is dropped, so a long race shows a rolling window of recent laps.
 *
 * Nothing here is defaulted or absolute-valued. A pit lap is recorded with its
 * real crossing time and the in-pit flag set, rather than a fabricated gap.
 */
export interface LapHistorySnapshot {
  /** Number of car slots the buffers are sized for. */
  carCount: number;
  /** Crossings retained per car. */
  capacity: number;
  /** Valid crossings held for each car, indexed by CarIdx. */
  count: readonly number[];
  /** Ring offset of the oldest valid crossing for each car. */
  start: readonly number[];
  /** Lap just completed at the crossing. */
  lap: readonly number[];
  /** SessionTime at the crossing, in seconds. Absolute, never accumulated. */
  sessionTime: readonly number[];
  /** In-class position at the crossing. 0 when unknown. */
  classPosition: readonly number[];
  /**
   * Overall race position at the crossing, recorded from the sim while league
   * mode is active so the display can rank the cars of each league class.
   * Absent when league mode has not been active this session; 0 when unknown.
   */
  position?: readonly number[];
  /**
   * 1 for each car, indexed by CarIdx, whose ring has overwritten crossings,
   * so its oldest retained crossing is not its first. Absent in history
   * saved before it was recorded.
   */
  dropped?: readonly number[];
  /** LAP_CROSSING_* bit flags. */
  flags: readonly number[];
  sessionNum: number | null;
  version: number;
}

export interface SessionTimingSnapshot {
  sessionType?: string;
  state: number;
  currentLap: number;
  totalLaps: number;
  time: number;
  timeTotal: number;
  timeRemaining: number;
  greenFlagTimestamp: number;
  isFixedLapRace: boolean;
  totalRaceLaps: number;
  totalRaceTime: number;
  adjustedRaceTime: number;
  sessionNum: number | null;
  version: number;
}

export const EMPTY_SESSION_TIMING: Readonly<SessionTimingSnapshot> = {
  state: 0,
  currentLap: 0,
  totalLaps: 0,
  time: 0,
  timeTotal: 0,
  timeRemaining: 0,
  greenFlagTimestamp: 0,
  isFixedLapRace: true,
  totalRaceLaps: 0,
  totalRaceTime: 0,
  adjustedRaceTime: 0,
  sessionNum: null,
  version: 0,
};

export interface RadioSnapshot {
  /** Cars transmitting on the current SDK frame, excluding the idle sentinel. */
  transmittingCarIdxs: readonly number[];
  version: number;
}

/** Retained per-car race timing; indexed by CarIdx, bounded by the SDK grid. */
export interface RaceFinishTiming {
  lapsComplete: number;
  /** Interpolated session time at the observed finishing-line crossing. */
  crossingTime?: number;
  /** iRacing's official result delta; compare only cars on the same lap. */
  resultTime?: number;
}

export interface StandingsSnapshot {
  focusCarIdx: number | null;
  sessionNum: number | null;
  carIdxF2Time: number[];
  carIdxPosition: number[];
  carIdxClassPosition: number[];
  carIdxSimPosition?: number[];
  carIdxSimClassPosition?: number[];
  carIdxBestLapTime: number[];
  carIdxLastLapTime: number[];
  carIdxEstTime: number[];
  carIdxOnPitRoad: boolean[];
  carIdxLap: number[];
  carIdxLapCompleted: number[];
  carIdxLapDistPct: number[];
  carIdxTrackSurface: number[];
  carIdxTireCompound: number[];
  carIdxSessionFlags: number[];
  /**
   * LMU's per-wheel compound indices, flat: four entries per car at
   * `carIdx * 4 + wheel`, in FL, FR, RL, RR order. -1 is unknown.
   *
   * Empty under iRacing, which has one compound per car -- so a consumer
   * reads this first and falls back to carIdxTireCompound.
   */
  carIdxWheelCompounds: number[];
  /**
   * LMU's track-limits penalty points per car. -1 where a car has no reading
   * or the session has not stated the scale; 0 is a clean car.
   *
   * Empty under iRacing, whose incident points are a different system on a
   * different scale.
   */
  carIdxTrackLimitsPoints: number[];
  /**
   * What each car has left to run on, 0..1, or -1 where neither budget reads.
   * Virtual energy for a car that runs on it, fuel otherwise.
   *
   * Empty under iRacing, which has no virtual energy and reports no per-car
   * fuel at all.
   */
  carIdxEnergyRemaining: number[];
  /** Outstanding penalties per car. A count, not a kind. */
  carIdxPenalties: number[];
  /**
   * Which penalty each car is serving, as an LMU_PENALTY_CODE.
   *
   * Empty under iRacing, and empty under LMU whenever the sim's UI websocket
   * is not answering -- it is the only source that names a kind per car.
   * `lmuPenaltyKindFromCode` turns an entry into something to draw.
   */
  carIdxPenaltyKind: number[];
  /**
   * Each car's finish status, as an LMU_FINISH_STATUS. Empty under iRacing.
   * `lmuFinishStateFromCode` turns an entry into something to draw.
   */
  carIdxFinishStatus: number[];
  carIdxPitState: number[];
  /**
   * Seconds a time penalty will add, per car. 0 for a clean car and for the
   * two kinds served on track. Empty wherever `carIdxPenaltyKind` is.
   *
   * Not to be confused with `penaltySeconds` below, which is the player's own
   * pit-stop estimate and a different fact from a different source.
   */
  carIdxPenaltySeconds: number[];
  /**
   * Seconds the player's next stop spends serving penalties. Undefined until
   * the pit-stop estimate has been polled. Names the player's penalty when
   * combined with their count -- see types/lmu/penalty.ts.
   */
  penaltySeconds?: number;
  /** Points at which a drive-through is served. 0 when unknown. */
  trackLimitsPointsMax: number;
  carIdxP2PStatus: boolean[];
  carIdxP2PCount: number[];
  sessionUniqueId: number;
  sessionTime: number;
  sessionState: number;
  lastPitLap: (number | undefined)[];
  firstObservedLap: (number | undefined)[];
  previousCarTrackSurface: (number | undefined)[];
  /** Current calculated in-class position, indexed by CarIdx. */
  liveClassPosition: (number | undefined)[];
  finalRaceTiming?: (RaceFinishTiming | null)[];
  version: number;
}

export interface SectorTimingResultSnapshot {
  currentLapSectorTimes: readonly (number | null)[];
  previousLapSectorTimes: readonly (number | null)[];
  currentLapSectorUnclean: readonly boolean[];
  previousLapSectorUnclean: readonly boolean[];
  sessionBestSectorTimes: readonly (number | null)[];
  previousSessionBestSectorTimes: readonly (number | null)[];
}

export interface SectorTimingSnapshot {
  sectors: readonly Sector[];
  currentSectorIdx: number;
  sectorEntryTime: number;
  sectorEntryValid: boolean;
  /** Timing view which includes sectors completed after leaving the track. */
  inclusive: SectorTimingResultSnapshot;
  /** Timing view which ignores sectors completed after leaving the track. */
  clean: SectorTimingResultSnapshot;
  sessionNum: number | null;
  version: number;
}

export interface RelativeGapsSnapshot {
  /** Car currently centred by relative displays. */
  focusCarIdx: number | null;
  /** Signed wrapped track distance from the focus car, indexed by CarIdx. */
  relativePcts: readonly (number | null)[];
  /** Signed time delta from the focus car, indexed by CarIdx. */
  deltas: readonly (number | null)[];
  sessionNum: number | null;
  version: number;
}

export interface ReferenceLapsSnapshot {
  /** Session-only wet references, independent of dry best-lap promotion. */
  wetClassLaps?: readonly (readonly [number, ReferenceLap])[];
  bestLaps: readonly (readonly [number, ReferenceLap])[];
  persistedLaps: readonly (readonly [number, ReferenceLap])[];
  sessionNum: number | null;
  version: number;
}

export interface CarSpeedsSnapshot {
  /** Smoothed speed in km/h for each car index. */
  carSpeeds: readonly number[];
  sessionNum: number | null;
  version: number;
}

export interface LapTimesSnapshot {
  /** Median filtered pace for each car index. */
  lapTimes: readonly number[];
  /** At most the 100 most recent observed lap times per car index. */
  lapTimeHistory: readonly (readonly number[])[];
  /** Last 100 fully observed laps without pit-road running. Old sources may omit it. */
  cleanLapTimeHistory?: readonly (readonly number[])[];
  sessionNum: number | null;
  version: number;
}

export interface FuelProjectionEngineSnapshot {
  accumulatedRefuel: number;
  isLapDistPctReset: boolean;
  lapCrossingTime: number;
  lapStartFuel: number;
  lastLap: number;
  lastLapDistPct: number;
  lastSessionFlags: number;
  wasOnPitRoad: boolean;
  /** Virtual energy at the start of the current lap, percent. 0 = no VE car. */
  lapStartVirtualEnergy: number;
  /** Virtual energy topped up during the current lap, percent. */
  accumulatedEnergyRefill: number;
}

export interface FuelProjectionSnapshot {
  /** True for recorded tape sources; recorded laps must not touch live storage. */
  isReplay: boolean;
  fuelLevel: number;
  fuelLevelPct: number;
  currentLap: number;
  lapDistPct: number;
  currentLapUsage: number;
  projectedLapUsage: number;
  lastLapUsage: number;
  sessionLapsRemain: number;
  sessionTimeRemain: number;
  sessionTimeTotal: number;
  sessionFlags: number;
  sessionState: number;
  sessionNum: number;
  sessionLaps: number | string;
  calculatedTotalRaceLaps: number;
  estimatedLapsRemaining: number;
  hasValidRaceEstimate: boolean;
  isFixedLapRace: boolean;
  sessionType?: string;
  isOnTrack: boolean;
  trackId?: string | number;
  carName?: string;
  fuelTankCapacity?: number;
  completedLaps: readonly FuelLapData[];
  engine: FuelProjectionEngineSnapshot;
  /**
   * Virtual energy remaining, as a percent of the car's budget. Only set for
   * LMU cars whose shared-memory block exports it; undefined everywhere else.
   * A fuel-limited LMU car reports 0, so "> 0" is the energy-car test.
   */
  virtualEnergyPct?: number;
  /** The budget virtualEnergyPct counts down from (LMU REST, usually 100). */
  maxVirtualEnergy?: number;
  /** Setup fuel ratio in litres per percent of virtual energy (LMU garage). */
  fuelRatio?: number;
  /** Virtual energy used so far in the current lap, percent. */
  currentLapVirtualEnergyUsage?: number;
  /** Virtual energy used on the most recent completed lap, percent. */
  lastLapVirtualEnergyUsage?: number;
}

export type ChannelName = keyof ChannelPayloads;

export type ChannelDefinition =
  | {
      kind: 'snapshot';
      defaultRateHz: number;
      maxRateHz: number;
    }
  | {
      kind: 'event';
    };

export type ChannelRegistry = Readonly<Record<ChannelName, ChannelDefinition>>;

export const channelRegistry = {
  'pit-lane.reset': { kind: 'event' },
  'blind-spot.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 25,
    maxRateHz: 25,
  },
  'car-speeds.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 10,
    maxRateHz: 25,
  },
  'driver-controls.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 25,
    maxRateHz: 60,
  },
  'fuel.projection': {
    kind: 'snapshot',
    defaultRateHz: 5,
    maxRateHz: 25,
  },
  'pit-stop-estimate.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 10,
    maxRateHz: 10,
  },
  'lap-times.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 5,
    maxRateHz: 25,
  },
  'lap-log.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 25,
    maxRateHz: 25,
  },
  'car-dynamics.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 25,
    maxRateHz: 60,
  },
  'car-condition.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 5,
    maxRateHz: 5,
  },
  // Adjustments change when the driver turns a dial, not per frame, so this
  // publishes on change and is capped low deliberately.
  'car-systems.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 2,
    maxRateHz: 10,
  },
  // Publishes on version change, roughly 0.6 times a second in a 60-car field.
  // The rate cap only bounds the worst case; it is not a sampling rate.
  'lap-history.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 2,
    maxRateHz: 5,
  },
  'reference-laps.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 5,
    maxRateHz: 5,
  },
  'radar.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 25,
    maxRateHz: 25,
  },
  'radio.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 25,
    maxRateHz: 25,
  },
  'relative-gaps.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 5,
    maxRateHz: 25,
  },
  'sector-timing.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 10,
    maxRateHz: 25,
  },
  'session-timing.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 5,
    maxRateHz: 10,
  },
  'session-bar.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 5,
    maxRateHz: 10,
  },
  'pit-strategy.snapshot': { kind: 'snapshot', defaultRateHz: 1, maxRateHz: 2 },
  'standings.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 5,
    maxRateHz: 10,
  },
  'track-state.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 25,
    maxRateHz: 25,
  },
  'map-driver-status.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 5,
    maxRateHz: 5,
  },
  'lap-trace.sample': {
    kind: 'snapshot',
    defaultRateHz: 60,
    maxRateHz: 60,
  },
  'lap-trace.session-best': {
    kind: 'snapshot',
    defaultRateHz: 2,
    maxRateHz: 2,
  },
  'grid.playback': { kind: 'snapshot', defaultRateHz: 10, maxRateHz: 10 },
  // Publishes on change only: the sim switched camera group, camera or car.
  'camera.state': {
    kind: 'snapshot',
    defaultRateHz: 5,
    maxRateHz: 10,
  },
  'session.lifecycle': { kind: 'event' },
  'raceControl.incidents': { kind: 'event' },
  'replay.rebuild.incident': { kind: 'event' },
  'raceControl.sessionId': { kind: 'event' },
  // Publishes on change only: a replay is loaded, or its provenance resolves.
  'replay.context': {
    kind: 'snapshot',
    defaultRateHz: 1,
    maxRateHz: 1,
  },
  // Publishes when a chat message arrives or a source changes state; the cap
  // only bounds bursts, and the snapshot carries the whole buffer so a dropped
  // intermediate publish loses nothing.
  'streamchat.messages': {
    kind: 'snapshot',
    defaultRateHz: 5,
    maxRateHz: 10,
  },
  // Publishes when the Twitch channel's BTTV/7TV emote sets finish loading.
  'streamchat.emotes': {
    kind: 'snapshot',
    defaultRateHz: 1,
    maxRateHz: 2,
  },
  // Stints are minutes long; once a second is plenty for a lap count.
  'race-plan.progress': {
    kind: 'snapshot',
    defaultRateHz: 1,
    maxRateHz: 1,
  },
  // Publishes when a car enters, stops in, leaves or exits the pits; the cap
  // only bounds a burst of stops under a full-course caution.
  'pit-stops.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 1,
    maxRateHz: 2,
  },
  // Rebuild progress published at ~2 Hz; idle state has negligible traffic.
  'replay.rebuild': {
    kind: 'snapshot',
    defaultRateHz: 2,
    maxRateHz: 4,
  },
  // Publishes on visible change: a displayed second, state or flag change.
  // About once per second while a replay is active.
  'replay.timecode': {
    kind: 'snapshot',
    defaultRateHz: 2,
    maxRateHz: 4,
  },
  'tyre-history.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 2,
    maxRateHz: 2,
  },
} as const satisfies ChannelRegistry;

export function requestedChannelRate(
  channel: ChannelName,
  consumers: Iterable<{ readonly rateHz?: number }>
): number | undefined {
  const definition = channelRegistry[channel];
  const defaultRate =
    definition.kind === 'snapshot' ? definition.defaultRateHz : undefined;
  let highest: number | undefined;
  for (const consumer of consumers) {
    const rate = consumer.rateHz ?? defaultRate;
    if (rate !== undefined)
      highest = highest === undefined ? rate : Math.max(highest, rate);
  }
  return highest;
}

export interface ChannelBridge {
  subscribe<K extends ChannelName>(
    channel: K,
    callback: (payload: ChannelPayloads[K]) => void,
    requestedRateHz?: number
  ): () => void;
}
