import {
  GlobalFlags,
  SessionState,
  TrackLocation,
  type RacePlanConditions,
  type RacePlanMismatch,
  type RacePlanProgressSnapshot,
  type RacePlanProgressStatus,
  type RacePlanProjectedStint,
  type RacePlanStint,
  type RacePlanStop,
  type RacePlanStrategy,
  type RacePlanning,
  type Session,
  type SessionLifecycleEvent,
  type Telemetry,
} from '@irdashies/types';
import type {
  RacePlanHistoryRecord,
  RacePlanHistoryStint,
} from '../storage/racePlanHistory';
import type { TelemetryProcessor } from './TelemetryProcessor';
import {
  UNPLANNED_WINDOW_LAPS,
  rebaselinePlan,
  type RebaselineResult,
} from './racePlanRebaseline';

/** Litres the level must rise in the stall to count as a fuel stop. */
const FUEL_ADDED_MIN = 0.5;
/** Without visible fuel, a stall stop at least this long assumes a full tank. */
export const ASSUMED_FILL_MIN_STOP_SEC = 20;
/** Session info can lag the stall exit; changes this soon after belong to it. */
export const POST_STOP_GRACE_SEC = 60;
const MIN_MEASURED_LAPS = 3;
const MEASURED_WINDOW_LAPS = 5;
export const MAX_RACE_PLAN_STOPS = 64;
const MAX_STINTS = 64;
/** A jump in session time longer than this is a gap: stale stop state goes. */
const FRAME_GAP_SEC = 10;
/**
 * While the sim loads a race in progress, the driver, lap count and race clock
 * arrive in pieces. They are trusted once unchanged for this long.
 */
export const JOIN_SETTLE_SEC = 15;
/** The race clock correcting the elapsed time by more than this is a change. */
const CLOCK_CORRECTION_SEC = 2;
/** Share of a stint by which a stop may miss its planned lap when joining. */
const JOIN_STOP_WINDOW = 0.25;
/** More laps than this at the green means the race was already running. */
const MAX_LAPS_AT_GREEN = 1;
/** iRacing's SessionTimeRemain for a session with no time limit. */
const UNLIMITED_TIME_REMAIN = 604800;
const CAUTION_FLAGS =
  GlobalFlags.Caution | GlobalFlags.CautionWaving | GlobalFlags.Red;
const WET_COMPOUND = /wet|rain/i;

export interface RacePlanSelection {
  planning: RacePlanning;
  strategy: RacePlanStrategy;
}

export interface RacePlanHistoryPersistence {
  load(subSessionId: number): RacePlanHistoryRecord | null;
  save(record: RacePlanHistoryRecord): void;
}

export interface RacePlanProgressProcessorOptions {
  getPlan: () => RacePlanSelection | null;
  persistence?: RacePlanHistoryPersistence;
  /** Epoch milliseconds. */
  now?: () => number;
  sourceReplay?: boolean;
}

export const noRacePlanHistory: RacePlanHistoryPersistence = {
  load: () => null,
  save: () => undefined,
};

interface RaceState {
  sessionNum: number;
  greenSessionTime: number;
  raceStartMs: number;
  finished: boolean;
}

interface OpenStop {
  lap: number;
  entrySessionTime: number;
  entryElapsed: number;
  entryFuel: number | null;
  maxFuel: number | null;
  driverId: number | null;
  compound: number | null;
  unplanned: boolean;
  /** The current stint was estimated and may already be the one it starts. */
  maybeCounted: boolean;
  /** What was known on entry; null once the laps it relied on change. */
  entry: { driverId: number | null; maybeCounted: boolean } | null;
}

interface StopExit {
  sessionTime: number;
  newStint: boolean;
}

interface JoinState {
  /**
   * `green`: saw the start. `late`: joined a race in progress, so the stint is
   * an estimate. `resumed`: continues saved history.
   */
  kind: 'green' | 'late' | 'resumed';
  /** Session time of the last change; null before the first race frame. */
  since: number | null;
  driverId: number | null;
  /** The stint was last estimated with the car already in the stall. */
  estimatedInStall: boolean;
}

interface PlanPosition {
  planIndex: number;
  startLap: number;
}

interface LapState {
  startFuel: number | null;
  dirty: boolean;
}

const MISMATCHES: readonly RacePlanMismatch[][] = [
  [],
  ['team'],
  ['track'],
  ['team', 'track'],
];
const NO_STINTS: RacePlanProjectedStint[] = [];
const SNAPSHOT_KEYS: readonly (keyof RacePlanProgressSnapshot)[] = [
  'status',
  'planningId',
  'strategyId',
  'planUpdatedAt',
  'mismatches',
  'raceStartMs',
  'elapsedSec',
  'teamLaps',
  'driverId',
  'currentStintIndex',
  'lapsInStint',
  'boxLap',
  'lapsUntilBox',
  'fuelLevel',
  'fuelVisible',
  'fuelPerLap',
  'lapTimeSec',
  'conditions',
  'driftSec',
  'stints',
  'stops',
];

const numberAt = (
  frame: Telemetry,
  key: keyof Telemetry,
  index = 0
): number | null => {
  const value = frame[key]?.value?.[index];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
};

const flagAt = (frame: Telemetry, key: keyof Telemetry, index = 0) => {
  const value = frame[key]?.value?.[index];
  return value === true || value === 1;
};

const positiveIdOrNull = (value: unknown): number | null =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0
    ? value
    : null;

const round = (value: number, places: number): number => {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
};

const mean = (values: readonly number[]): number =>
  values.reduce((sum, value) => sum + value, 0) / values.length;

const median = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
};

const stopWindowLaps = (stint: RacePlanStint): number =>
  Math.round(stint.laps * JOIN_STOP_WINDOW);

/**
 * The plan stint the car is in, from the lap count. Near a planned stop the
 * driver decides whether the stop has happened. Counts from `from`, the last
 * known stint.
 */
