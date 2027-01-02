import type {
  Driver,
  Session,
  SessionBarSnapshot,
  SessionLifecycleEvent,
  Telemetry,
} from '@irdashies/types';
import { calculateStrengthOfField } from '../../types/strengthOfField';
import type { TelemetryProcessor } from './TelemetryProcessor';

type MutableSessionBarSnapshot = Omit<
  SessionBarSnapshot,
  'competitorCarIds' | 'competitorPositions'
> & {
  competitorCarIds: number[];
  competitorPositions: number[];
};

const n = (f: Telemetry, k: keyof Telemetry): number | undefined => {
  const v = f[k]?.value?.[0];
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
};
const a = (f: Telemetry, k: keyof Telemetry): readonly unknown[] => {
  const value = f[k]?.value;
  return Array.isArray(value) ? value : [];
};

/** The player's own points, or undefined when there is no reading. */
const trackLimits = (
  points: readonly unknown[],
  playerCarIdx: number | null | undefined
): number | undefined => {
  if (typeof playerCarIdx !== 'number' || playerCarIdx < 0) return undefined;
  const value = points[playerCarIdx];
  return typeof value === 'number' && value >= 0 ? value : undefined;
};

export class SessionBarProcessor implements TelemetryProcessor<SessionBarSnapshot> {
  readonly channel = 'session-bar.snapshot';
  // Sample every source frame so the per-lap top speed remains accurate. The
  // channel bus still limits renderer delivery to its configured 5 Hz.
  readonly tickRateHz = 25;
  private session?: Session;
  private rosterSessionNum?: number;
  private fieldSessionNum?: number;
  private waitingForFieldRoster = false;
  private readonly fieldRatings = new Map<
    number,
    Pick<Driver, 'CarClassID' | 'IRating'>
  >();
  private playerStrengthOfField?: number;
  private lastTime = -Infinity;
  private sessionChanged = false;
  private lastFrameTime = -Infinity;
  private lap = -1;
  private lapTop = 0;
  private enabled = true;
  private readonly latest = this.empty();

