import {
  LMU_CAR_INPUT,
  LMU_CAR_INPUTS_STRIDE,
  type Driver,
  type LapTraceSamples,
  type Session,
  type SessionBestLap,
  type SessionBestLapSnapshot,
  type SessionLifecycleEvent,
  type Telemetry,
} from '@irdashies/types';
import { SampleBuffer } from '@irdashies/shared/lapTrace/lapSamples';
import {
  type LapRecorderFrame,
  type LapRecorderOptions,
  type PendingLap,
  type RecorderLap,
  createLapRecorderStep,
  createRecorderLap,
  recordLapFrame,
} from '@irdashies/shared/lapTrace/lapRecorderCore';
import type { TelemetryProcessor } from './TelemetryProcessor';

export const SESSION_BEST_CHANNEL = 'lap-trace.session-best';
export const DEFAULT_SESSION_BEST_MAX_DRIVERS = 5;
export const MAX_SESSION_BEST_DRIVERS = 20;

const RANK_INTERVAL_SEC = 1;

const CAPTURE_MARGIN_SEC = 1;

const TRACK_PIT_STALL = 1;

export interface SessionBestLapStore {
  enterSession(key: string): boolean;
  bestFor(key: string): SessionBestLap | null;
  offer(key: string, lap: SessionBestLap): boolean;
  revision(): number;
}

export interface SessionBestLapProcessorOptions {
  store: SessionBestLapStore;
  maxDrivers?: () => number;
  now?: () => number;
}

interface WatchedCar {
  carIdx: number;
  lap: RecorderLap;
  pending: PendingLap<LapTraceSamples> | null;
  lastElapsed: number;
  releaseSerial: number;
}

const numbers = (frame: Telemetry, key: string): ArrayLike<number> | null => {
  const values = (
    frame as unknown as Record<string, { value?: unknown } | undefined>
  )[key]?.value;
  return Array.isArray(values) ? (values as number[]) : null;
};

const booleans = (frame: Telemetry, key: string): ArrayLike<boolean> | null => {
  const values = (
    frame as unknown as Record<string, { value?: unknown } | undefined>
  )[key]?.value;
  return Array.isArray(values) ? (values as boolean[]) : null;
};

const carKeyOf = (driver: Driver): string =>
  driver.CarModel ? `model:${driver.CarModel}` : `path:${driver.CarPath}`;

const trackLengthMetres = (session: Session): number => {
  const [value, unit] = session.WeekendInfo?.TrackLength?.split(' ') ?? [];
  const parsed = parseFloat(value);
  const metres = unit === 'km' ? parsed * 1000 : parsed;
  return Number.isFinite(metres) && metres > 0 ? metres : -1;
};

const clampMaxDrivers = (value: number): number =>
  Number.isFinite(value)
    ? Math.min(MAX_SESSION_BEST_DRIVERS, Math.max(1, Math.round(value)))
    : DEFAULT_SESSION_BEST_MAX_DRIVERS;

export class SessionBestLapProcessor implements TelemetryProcessor<
  SessionBestLapSnapshot,
  typeof SESSION_BEST_CHANNEL