const planPositionAt = (
  stints: readonly RacePlanStint[],
  teamLaps: number,
  driverId: number | null,
  from: PlanPosition = { planIndex: 0, startLap: 0 }
): PlanPosition => {
  let { planIndex, startLap } = from;
  for (; planIndex < stints.length - 1; planIndex += 1) {
    const endLap = startLap + stints[planIndex].laps;
    if (teamLaps < endLap) break;
    startLap = endLap;
  }
  const stint = stints[planIndex];
  if (!stint || driverId === null || stint.driverId === driverId) {
    return { planIndex, startLap };
  }
  const window = stopWindowLaps(stint);
  const previous =
    planIndex > from.planIndex ? stints[planIndex - 1] : undefined;
  if (previous?.driverId === driverId && teamLaps - startLap <= window) {
    return { planIndex: planIndex - 1, startLap: startLap - previous.laps };
  }
  if (
    stints[planIndex + 1]?.driverId === driverId &&
    startLap + stint.laps - teamLaps <= window
  ) {
    return { planIndex: planIndex + 1, startLap: teamLaps };
  }
  return { planIndex, startLap };
};

/**
 * When the stint began, given the laps done in it by `elapsed`. The lap count
 * sets the planned tank; its start is scaled to the observed race clock so a
 * different pace cannot put the start in the future.
 */
const joinedStintStartSec = (
  stint: RacePlanStint,
  laps: number,
  elapsed: number
): number => {
  const progress = Math.min(1, Math.max(0, laps / Math.max(1, stint.laps)));
  const plannedElapsed =
    stint.startSec + progress * (stint.endSec - stint.startSec);
  const startSec =
    plannedElapsed > 0
      ? Math.min(elapsed, (elapsed * stint.startSec) / plannedElapsed)
      : 0;
  return round(startSec, 1);
};

const planKeyOf = (plan: RacePlanSelection | null): string | null =>
  plan
    ? `${plan.planning.id}:${plan.strategy.id}:${plan.strategy.updatedAt}`
    : null;

/**
 * Tracks the team car against its race plan: race time, laps, stops, stint
 * boundaries and the measured fuel use and pace. A stint is one tank: a stall
 * stop that adds fuel, or a driver change, starts a new one. The rest of the
 * plan is rebuilt by `rebaselinePlan` on laps and events, not every tick.
 */
export class RacePlanProgressProcessor implements TelemetryProcessor<
  RacePlanProgressSnapshot,
  'race-plan.progress'
