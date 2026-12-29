import type {
  Session,
  Telemetry,
  ReferenceLap,
  PitLaneTrackData,
  SavedPitLaneData,
} from '@irdashies/types';
import { raceKind } from './observer';
import { ruleSetKey } from './pitServiceRules';
import { parseSpeedKph, parseTrackLengthMetres } from './pitStopModel';

/** Measuring window around the lane, in metres. */
const WINDOW_BEFORE_METRES = 300;
const WINDOW_AFTER_METRES = 500;
const FALLBACK_WINDOW_PCT = 0.05;

export interface PitLaneInputs {
  saved?: SavedPitLaneData | null;
  lovely?: PitLaneTrackData | null;
  community?: PitLaneTrackData;
}

export interface CarInfo {
  carId: number;
  carClassId: number;
  carPath: string;
  classEstLapSeconds: number;
  ignored: boolean;
}

export const numberAt = (
  frame: Telemetry,
  key: keyof Telemetry
): number | null => {
  const value = frame[key]?.value?.[0];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
};

export const booleanAt = (frame: Telemetry, key: keyof Telemetry): boolean =>
  frame[key]?.value?.[0] === true;

export const round = (value: number | null, places: number) =>
  value === null ? null : Number(value.toFixed(places));

/** Updated by the processor on session changes, read by all three stages. */
export class PitSession {
  cars = new Map<number, CarInfo>();
  kind: ReturnType<typeof raceKind> = 'other';
  playerCarIdx = -1;
  trackId = 0;
  seriesId = 0;
  ruleSet = 'default';
  build = '';
  trackLengthMetres = 0;
  pitSpeedLimitKph = 0;
  tankLitres = 0;
  tankPct = 1;
  private sessionTypes = new Map<number, string>();
  sessionNum: number | null = null;
  watchingReplay = false;
  private simReplay = false;
  calibration: PitLaneInputs | null = null;
  layout = '';
  personal: ReferenceLap | null = null;
  subSessionId = '';

  window = this.windowPct();

  get sessionType() {
    return this.sessionNum === null
      ? undefined
      : this.sessionTypes.get(this.sessionNum);
  }

  isReplay(): boolean {
    return this.watchingReplay || this.simReplay;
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

  update(session: Session): boolean {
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
    const subSessionId = String(weekend?.SubSessionID ?? '');
    const changedWeekend =
      subSessionId !== this.subSessionId ||
      this.layout !== (weekend?.TrackName ?? '');

    this.window = this.windowPct();
    this.subSessionId = subSessionId;
    this.layout = weekend?.TrackName ?? '';
    return changedWeekend;
  }
}