> {
  readonly channel = SESSION_BEST_CHANNEL;
  readonly tickRateHz = 'event' as const;

  private readonly store: SessionBestLapStore;
  private readonly maxDrivers: () => number;
  private readonly now: () => number;

  private readonly latest: SessionBestLapSnapshot = {
    version: 0,
    best: null,
    watchedCarIdxs: [],
  };
  private publishedRevision = -1;

  private baseKey: string | null = null;
  private sessionKey: string | null = null;
  private sessionKeyBase: string | null = null;
  private sessionKeyNum = Number.NaN;
  private trackId = -1;
  private trackConfigName = '';
  private trackLengthM = -1;
  private playerCarIdx = -1;
  private readonly sameCar = new Set<number>();
  private readonly drivers = new Map<number, Driver>();

  private readonly watched: WatchedCar[] = [];
  private readonly bufferPool: SampleBuffer[] = [];
  private lastRankAt = Number.NEGATIVE_INFINITY;
  private replay = false;

  private readonly carFrame: LapRecorderFrame = {
    lapDistPct: -1,
    sessionTime: -1,
    throttle: 0,
    brake: 0,
    speed: 0,
    gear: 0,
    brakeAbsActive: false,
    onPitRoad: false,
    isOnTrack: false,
    lastLapTime: -1,
    lapCompleted: 0,
    incidentCount: 0,
    simLapInvalidated: false,
  };
  private readonly step = createLapRecorderStep<LapTraceSamples>();
  private readonly recorderOptions: LapRecorderOptions<
    LapTraceSamples,
    RecorderLap
  >;

  constructor(options: SessionBestLapProcessorOptions) {
    this.store = options.store;
    this.maxDrivers =
      options.maxDrivers ?? (() => DEFAULT_SESSION_BEST_MAX_DRIVERS);
    this.now = options.now ?? Date.now;
    this.recorderOptions = {
      carryOverM: 0,
      capture: (lap) => lap.samples.toRecordSamples(),
      shouldCapture: (lap, frame) => {
        const best = this.currentBest();
        return (
          !best ||
          frame.sessionTime - lap.startTime <
            best.lapTimeSec + CAPTURE_MARGIN_SEC
        );
      },
    };
  }

  init(session: Session): void {
    const weekend = session.WeekendInfo;
    const playerCarIdx = session.DriverInfo?.DriverCarIdx ?? -1;
    const drivers = session.DriverInfo?.Drivers ?? [];
    this.drivers.clear();
    for (const driver of drivers) this.drivers.set(driver.CarIdx, driver);
    const player = this.drivers.get(playerCarIdx);
    const trackLengthM = trackLengthMetres(session);
    const trackId = weekend?.TrackID ?? -1;
    if (!player || trackId <= 0 || trackLengthM <= 0) {
      this.leaveSession();
      return;
    }

    const playerCarKey = carKeyOf(player);
    this.sameCar.clear();
    for (const driver of drivers) {
      if (driver.CarIsPaceCar || driver.IsSpectator) continue;
      if (carKeyOf(driver) === playerCarKey) this.sameCar.add(driver.CarIdx);
    }

    this.baseKey = [
      weekend?.SubSessionID ?? -1,
      trackId,
      weekend?.TrackConfigName ?? '',
      trackLengthM,
      playerCarKey,
    ].join('|');
    this.trackId = trackId;
    this.trackConfigName = weekend?.TrackConfigName ?? '';
    this.trackLengthM = trackLengthM;
    this.playerCarIdx = playerCarIdx;
    this.lastRankAt = Number.NEGATIVE_INFINITY;
    this.syncSnapshot();
  }

  onFrame(frame: Telemetry): void {
    if (this.replay || this.baseKey === null) return;
    const inputs = numbers(frame, 'LmuCarIdxInputs');
    const lapDistPcts = numbers(frame, 'CarIdxLapDistPct');
    if (!inputs || !lapDistPcts) return;

    const sessionNum = numbers(frame, 'SessionNum')?.[0] ?? -1;
    if (
      this.sessionKey === null ||
      sessionNum !== this.sessionKeyNum ||
      this.baseKey !== this.sessionKeyBase
    ) {
      const key = `${this.baseKey}|${sessionNum}`;
      this.sessionKeyBase = this.baseKey;
      this.sessionKeyNum = sessionNum;
      if (key !== this.sessionKey) {
        this.dropWatched();
        this.sessionKey = key;
        this.store.enterSession(key);
        this.lastRankAt = Number.NEGATIVE_INFINITY;
      }
    }

    const sessionTime = numbers(frame, 'SessionTime')?.[0] ?? -1;
    if (
      sessionTime < this.lastRankAt ||
      sessionTime - this.lastRankAt >= RANK_INTERVAL_SEC
    ) {
      this.lastRankAt = sessionTime;
      this.rank(frame);
    }

    const speeds = numbers(frame, 'LmuCarIdxSpeed');
    const gears = numbers(frame, 'CarIdxGear');
    const onPitRoad = booleans(frame, 'CarIdxOnPitRoad');
    const surfaces = numbers(frame, 'CarIdxTrackSurface');
    const lastLapTimes = numbers(frame, 'CarIdxLastLapTime');
    const lapsCompleted = numbers(frame, 'CarIdxLapCompleted');
    const lapInvalidated = numbers(frame, 'LmuCarIdxLapInvalidated');
    const countLapFlags = numbers(frame, 'LmuCarIdxCountLapFlag');

    for (let index = this.watched.length - 1; index >= 0; index -= 1) {
      const car = this.watched[index];
      const carIdx = car.carIdx;
      const base = carIdx * LMU_CAR_INPUTS_STRIDE;
      const elapsed = inputs[base + LMU_CAR_INPUT.elapsedTime] ?? -1;
      if (elapsed < 0 || elapsed === car.lastElapsed) continue;
      car.lastElapsed = elapsed;

      const f = this.carFrame;
      f.lapDistPct = lapDistPcts[carIdx] ?? -1;
      f.sessionTime = elapsed;
      f.throttle = inputs[base + LMU_CAR_INPUT.throttle];
      f.brake = inputs[base + LMU_CAR_INPUT.brake];
      f.brakeAbsActive = inputs[base + LMU_CAR_INPUT.absActive] === 1;
      f.speed = Math.max(0, speeds?.[carIdx] ?? 0);
      f.gear = gears?.[carIdx] ?? 0;
      f.onPitRoad = onPitRoad?.[carIdx] === true;
      f.isOnTrack = (surfaces?.[carIdx] ?? -1) > TRACK_PIT_STALL;
      f.lastLapTime = lastLapTimes?.[carIdx] ?? -1;
      f.lapCompleted = lapsCompleted?.[carIdx] ?? 0;
      const countLapFlag = countLapFlags?.[carIdx] ?? 2;
      f.simLapInvalidated = lapInvalidated?.[carIdx] === 1 || countLapFlag < 2;

      recordLapFrame(
        car.lap,
        car.pending,
        f,
        this.trackLengthM,
        this.recorderOptions,
        this.step
      );
      car.pending = this.step.pending;
      if (this.step.finalised) {
        this.offer(
          carIdx,
          this.step.finalised.payload,
          this.step.finalisedLapTimeSec
        );
      }

      if (
        car.releaseSerial >= 0 &&
        car.pending === null &&
        (!car.lap.isCleanLap || car.lap.lapSerial !== car.releaseSerial)
      ) {
        this.release(car);
      }
    }
    this.syncSnapshot();
  }

  onLifecycle(event: SessionLifecycleEvent): void {
    if (event.type === 'enter') {
      this.replay = event.replay;
      if (this.replay) this.dropWatched();
      return;
    }
    if (event.type === 'sessionNumChange') {
      this.dropWatched();
      return;
    }
    if (event.type === 'disconnect') this.leaveSession();
  }

  snapshot(): SessionBestLapSnapshot {
    return this.latest;
  }

  dispose(): void {
    this.dropWatched();
    this.bufferPool.length = 0;
  }

  private currentBest(): SessionBestLap | null {
    return this.sessionKey === null
      ? null
      : this.store.bestFor(this.sessionKey);
  }

  private offer(
    carIdx: number,
    samples: LapTraceSamples,
    lapTimeSec: number
  ): void {
    if (this.sessionKey === null || !(lapTimeSec > 0)) return;
    const best = this.currentBest();
    if (best && best.lapTimeSec <= lapTimeSec) return;
    const driver = this.drivers.get(carIdx);
    this.store.offer(this.sessionKey, {
      carIdx,
      driverName: driver?.UserName ?? '',
      carName: driver?.CarModel ?? driver?.CarScreenName ?? '',
      lapTimeSec,
      trackId: this.trackId,
      trackConfigName: this.trackConfigName,
      carPath: driver?.CarPath ?? '',
      trackLengthM: this.trackLengthM,
      samples,
      recordedAt: this.now(),
    });
  }

  private rank(frame: Telemetry): void {
    const bestLapTimes = numbers(frame, 'CarIdxBestLapTime');
    const positions = numbers(frame, 'CarIdxPosition');
    const candidates: number[] = [];
    for (const carIdx of this.sameCar) {
      if (carIdx !== this.playerCarIdx) candidates.push(carIdx);
    }
    const lapTime = (carIdx: number) => {
      const value = bestLapTimes?.[carIdx] ?? -1;
      return value > 0 ? value : Number.POSITIVE_INFINITY;
    };
    const position = (carIdx: number) => {
      const value = positions?.[carIdx] ?? 0;
      return value > 0 ? value : Number.POSITIVE_INFINITY;
    };
    candidates.sort(
      (a, b) => lapTime(a) - lapTime(b) || position(a) - position(b) || a - b
    );

    const limit = clampMaxDrivers(this.maxDrivers());
    const wanted = new Set<number>();
    if (this.playerCarIdx >= 0) wanted.add(this.playerCarIdx);
    for (const carIdx of candidates.slice(0, limit)) wanted.add(carIdx);

    for (let index = this.watched.length - 1; index >= 0; index -= 1) {
      const car = this.watched[index];
      if (wanted.has(car.carIdx)) car.releaseSerial = -1;
      else if (!this.sameCar.has(car.carIdx)) this.release(car);
      else if (car.releaseSerial < 0) car.releaseSerial = car.lap.lapSerial;
    }
    const cap = limit * 2 + 1;
    for (const carIdx of wanted) {
      if (this.watched.length >= cap) break;
      if (!this.watched.some((car) => car.carIdx === carIdx)) {
        this.watch(carIdx);
      }
    }
  }

  private watch(carIdx: number): void {
    const samples = this.bufferPool.pop() ?? new SampleBuffer();
    this.watched.push({
      carIdx,
      lap: createRecorderLap(null, samples),
      pending: null,
      lastElapsed: -1,
      releaseSerial: -1,
    });
  }

  private release(car: WatchedCar): void {
    const index = this.watched.indexOf(car);
    if (index >= 0) this.watched.splice(index, 1);
    car.lap.samples.reset();
    this.bufferPool.push(car.lap.samples);
  }

  private dropWatched(): void {
    while (this.watched.length > 0) this.release(this.watched[0]);
  }

  private leaveSession(): void {
    this.baseKey = null;
    this.sessionKey = null;
    this.dropWatched();
    this.syncSnapshot();
  }

  private syncSnapshot(): void {
    const published = this.latest.watchedCarIdxs;
    let watchedChanged = published.length !== this.watched.length;
    for (let index = 0; !watchedChanged && index < published.length; index++) {
      watchedChanged = published[index] !== this.watched[index].carIdx;
    }
    const revision = this.store.revision();
    if (!watchedChanged && revision === this.publishedRevision) return;
    this.publishedRevision = revision;

    const best = this.currentBest();
    const current = this.latest.best;
    const bestChanged = best
      ? current?.carIdx !== best.carIdx ||
        current.lapTimeSec !== best.lapTimeSec ||
        current.driverName !== best.driverName
      : current !== null;
    if (!watchedChanged && !bestChanged) return;

    if (watchedChanged) {
      this.latest.watchedCarIdxs = this.watched.map((car) => car.carIdx);
    }
    if (bestChanged) {
      this.latest.best = best
        ? {
            carIdx: best.carIdx,
            driverName: best.driverName,
            lapTimeSec: best.lapTimeSec,
          }
        : null;
    }
    this.latest.version += 1;
  }
}