> {
  readonly channel = 'race-plan.progress';
  readonly tickRateHz = 1;

  private readonly getPlan: () => RacePlanSelection | null;
  private readonly persistence: RacePlanHistoryPersistence;
  private readonly now: () => number;
  private sourceReplay: boolean;
  /** A loaded replay file (`WeekendInfo.SimMode`), not live spectating. */
  private simReplay = false;

  private session?: Session;
  private teamCarIdx = -1;
  private driverId: number | null = null;
  /** The session info's driver; `driverId` follows it once it is trusted. */
  private reportedDriverId: number | null = null;
  private teamId: number | null = null;
  private trackId: number | null = null;
  private subSessionId: number | null = null;
  private tankCapacity: number | null = null;
  private compoundNames: string[] = [];
  private readonly sessionTypes = new Map<number, string>();

  private race: RaceState | null = null;
  private join: JoinState | null = null;
  private preGreenSessionNum: number | null = null;
  private stints: RacePlanHistoryStint[] = [];
  private stops: RacePlanStop[] = [];
  private openStop: OpenStop | null = null;
  private lastStopExit: StopExit | null = null;
  private lastTeamLaps: number | null = null;
  /** Team laps when the checkered flag fell; the race ends on the next one. */
  private checkeredLaps: number | null = null;
  private awaitingFinalLap = false;
  private lastDriverId: number | null = null;
  private lastCompound: number | null = null;
  private lastFuel: number | null = null;
  private lap: LapState = { startFuel: null, dirty: true };
  private conditions: RacePlanConditions = 'dry';
  private readonly fuelSamples: number[] = [];
  private readonly lapTimeSamples: number[] = [];
  private planKey: string | null = null;
  private result: RebaselineResult | null = null;
  private pendingEvent = true;
  private highWaterSessionNum: number | null = null;
  private highWaterSessionTime: number | null = null;
  private rewound = false;
  private lapsSessionNum: number | null = null;
  private teamLapsHigh = 0;
  private latest: RacePlanProgressSnapshot;

  constructor(options: RacePlanProgressProcessorOptions) {
    this.getPlan = options.getPlan;
    this.persistence = options.persistence ?? noRacePlanHistory;
    this.now = options.now ?? Date.now;
    this.sourceReplay = options.sourceReplay ?? false;
    this.latest = this.emptySnapshot(0);
  }

  init(session: Session): void {
    this.session = session;
    const driverInfo = session.DriverInfo;
    this.teamCarIdx = driverInfo?.DriverCarIdx ?? -1;
    const teamDriver = driverInfo?.Drivers?.find(
      (driver) => driver.CarIdx === this.teamCarIdx
    );
    this.reportedDriverId = positiveIdOrNull(teamDriver?.UserID);
    this.teamId =
      typeof teamDriver?.TeamID === 'number' ? teamDriver.TeamID : null;
    this.trackId = positiveIdOrNull(session.WeekendInfo?.TrackID);
    const maxFuel = driverInfo?.DriverCarFuelMaxLtr;
    const maxFuelPct = driverInfo?.DriverCarMaxFuelPct;
    this.tankCapacity =
      typeof maxFuel === 'number' && maxFuel > 0
        ? round(
            maxFuel *
              (typeof maxFuelPct === 'number' && maxFuelPct > 0
                ? maxFuelPct
                : 1),
            2
          )
        : null;
    this.compoundNames = [];
    for (const tire of driverInfo?.DriverTires ?? []) {
      if (Number.isInteger(tire?.TireIndex) && tire.TireIndex >= 0) {
        this.compoundNames[tire.TireIndex] = tire.TireCompoundType ?? '';
      }
    }
    this.sessionTypes.clear();
    for (const entry of session.SessionInfo?.Sessions ?? []) {
      this.sessionTypes.set(entry.SessionNum, entry.SessionType);
    }
    const subSessionId = positiveIdOrNull(session.WeekendInfo?.SubSessionID);
    const simReplay = session.WeekendInfo?.SimMode === 'replay';
    if (subSessionId !== this.subSessionId || simReplay !== this.simReplay) {
      this.subSessionId = subSessionId;
      this.simReplay = simReplay;
      this.resetRace();
      this.restore();
    }
  }

  onFrame(frame: Telemetry): void {
    const plan = this.getPlan();
    const planKey = planKeyOf(plan);
    if (planKey !== this.planKey) {
      this.planKey = planKey;
      this.pendingEvent = true;
      if (!plan) this.result = null;
    }
    // Not gated on IsReplayPlaying: a spectator in a live race reports it for
    // the whole race, and spectating teammates are the main audience.
    if (this.isReplay()) {
      this.publish({
        ...this.latest,
        ...this.planFields(plan),
        status: plan ? 'replay' : 'no-plan',
      });
      return;
    }

    if (this.join?.kind !== 'resumed') this.driverId = this.reportedDriverId;
    const sessionTime = numberAt(frame, 'SessionTime') ?? 0;
    const sessionNum = numberAt(frame, 'SessionNum') ?? 0;
    if (!this.advanceHighWater(sessionNum, sessionTime)) return;
    const sessionState = numberAt(frame, 'SessionState') ?? 0;
    const car = this.teamCarIdx;
    const hasCar = car >= 0;
    const isRace = hasCar && this.sessionTypes.get(sessionNum) === 'Race';
    if (isRace && this.race && this.race.sessionNum !== sessionNum) {
      this.resetRace();
    }
    const teamLaps = hasCar ? this.teamLapsOf(frame, car, sessionNum) : 0;
    const surface = hasCar
      ? (numberAt(frame, 'CarIdxTrackSurface', car) ?? TrackLocation.NotInWorld)
      : TrackLocation.NotInWorld;
    const compoundRaw = hasCar
      ? numberAt(frame, 'CarIdxTireCompound', car)
      : null;
    const compound =
      compoundRaw !== null && compoundRaw >= 0 ? compoundRaw : null;
    const fuelRaw = numberAt(frame, 'FuelLevel');
    const fuel = fuelRaw !== null && fuelRaw > 0 ? fuelRaw : null;

    let event = this.pendingEvent;
    this.pendingEvent = false;
    let lapCompleted = false;
    let persist = false;

    if (isRace) {
      if (
        sessionState > SessionState.Invalid &&
        sessionState < SessionState.Racing
      ) {
        this.preGreenSessionNum = sessionNum;
      } else if (!this.race && sessionState === SessionState.Racing) {
        this.goGreen(
          frame,
          sessionNum,
          sessionTime,
          teamLaps,
          surface === TrackLocation.InPitStall,
          fuel,
          plan
        );
        event = true;
        persist = true;
      }
    }

    if (
      this.join &&
      this.race?.sessionNum === sessionNum &&
      !this.race.finished
    ) {
      const joined = this.followJoin(
        this.join,
        this.race,
        frame,
        sessionTime,
        teamLaps,
        surface === TrackLocation.InPitStall,
        fuel,
        plan
      );
      event ||= joined.event;
      persist ||= joined.persist;
    }

    const race = this.race?.sessionNum === sessionNum ? this.race : null;
    const elapsed = race ? sessionTime - race.greenSessionTime : 0;

    if (race && plan && this.resolveProvisionalStint(plan.strategy)) {
      event = true;
      persist = true;
    }

    if (race && !race.finished) {
      if (sessionState >= SessionState.Checkered) {
        this.checkeredLaps ??= this.lastTeamLaps ?? teamLaps;
      }
      const crossed =
        this.checkeredLaps !== null && teamLaps > this.checkeredLaps;
      if (crossed || sessionState >= SessionState.CoolDown) {
        race.finished = true;
        if (this.join?.kind === 'resumed') {
          const lap = this.lastTeamLaps ?? teamLaps;
          this.settleResumed(plan, sessionTime, lap, elapsed);
          if (
            this.driverId !== null &&
            this.lastDriverId !== null &&
            this.driverId !== this.lastDriverId
          ) {
            this.driverChanged(this.driverId, sessionTime, elapsed, lap);
          }
        }
        this.join = null;
        this.awaitingFinalLap = !crossed;
        this.openStop = null;
        this.lastTeamLaps = teamLaps;
        this.closeCurrentStint(teamLaps, elapsed);
        lapCompleted = crossed;
        event = true;
        persist = true;
      } else {
        const tracked = this.trackRacing(
          frame,
          sessionTime,
          elapsed,
          teamLaps,
          surface,
          compound,
          fuel
        );
        event ||= tracked.event;
        persist ||= tracked.persist;
        lapCompleted = tracked.lapCompleted;
      }
    } else if (
      race?.finished &&
      this.awaitingFinalLap &&
      teamLaps > (this.lastTeamLaps ?? teamLaps)
    ) {
      // Finished at cool-down before crossing: the next lap is the last one.
      this.awaitingFinalLap = false;
      this.lastTeamLaps = teamLaps;
      const last = this.stints.at(-1);
      if (last) {
        last.endLap = teamLaps;
        last.endSec = elapsed;
      }
      lapCompleted = true;
      persist = true;
    }

    const conditions = this.conditionsOf(compound, frame);
    if (conditions !== this.conditions) {
      this.conditions = conditions;
      this.resetMeasurements();
      event = true;
    }
    this.lastFuel = fuel;

    if (persist && this.join?.kind !== 'late') this.persist();

    const remain = numberAt(frame, 'SessionTimeRemain');
    const remainingSec = race?.finished
      ? 0
      : race && remain !== null && remain >= 0 && remain < UNLIMITED_TIME_REMAIN
        ? remain
        : null;
    const planElapsed = plan
      ? race
        ? elapsed
        : (this.now() - plan.strategy.raceStartMs) / 1000
      : 0;

    if (plan && (event || lapCompleted || !this.result)) {
      this.result = rebaselinePlan({
        strategy: plan.strategy,
        actual: race ? this.stints.map((stint) => ({ ...stint })) : [],
        teamLaps: race ? teamLaps : 0,
        elapsedSec: Math.max(0, planElapsed),
        remainingSec,
        fuelLevel: fuel,
        tankCapacity: this.tankCapacity,
        fuelPerLap: this.fuelPerLap(),
        lapTimeSec: this.lapTimeSec(),
        conditions: this.conditions,
      });
    }

    this.publish(
      this.buildSnapshot(plan, race, planElapsed, teamLaps, fuel, this.result)
    );
  }

  onLifecycle(event: SessionLifecycleEvent): void {
    if (event.type === 'enter') {
      this.sourceReplay = event.replay;
      this.subSessionId = null;
      this.resetRace();
      if (this.session) this.init(this.session);
      this.publish(this.emptySnapshot(this.latest.version));
      return;
    }
    if (event.type === 'sessionNumChange') {
      this.dropStaleState();
      this.lastTeamLaps = null;
      this.preGreenSessionNum = null;
      return;
    }
    this.session = undefined;
    this.teamCarIdx = -1;
    this.subSessionId = null;
    this.sessionTypes.clear();
    this.resetRace();
    this.publish(this.emptySnapshot(this.latest.version));
  }

  snapshot(): RacePlanProgressSnapshot {
    return this.latest;
  }

  private goGreen(
    frame: Telemetry,
    sessionNum: number,
    sessionTime: number,
    teamLaps: number,
    inStall: boolean,
    fuel: number | null,
    plan: RacePlanSelection | null
  ): void {
    // A loading sim can report a race in progress as not yet started.
    const sawStart =
      this.preGreenSessionNum === sessionNum && teamLaps <= MAX_LAPS_AT_GREEN;
    this.join = {
      kind: sawStart ? 'green' : 'late',
      since: sessionTime,
      driverId: this.driverId,
      estimatedInStall: inStall,
    };
    const elapsed = sawStart ? 0 : (this.elapsedBeforeJoin(frame) ?? 0);
    this.race = {
      sessionNum,
      greenSessionTime: sessionTime - elapsed,
      raceStartMs: Math.round(this.now() - elapsed * 1000),
      finished: false,
    };
    this.stops = [];
    this.startFirstStint(
      teamLaps,
      fuel,
      sawStart
        ? { startLap: teamLaps, startSec: 0, planIndex: 0 }
        : this.inferJoinedStint(
            plan?.strategy,
            teamLaps,
            elapsed,
            this.driverId
          )
    );
  }

  private startFirstStint(
    teamLaps: number,
    fuel: number | null,
    stint: Pick<
      RacePlanHistoryStint,
      'startLap' | 'startSec' | 'planIndex' | 'provisional'
    >
  ): void {
    this.stints = [
      {
        driverId: this.driverId,
        ...stint,
        endLap: null,
        endSec: null,
        fueled: true,
      },
    ];
    this.lastTeamLaps = teamLaps;
    this.lastDriverId = this.driverId;
    if (this.openStop) {
      const { entry, lap } = this.openStop;
      this.openStop.driverId = this.driverId;
      this.openStop.unplanned = this.isExtraStop(lap);
      this.openStop.maybeCounted =
        entry?.driverId === this.driverId && stint.startLap < lap
          ? entry.maybeCounted
          : true;
    }
    // The start lap is not a clean lap.
    this.lap = { startFuel: fuel, dirty: true };
  }

  /** Moves the race start, and every time measured from it. */
  private moveRaceStart(
    race: RaceState,
    sessionTime: number,
    elapsed: number,
    strategy: RacePlanStrategy | undefined
  ): void {
    const shift = elapsed - (sessionTime - race.greenSessionTime);
    const moved = (seconds: number) => round(seconds + shift, 1);
    race.greenSessionTime -= shift;
    race.raceStartMs = Math.round(this.now() - elapsed * 1000);
    for (const stint of this.stints) {
      stint.startSec = moved(stint.startSec);
      if (stint.endSec !== null) stint.endSec = moved(stint.endSec);
    }
    this.stops = this.stops.map((stop) => ({
      ...stop,
      elapsedSec: moved(stop.elapsedSec),
    }));
    if (this.openStop) this.openStop.entryElapsed += shift;
    const first = this.stints[0];
    const planned = strategy?.stints[first.planIndex];
    if (
      planned &&
      !first.provisional &&
      first.endLap !== null &&
      first.endSec !== null
    ) {
      first.startSec = joinedStintStartSec(
        planned,
        first.endLap - first.startLap,
        first.endSec
      );
    }
  }

  /**
   * Corrects the start while the sim is still loading the race, so values that
   * arrive late are not taken for driver swaps or a fresh start.
   */
  private followJoin(
    join: JoinState,
    race: RaceState,
    frame: Telemetry,
    sessionTime: number,
    teamLaps: number,
    inStall: boolean,
    fuel: number | null,
    plan: RacePlanSelection | null
  ): { event: boolean; persist: boolean } {
    const lapsJumped =
      this.lastTeamLaps !== null && teamLaps - this.lastTeamLaps > 1;
    const driverChanged = this.reportedDriverId !== join.driverId;
    join.driverId = this.reportedDriverId;
    if (join.kind === 'green' && lapsJumped) join.kind = 'late';
    const clock = this.elapsedBeforeJoin(frame);
    const clockCorrected =
      join.kind === 'late' &&
      clock !== null &&
      Math.abs(clock - (sessionTime - race.greenSessionTime)) >
        CLOCK_CORRECTION_SEC;
    const changed = lapsJumped || driverChanged || clockCorrected;
    if (lapsJumped && this.openStop) {
      this.openStop.lap = teamLaps;
      this.openStop.unplanned = this.isExtraStop(teamLaps);
      this.openStop.entry = null;
    }
    const lapsKnown =
      (numberAt(frame, 'CarIdxLapCompleted', this.teamCarIdx) ?? -1) >= 0;

    if (changed && join.kind === 'late') {
      if (clock !== null && clockCorrected) {
        this.moveRaceStart(race, sessionTime, clock, plan?.strategy);
      }
      if (lapsJumped) this.stops = [];
      // Once a stop has started a new stint, a driver change belongs to it.
      if (lapsJumped || this.stints.length === 1) {
        join.estimatedInStall = inStall;
        this.startFirstStint(
          teamLaps,
          fuel,
          this.inferJoinedStint(
            plan?.strategy,
            teamLaps,
            sessionTime - race.greenSessionTime,
            this.driverId
          )
        );
      }
    } else if (driverChanged && join.kind === 'green') {
      this.stints[0].driverId = this.driverId;
      this.lastDriverId = this.driverId;
    }
    if (changed || !lapsKnown || join.since === null) join.since = sessionTime;
    if (sessionTime - join.since < JOIN_SETTLE_SEC) {
      return { event: changed, persist: false };
    }

    if (join.kind !== 'resumed') {
      this.join = null;
      return { event: changed, persist: true };
    }
    const caughtUp = this.settleResumed(
      plan,
      sessionTime,
      teamLaps,
      sessionTime - race.greenSessionTime
    );
    return { event: caughtUp, persist: caughtUp };
  }

  /** Trusts the reported driver and adds the stint of a missed stop. */
  private settleResumed(
    plan: RacePlanSelection | null,
    sessionTime: number,
    teamLaps: number,
    elapsed: number
  ): boolean {
    this.join = null;
    this.driverId = this.reportedDriverId;
    return (
      plan !== null &&
      this.catchUpStints(plan.strategy, sessionTime, teamLaps, elapsed)
    );
  }

  /**
   * Moves resumed history on to the stint the car is in now, when stops were
   * missed while away. Stops that were not seen are not made up: after more
   * than one, only the current stint is kept.
   */
  private catchUpStints(
    strategy: RacePlanStrategy,
    sessionTime: number,
    teamLaps: number,
    elapsed: number
  ): boolean {
    const current = this.stints.at(-1);
    const planned = current && strategy.stints[current.planIndex];
    if (!planned || current.endLap !== null || current.provisional) {
      return false;
    }
    const sameDriver =
      this.driverId === null ||
      current.driverId === null ||
      this.driverId === current.driverId;
    const overrun = teamLaps - (current.startLap + planned.laps);
    if (sameDriver && overrun <= UNPLANNED_WINDOW_LAPS) return false;
    const position = planPositionAt(
      strategy.stints,
      teamLaps,
      this.driverId,
      current
    );
    const missed = position.planIndex - current.planIndex;
    if (missed <= 0) return false;
    const progress =
      (position.startLap - current.startLap) /
      Math.max(1, teamLaps - current.startLap);
    const startSec = Math.min(
      current.startSec + progress * (elapsed - current.startSec),
      this.openStop?.entryElapsed ?? elapsed
    );
    this.startStint(
      position.startLap,
      startSec,
      startSec,
      this.driverId,
      position.planIndex,
      true
    );
    if (missed > 1) this.stints = this.stints.slice(-1);
    this.resetMeasurements();
    this.lastDriverId = this.driverId;
    const nearSwap =
      teamLaps - position.startLap <=
      stopWindowLaps(strategy.stints[position.planIndex]);
    if (this.openStop) {
      this.openStop.unplanned = this.isExtraStop(this.openStop.lap);
      this.openStop.maybeCounted = nearSwap;
      if (!nearSwap) this.openStop.driverId = this.driverId;
    } else if (nearSwap && !sameDriver && this.recentStop(sessionTime)) {
      this.markLastStop({ driverChanged: true });
    }
    return true;
  }

  /** Estimates only the current stint; earlier stops were not observed. */
  private inferJoinedStint(
    strategy: RacePlanStrategy | undefined,
    teamLaps: number,
    elapsed: number,
    driverId: number | null
  ): Pick<
    RacePlanHistoryStint,
    'startLap' | 'startSec' | 'planIndex' | 'provisional'
  > {
    const stints = strategy?.stints ?? [];
    const { planIndex, startLap } = planPositionAt(stints, teamLaps, driverId);
    const stint = stints[planIndex];
    if (!stint) {
      return {
        startLap: teamLaps,
        startSec: elapsed,
        planIndex: 0,
        provisional: true,
      };
    }

    const startSec = joinedStintStartSec(stint, teamLaps - startLap, elapsed);
    return { startLap, startSec, planIndex };
  }

  private resolveProvisionalStint(strategy: RacePlanStrategy): boolean {
    const first = this.stints[0];
    if (!first?.provisional || strategy.stints.length === 0) return false;
    // Infer from the original join, preserving any stops observed since then.
    const inferred = this.inferJoinedStint(
      strategy,
      first.startLap,
      first.startSec,
      first.driverId
    );
    const offset = inferred.planIndex - first.planIndex;
    for (const stint of this.stints) stint.planIndex += offset;
    first.startLap = inferred.startLap;
    first.startSec = inferred.startSec;
    delete first.provisional;
    return true;
  }

  /**
   * Joined after the green: the race clock is the best guess of elapsed. Null
   * when the clock is not running or not loaded.
   */
  private elapsedBeforeJoin(frame: Telemetry): number | null {
    const total = numberAt(frame, 'SessionTimeTotal');
    const remain = numberAt(frame, 'SessionTimeRemain');
    if (
      total === null ||
      remain === null ||
      remain < 0 ||
      remain >= UNLIMITED_TIME_REMAIN ||
      total < remain
    )
      return null;
    return total - remain;
  }

  private isReplay(): boolean {
    return this.sourceReplay || this.simReplay;
  }

  /**
   * Skips frames at or behind the latest session time seen in this session, so
   * a spectator rewinding the replay does not record stops or laps twice.
   * Returns false for a frame to skip.
   */
  private advanceHighWater(sessionNum: number, sessionTime: number): boolean {
    if (sessionNum !== this.highWaterSessionNum) {
      this.highWaterSessionNum = sessionNum;
      this.highWaterSessionTime = null;
      this.rewound = false;
    }
    const high = this.highWaterSessionTime;
    if (high !== null && sessionTime <= high) {
      // An equal time is a paused sim, not a rewind.
      if (sessionTime < high) this.rewound = true;
      return false;
    }
    if (this.rewound || (high !== null && sessionTime - high > FRAME_GAP_SEC)) {
      this.rewound = false;
      this.dropStaleState();
    }
    this.highWaterSessionTime = sessionTime;
    return true;
  }

  /** After a gap, a rewind or a session change, nothing in flight is trusted. */
  private dropStaleState(): void {
    this.openStop = null;
    this.lastStopExit = null;
    this.lastFuel = null;
    this.lap = { startFuel: null, dirty: true };
    this.lastDriverId = this.stints.at(-1)?.driverId ?? null;
    this.preGreenSessionNum = null;
    this.pendingEvent = true;
  }

  /**
   * Laps completed by the team car. A negative count (not in the world) is
   * unknown, and the count never goes back within a session.
   */
  private teamLapsOf(frame: Telemetry, car: number, sessionNum: number) {
    if (sessionNum !== this.lapsSessionNum) {
      this.lapsSessionNum = sessionNum;
      this.teamLapsHigh = this.lapFloor();
    }
    const laps = numberAt(frame, 'CarIdxLapCompleted', car);
    if (laps !== null && laps > this.teamLapsHigh) this.teamLapsHigh = laps;
    return this.teamLapsHigh;
  }

  private lapFloor(): number {
    const last = this.stints.at(-1);
    return last ? (last.endLap ?? last.startLap) : 0;
  }

  private trackRacing(
    frame: Telemetry,
    sessionTime: number,
    elapsed: number,
    teamLaps: number,
    surface: number,
    compound: number | null,
    fuel: number | null
  ): { event: boolean; persist: boolean; lapCompleted: boolean } {
    let event = false;
    let persist = false;
    let lapCompleted = false;
    const inStall = surface === TrackLocation.InPitStall;
    const driverId = this.driverId;
    if (
      driverId !== null &&
      this.lastDriverId !== null &&
      driverId !== this.lastDriverId
    ) {
      this.resetMeasurements();
      event = true;
    }

    if (this.openStop) {
      if (inStall || surface === TrackLocation.NotInWorld) {
        if (fuel !== null) {
          this.openStop.maxFuel = Math.max(this.openStop.maxFuel ?? fuel, fuel);
        }
      } else {
        this.closeStop(this.openStop, sessionTime, elapsed, compound, fuel);
        this.openStop = null;
        event = true;
        persist = true;
      }
    } else if (inStall) {
      this.openStop = this.startStop(
        sessionTime,
        elapsed,
        teamLaps,
        compound,
        fuel
      );
    }

    const current = this.stints.at(-1);
    if (driverId !== null && driverId !== this.lastDriverId) {
      if (current && current.driverId === null && this.lastDriverId === null) {
        current.driverId = driverId;
        persist = true;
      } else if (!this.openStop) {
        this.driverChanged(driverId, sessionTime, elapsed, teamLaps);
        event = true;
        persist = true;
      }
      this.lastDriverId = driverId;
    }

    if (compound !== null && compound !== this.lastCompound) {
      if (this.lastCompound !== null) {
        this.resetMeasurements();
        event = true;
        if (!this.openStop && this.recentStop(sessionTime)) {
          persist = this.markLastStop({ compoundChanged: true }) || persist;
        }
      }
      this.lastCompound = compound;
    }

    if (this.lastTeamLaps === null || teamLaps < this.lastTeamLaps) {
      this.lastTeamLaps = teamLaps;
      this.lap = { startFuel: fuel, dirty: true };
    } else if (teamLaps > this.lastTeamLaps) {
      if (teamLaps - this.lastTeamLaps === 1 && !this.lap.dirty) {
        this.measureLap(frame, fuel);
      }
      this.lastTeamLaps = teamLaps;
      this.lap = { startFuel: fuel, dirty: false };
      lapCompleted = true;
    }
    const flags = numberAt(frame, 'SessionFlags') ?? 0;
    if (
      inStall ||
      flagAt(frame, 'CarIdxOnPitRoad', this.teamCarIdx) ||
      (flags & CAUTION_FLAGS) !== 0 ||
      surface === TrackLocation.NotInWorld
    ) {
      this.lap.dirty = true;
    }
    return { event, persist, lapCompleted };
  }

  private startStop(
    sessionTime: number,
    elapsed: number,
    teamLaps: number,
    compound: number | null,
    fuel: number | null
  ): OpenStop {
    // Refuelling may already have begun by the first sample in the stall.
    const entryFuel =
      fuel !== null && this.lastFuel !== null
        ? Math.min(fuel, this.lastFuel)
        : fuel;
    const join = this.join;
    const driverId = this.lastDriverId ?? this.driverId;
    const maybeCounted =
      join?.kind === 'late' &&
      this.stints.length === 1 &&
      (join.estimatedInStall || !this.driverFixesStint());
    return {
      lap: teamLaps,
      entrySessionTime: sessionTime,
      entryElapsed: elapsed,
      entryFuel,
      maxFuel: fuel,
      driverId,
      compound,
      unplanned:
        join?.kind === 'late'
          ? this.isExtraStop(teamLaps)
          : this.isUnplanned(teamLaps),
      maybeCounted,
      entry: { driverId, maybeCounted },
    };
  }

  /** No box call left means the stint runs to the flag: any stop is extra. */
  private isUnplanned(teamLaps: number): boolean {
    if (this.result === null) return false;
    const { boxLap } = this.result;
    return boxLap === null || boxLap - (teamLaps + 1) > UNPLANNED_WINDOW_LAPS;
  }

  /** As `isUnplanned`, from the plan alone: the box call may not be ready. */
  private isExtraStop(teamLaps: number): boolean {
    const current = this.stints.at(-1);
    const stints = this.getPlan()?.strategy.stints;
    const planned = current && stints?.[current.planIndex];
    if (!planned) return false;
    return (
      current.planIndex === stints.length - 1 ||
      current.startLap + planned.laps - (teamLaps + 1) > UNPLANNED_WINDOW_LAPS
    );
  }

  private closeStop(
    open: OpenStop,
    sessionTime: number,
    elapsed: number,
    compound: number | null,
    fuel: number | null
  ): void {
    const duration = sessionTime - open.entrySessionTime;
    const maxFuel =
      fuel !== null && open.maxFuel !== null
        ? Math.max(open.maxFuel, fuel)
        : open.maxFuel;
    let fuelAdded: number | null = null;
    let fuelAssumed = false;
    if (open.entryFuel !== null && maxFuel !== null) {
      fuelAdded = round(Math.max(0, maxFuel - open.entryFuel), 2);
    } else if (duration >= ASSUMED_FILL_MIN_STOP_SEC) {
      fuelAssumed = true;
    }
    const driverChanged =
      this.driverId !== null &&
      open.driverId !== null &&
      this.driverId !== open.driverId;
    const compoundChanged =
      compound !== null && open.compound !== null && compound !== open.compound;
    this.pushStop({
      lap: open.lap,
      elapsedSec: round(open.entryElapsed, 1),
      durationSec: round(duration, 1),
      fuelAdded,
      fuelAssumed,
      driverChanged,
      compoundChanged,
      unplanned: open.unplanned,
    });
    const fueled = fuelAssumed || (fuelAdded ?? 0) >= FUEL_ADDED_MIN;
    const newStint = fueled || driverChanged;
    if (newStint && this.alreadyCounted(open)) {
      const current = this.stints[this.stints.length - 1];
      const previous = this.stints.at(-2);
      if (previous) {
        previous.endLap = open.lap;
        previous.endSec = round(open.entryElapsed, 1);
      }
      current.driverId = this.driverId;
      current.startLap = open.lap;
      current.startSec = round(elapsed, 1);
    } else if (newStint) {
      // An unplanned fuel stop by the same driver splits the plan stint.
      const nextSlot = driverChanged || !open.unplanned;
      this.startStint(
        open.lap,
        open.entryElapsed,
        elapsed,
        this.driverId,
        this.planIndex() + (nextSlot ? 1 : 0),
        fueled
      );
    }
    this.lastStopExit = { sessionTime, newStint };
    this.lastDriverId = this.driverId ?? this.lastDriverId;
    this.lap.dirty = true;
  }

  /**
   * The driver is due in for the current stint and was not for the one before,
   * so the stop that starts it has been made.
   */
  private driverFixesStint(): boolean {
    const current = this.stints.at(-1);
    const stints = this.getPlan()?.strategy.stints;
    if (!current || !stints || current.driverId === null) return false;
    return (
      stints[current.planIndex]?.driverId === current.driverId &&
      stints[current.planIndex - 1]?.driverId !== current.driverId
    );
  }

  /** The current stint is the one this stop starts, not the one it ends. */
  private alreadyCounted(open: OpenStop): boolean {
    const current = this.stints.at(-1);
    if (!open.maybeCounted || !current || current.planIndex === 0) return false;
    const sameDriver = current.driverId === this.driverId;
    const fixed = this.driverFixesStint();
    if (fixed && !sameDriver) return false;
    const planned = this.getPlan()?.strategy.stints[current.planIndex]?.laps;
    const window = fixed && planned ? planned / 2 : UNPLANNED_WINDOW_LAPS;
    return open.lap - current.startLap <= window;
  }

  private driverChanged(
    driverId: number,
    sessionTime: number,
    elapsed: number,
    teamLaps: number
  ): void {
    const exit = this.recentStop(sessionTime) ? this.lastStopExit : null;
    const stop = this.stops.at(-1);
    if (!exit || !stop) {
      this.startStint(
        teamLaps,
        elapsed,
        elapsed,
        driverId,
        this.planIndex() + 1,
        false
      );
      return;
    }
    this.markLastStop({ driverChanged: true });
    const current = this.stints.at(-1);
    if (exit.newStint && current) {
      // The stop's stint is a new driver's, so it takes the next plan slot.
      current.driverId = driverId;
      const previous = this.stints.at(-2);
      if (previous) current.planIndex = previous.planIndex + 1;
      return;
    }
    // The swap is part of the stop: the new stint starts at its exit.
    this.startStint(
      stop.lap,
      stop.elapsedSec,
      stop.elapsedSec + stop.durationSec,
      driverId,
      this.planIndex() + 1,
      false
    );
    exit.newStint = true;
  }

  private recentStop(sessionTime: number): boolean {
    return (
      this.lastStopExit !== null &&
      sessionTime - this.lastStopExit.sessionTime <= POST_STOP_GRACE_SEC
    );
  }

  /** Returns true when the last stop changed. */
  private markLastStop(
    change: Partial<Pick<RacePlanStop, 'driverChanged' | 'compoundChanged'>>
  ): boolean {
    const last = this.stops.at(-1);
    if (!last) return false;
    const next = { ...last, ...change };
    if (
      next.driverChanged === last.driverChanged &&
      next.compoundChanged === last.compoundChanged
    )
      return false;
    this.stops = [...this.stops.slice(0, -1), next];
    return true;
  }

  private pushStop(stop: RacePlanStop): void {
    this.stops = [...this.stops, stop].slice(-MAX_RACE_PLAN_STOPS);
  }

  private planIndex(): number {
    return this.stints.at(-1)?.planIndex ?? 0;
  }

  private startStint(
    lap: number,
    endSec: number,
    startSec: number,
    driverId: number | null,
    planIndex: number,
    fueled: boolean
  ): void {
    this.closeCurrentStint(lap, endSec);
    this.stints.push({
      driverId,
      startLap: lap,
      startSec: round(startSec, 1),
      endLap: null,
      endSec: null,
      planIndex,
      fueled,
    });
    if (this.stints.length > MAX_STINTS) this.stints.shift();
  }

  private closeCurrentStint(lap: number, endSec: number): void {
    const current = this.stints.at(-1);
    if (current && current.endLap === null) {
      current.endLap = lap;
      current.endSec = round(endSec, 1);
    }
  }

  private measureLap(frame: Telemetry, fuel: number | null): void {
    const lapTime = numberAt(frame, 'CarIdxLastLapTime', this.teamCarIdx);
    if (lapTime !== null && lapTime > 0) {
      this.lapTimeSamples.push(lapTime);
      if (this.lapTimeSamples.length > MEASURED_WINDOW_LAPS) {
        this.lapTimeSamples.shift();
      }
    }
    const used =
      fuel !== null && this.lap.startFuel !== null
        ? this.lap.startFuel - fuel
        : null;
    if (used !== null && used > 0) {
      this.fuelSamples.push(used);
      if (this.fuelSamples.length > MEASURED_WINDOW_LAPS) {
        this.fuelSamples.shift();
      }
    }
  }

  private resetMeasurements(): void {
    this.fuelSamples.length = 0;
    this.lapTimeSamples.length = 0;
    this.lap.dirty = true;
  }

  private fuelPerLap(): number | null {
    return this.fuelSamples.length >= MIN_MEASURED_LAPS
      ? round(mean(this.fuelSamples), 3)
      : null;
  }

  /** Median, so one slow lap (traffic, a spin) does not skew the pace. */
  private lapTimeSec(): number | null {
    return this.lapTimeSamples.length >= MIN_MEASURED_LAPS
      ? round(median(this.lapTimeSamples), 3)
      : null;
  }

  private conditionsOf(
    compound: number | null,
    frame: Telemetry
  ): RacePlanConditions {
    const name = compound !== null ? this.compoundNames[compound] : undefined;
    if (name) return WET_COMPOUND.test(name) ? 'wet' : 'dry';
    return flagAt(frame, 'WeatherDeclaredWet') ? 'wet' : 'dry';
  }

  private restore(): void {
    if (this.subSessionId === null || this.isReplay()) return;
    const record = this.persistence.load(this.subSessionId);
    if (!record || record.stints.length === 0) return;
    this.race = {
      sessionNum: record.sessionNum,
      greenSessionTime: record.greenSessionTime,
      raceStartMs: record.raceStartMs,
      finished: record.finished,
    };
    this.stints = record.stints.map((stint) => ({ ...stint }));
    this.stops = record.stops.slice(-MAX_RACE_PLAN_STOPS);
    this.lastDriverId = this.stints.at(-1)?.driverId ?? null;
    if (!record.finished) {
      this.driverId = this.lastDriverId;
      this.join = {
        kind: 'resumed',
        since: null,
        driverId: this.reportedDriverId,
        estimatedInStall: false,
      };
    }
    this.pendingEvent = true;
  }

  private persist(): void {
    if (this.subSessionId === null || !this.race || this.isReplay()) return;
    this.persistence.save({
      subSessionId: this.subSessionId,
      sessionNum: this.race.sessionNum,
      greenSessionTime: this.race.greenSessionTime,
      raceStartMs: this.race.raceStartMs,
      finished: this.race.finished,
      stints: this.stints.map((stint) => ({ ...stint })),
      stops: this.stops,
    });
  }

  private resetRace(): void {
    this.race = null;
    this.join = null;
    this.preGreenSessionNum = null;
    this.stints = [];
    this.stops = [];
    this.openStop = null;
    this.lastStopExit = null;
    this.lastTeamLaps = null;
    this.checkeredLaps = null;
    this.awaitingFinalLap = false;
    this.lastDriverId = null;
    this.lastCompound = null;
    this.lastFuel = null;
    this.lap = { startFuel: null, dirty: true };
    this.conditions = 'dry';
    this.fuelSamples.length = 0;
    this.lapTimeSamples.length = 0;
    this.result = null;
    this.pendingEvent = true;
    this.lapsSessionNum = null;
    this.teamLapsHigh = 0;
    this.highWaterSessionNum = null;
    this.highWaterSessionTime = null;
    this.rewound = false;
  }

  private planFields(
    plan: RacePlanSelection | null
  ): Pick<
    RacePlanProgressSnapshot,
    'planningId' | 'strategyId' | 'planUpdatedAt' | 'mismatches'
  > {
    if (!plan) {
      return {
        planningId: null,
        strategyId: null,
        planUpdatedAt: null,
        mismatches: MISMATCHES[0],
      };
    }
    const { teamId, trackId } = plan.planning;
    const team =
      teamId !== null && this.teamId !== null && this.teamId !== teamId;
    const track =
      trackId !== null && this.trackId !== null && this.trackId !== trackId;
    return {
      planningId: plan.planning.id,
      strategyId: plan.strategy.id,
      planUpdatedAt: plan.strategy.updatedAt,
      mismatches: MISMATCHES[(team ? 1 : 0) + (track ? 2 : 0)],
    };
  }

  private buildSnapshot(
    plan: RacePlanSelection | null,
    race: RaceState | null,
    elapsed: number,
    teamLaps: number,
    fuel: number | null,
    result: RebaselineResult | null
  ): RacePlanProgressSnapshot {
    const status: RacePlanProgressStatus = !plan
      ? 'no-plan'
      : !race
        ? 'waiting'
        : race.finished
          ? 'finished'
          : 'racing';
    const current = race ? this.stints.at(-1) : undefined;
    const currentIndex = race
      ? (result?.stints.findIndex((stint) => stint.status === 'current') ?? -1)
      : -1;
    const boxLap = race ? (result?.boxLap ?? null) : null;
    return {
      status,
      ...this.planFields(plan),
      raceStartMs: plan
        ? race
          ? race.raceStartMs
          : plan.strategy.raceStartMs
        : null,
      elapsedSec: round(elapsed, 1),
      teamLaps: race ? teamLaps : 0,
      driverId: this.driverId,
      currentStintIndex: currentIndex >= 0 ? currentIndex : null,
      lapsInStint: current
        ? Math.max(0, (current.endLap ?? teamLaps) - current.startLap)
        : 0,
      boxLap,
      lapsUntilBox:
        boxLap !== null ? Math.max(0, boxLap - (teamLaps + 1)) : null,
      fuelLevel: fuel !== null ? round(fuel, 2) : null,
      fuelVisible: fuel !== null,
      fuelPerLap: this.fuelPerLap(),
      lapTimeSec: this.lapTimeSec(),
      conditions: this.conditions,
      driftSec: race ? (result?.driftSec ?? null) : null,
      stints: plan ? (result?.stints ?? NO_STINTS) : NO_STINTS,
      stops: this.stops,
      version: this.latest.version,
    };
  }

  /** Replaces the snapshot, bumping the version, only when it changed. */
  private publish(next: RacePlanProgressSnapshot): void {
    const changed = SNAPSHOT_KEYS.some((key) => next[key] !== this.latest[key]);
    if (!changed) return;
    this.latest = { ...next, version: this.latest.version + 1 };
  }

  private emptySnapshot(version: number): RacePlanProgressSnapshot {
    return {
      status: 'no-plan',
      planningId: null,
      strategyId: null,
      planUpdatedAt: null,
      mismatches: MISMATCHES[0],
      raceStartMs: null,
      elapsedSec: 0,
      teamLaps: 0,
      driverId: null,
      currentStintIndex: null,
      lapsInStint: 0,
      boxLap: null,
      lapsUntilBox: null,
      fuelLevel: null,
      fuelVisible: false,
      fuelPerLap: null,
      lapTimeSec: null,
      conditions: 'dry',
      driftSec: null,
      stints: NO_STINTS,
      stops: this.stops,
      version,
    };
  }
}