  init(session: Session, sessionNum?: number): void {
    if (
      this.session?.WeekendInfo?.SubSessionID !==
        session.WeekendInfo?.SubSessionID ||
      this.session?.WeekendInfo?.SessionID !== session.WeekendInfo?.SessionID
    ) {
      this.clearStrengthOfField();
      this.fieldSessionNum = undefined;
    }
    this.session = session;
    this.sessionChanged = true;
    this.rosterSessionNum = sessionNum;
    if (!this.rosterMatchesFieldSession()) return;
    this.waitingForFieldRoster = false;
    this.updateStrengthOfField();
  }
  onFrame(frame: Telemetry): void {
    if (!this.enabled) return;
    const time = n(frame, 'SessionTime');
    if (time === undefined) return;
    const sessionNum = n(frame, 'SessionNum') ?? null;
    if (
      this.latest.sessionNum !== null &&
      sessionNum !== this.latest.sessionNum
    )
      this.reset(sessionNum);
    if (sessionNum !== null && sessionNum !== this.fieldSessionNum) {
      this.syncFieldSession(sessionNum);
    }
    const currentLap = n(frame, 'Lap') ?? 0;
    const speed = n(frame, 'Speed') ?? 0;
    if (this.lap >= 0 && currentLap > this.lap) {
      this.latest.lastLapTopSpeed = this.lapTop || null;
      this.latest.sessionBestTopSpeed =
        Math.max(
          this.latest.sessionBestTopSpeed ?? 0,
          this.latest.lastLapTopSpeed ?? 0
        ) || null;
      this.lapTop = 0;
    } else if (this.lap >= 0 && currentLap < this.lap) {
      this.lapTop = 0;
    }
    this.lap = currentLap;
    this.lapTop = Math.max(this.lapTop, speed);
    // A restart can rewind the clock without changing SessionNum. Let the
    // current telemetry through immediately, then resume the normal cadence.
    if (time < this.lastTime) {
      this.lastTime = -Infinity;
      this.clearStrengthOfField();
      this.updateStrengthOfField();
    }
    const timeStood = time === this.lastFrameTime;
    this.lastFrameTime = time;
    const pausedSessionChange = this.sessionChanged && timeStood;
    if (!pausedSessionChange && time - this.lastTime < 0.2 - 1e-6) return;
    this.sessionChanged = false;
    this.lastTime = time;
    const info = this.session?.SessionInfo?.Sessions?.find(
      (s) => s.SessionNum === sessionNum
    );
    const drivers = this.session?.DriverInfo?.Drivers ?? [];
    const playerCarIdx = this.session?.DriverInfo?.DriverCarIdx ?? null;
    const player = drivers.find((d) => d?.CarIdx === playerCarIdx);
    const positions = a(frame, 'CarIdxPosition');
    const classPositions = a(frame, 'CarIdxClassPosition');
    this.latest.competitorCarIds.length = 0;
    this.latest.competitorPositions.length = 0;
    let classSize = 0;
    for (const driver of drivers) {
      if (!driver || driver.CarIsPaceCar || driver.IsSpectator) continue;
      if (driver.CarClassID === player?.CarClassID) classSize += 1;
      this.latest.competitorCarIds.push(driver.CarID ?? 0);
      const position = positions[driver.CarIdx];
      this.latest.competitorPositions.push(
        typeof position === 'number' ? position : 0
      );
    }
    const bestLaps = a(frame, 'CarIdxBestLapTime');
    let sessionBest: number | undefined;
    for (const value of bestLaps)
      if (
        typeof value === 'number' &&
        value > 0 &&
        (sessionBest === undefined || value < sessionBest)
      )
        sessionBest = value;
    const isClio = player?.CarID === 162;
    Object.assign(this.latest, {
      sessionName: info?.SessionType,
      trackDisplayName: this.session?.WeekendInfo?.TrackDisplayName,
      displayUnits: n(frame, 'DisplayUnits') ?? 0,
      brakeBias: n(frame, isClio ? 'dcPeakBrakeBias' : 'dcBrakeBias'),
      brakeBiasIsClio: isClio,
      incidents: n(frame, 'PlayerCarTeamIncidentCount') ?? 0,
      incidentLimit: this.session?.WeekendInfo?.WeekendOptions?.IncidentLimit,
      incidentWarningInitialLimit:
        this.session?.WeekendInfo?.WeekendOptions?.IncidentWarningInitialLimit,
      incidentWarningSubsequentLimit:
        this.session?.WeekendInfo?.WeekendOptions
          ?.IncidentWarningSubsequentLimit,
      trackWetness: n(frame, 'TrackWetness') ?? 0,
      // LMU's track-limits penalty points for the player, and the ceiling a
      // drive-through is served at. Undefined on a sim without them, and
      // undefined rather than 0 for a car with no reading -- 0 is clean.
      trackLimitsPoints: trackLimits(
        a(frame, 'LmuCarIdxTrackLimitsPoints'),
        playerCarIdx
      ),
      trackLimitsPointsMax: n(frame, 'LmuTrackLimitsPointsMax') || undefined,
      precipitation: n(frame, 'Precipitation'),
      relativeHumidity: n(frame, 'RelativeHumidity'),
      airTemp: n(frame, 'AirTemp'),
      trackTemp: n(frame, 'TrackTempCrew'),
      windDirection: n(frame, 'WindDir'),
      windVelocity: n(frame, 'WindVel'),
      windYaw: n(frame, 'YawNorth'),
      fuelLevel: n(frame, 'FuelLevel'),
      lastLapTime: n(frame, 'LapLastLapTime'),
      bestLapTime: n(frame, 'LapBestLapTime'),
      sessionBestLap: sessionBest,
      sessionTimeOfDay: n(frame, 'SessionTimeOfDay'),
      playerCarIdx,
      playerCarId: player?.CarID,
      playerClassified: Boolean(
        player && !player.CarIsPaceCar && !player.IsSpectator
      ),
      playerOverallPosition:
        typeof positions[playerCarIdx ?? -1] === 'number'
          ? (positions[playerCarIdx ?? -1] as number)
          : 0,
      playerClassPosition:
        typeof classPositions[playerCarIdx ?? -1] === 'number'
          ? (classPositions[playerCarIdx ?? -1] as number)
          : 0,
      playerClassSize: classSize,
      playerStrengthOfField: this.playerStrengthOfField,
      sessionNum,
      version: this.latest.version + 1,
    });
  }
  onLifecycle(event: SessionLifecycleEvent): void {
    if (event.type === 'enter') {
      this.enabled = !event.replay;
      if (event.replay) this.reset(null);
      else this.updateStrengthOfField();
      return;
    }
    if (event.type === 'sessionNumChange') {
      this.reset(null);
      return;
    }
    this.session = undefined;
    this.rosterSessionNum = undefined;
    this.fieldSessionNum = undefined;
    this.waitingForFieldRoster = false;
    this.clearStrengthOfField();
    this.reset(null);
  }
  pause(): void {
    this.lap = -1;
    this.lapTop = 0;
    this.latest.lastLapTopSpeed = null;
    this.latest.sessionBestTopSpeed = null;
    this.latest.version += 1;
  }
  snapshot(): SessionBarSnapshot {
    return {
      ...this.latest,
      competitorCarIds: [...this.latest.competitorCarIds],
      competitorPositions: [...this.latest.competitorPositions],
    };
  }
  snapshotVersion(): number {
    return this.latest.version;
  }
  private reset(sessionNum: number | null): void {
    const version = this.latest.version + 1;
    Object.assign(this.latest, this.empty(), { sessionNum, version });
    this.lastTime = -Infinity;
    this.lap = -1;
    this.lapTop = 0;
  }
  private syncFieldSession(sessionNum: number): void {
    const hadFieldSession = this.fieldSessionNum !== undefined;
    this.fieldSessionNum = sessionNum;
    if (!hadFieldSession && this.rosterMatchesFieldSession()) return;
    this.clearStrengthOfField();
    this.waitingForFieldRoster = this.rosterSessionNum !== sessionNum;
    this.updateStrengthOfField();
  }
  private rosterMatchesFieldSession(): boolean {
    return (
      this.rosterSessionNum === undefined ||
      this.fieldSessionNum === undefined ||
      this.rosterSessionNum === this.fieldSessionNum
    );
  }
  private clearStrengthOfField(): void {
    this.fieldRatings.clear();
    this.playerStrengthOfField = undefined;
  }
  private updateStrengthOfField(): void {
    const driverInfo = this.session?.DriverInfo;
    this.playerStrengthOfField = undefined;
    if (
      !this.enabled ||
      this.waitingForFieldRoster ||
      !driverInfo ||
      !this.rosterMatchesFieldSession()
    )
      return;

    const playerCarIdx = driverInfo.DriverCarIdx;
    let playerClass = this.fieldRatings.get(playerCarIdx)?.CarClassID;
    for (const list of [driverInfo.Drivers, driverInfo.LeagueHiddenDrivers]) {
      for (const driver of list ?? []) {
        if (!driver || !Number.isInteger(driver.CarIdx) || driver.CarIdx < 0) {
          continue;
        }
        const eligible =
          !driver.IsSpectator && !driver.CarIsPaceCar && !driver.CarIsAI;
        const classId = driver.SimCarClassID ?? driver.CarClassID;
        if (driver.CarIdx === playerCarIdx) {
          playerClass = eligible ? classId : undefined;
        }
        if (eligible && Number.isFinite(driver.IRating) && driver.IRating > 0) {
          this.fieldRatings.set(driver.CarIdx, {
            CarClassID: classId,
            IRating: driver.IRating,
          });
        }
      }
    }

    if (playerClass === undefined) return;
    const ratings: number[] = [];
    for (const driver of this.fieldRatings.values()) {
      if (driver.CarClassID === playerClass) ratings.push(driver.IRating);
    }
    this.playerStrengthOfField = calculateStrengthOfField(ratings);
  }
  private empty(): MutableSessionBarSnapshot {
    return {
      sessionName: undefined,
      trackDisplayName: undefined,
      displayUnits: 0,
      brakeBias: undefined,
      brakeBiasIsClio: false,
      incidents: 0,
      incidentLimit: undefined,
      incidentWarningInitialLimit: undefined,
      incidentWarningSubsequentLimit: undefined,
      trackWetness: 0,
      trackLimitsPoints: undefined,
      trackLimitsPointsMax: undefined,
      precipitation: undefined,
      relativeHumidity: undefined,
      airTemp: undefined,
      trackTemp: undefined,
      windDirection: undefined,
      windVelocity: undefined,
      windYaw: undefined,
      fuelLevel: undefined,
      lastLapTime: undefined,
      bestLapTime: undefined,
      sessionBestLap: undefined,
      sessionTimeOfDay: undefined,
      playerCarIdx: null,
      playerCarId: undefined,
      playerClassified: false,
      playerOverallPosition: 0,
      playerClassPosition: 0,
      playerClassSize: 0,
      playerStrengthOfField: undefined,
      competitorCarIds: [],
      competitorPositions: [],
      lastLapTopSpeed: null,
      sessionBestTopSpeed: null,
      sessionNum: null,
      version: 0,
    };
  }
}
