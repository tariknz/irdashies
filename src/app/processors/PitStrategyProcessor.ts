import {
  SessionState,
  TrackLocation,
  type PitStopModelFile,
  type PitStopRecord,
  type Session,
  type SessionTimingSnapshot,
  type Telemetry,
} from '@irdashies/types';
import type { StrategySnapshot, StrategyRow } from '../../types/pitStrategy';
import type { ProcessorFactoryContext } from './ProcessorHost';
import type { TelemetryProcessor } from './TelemetryProcessor';
import { detectReplayMode } from './ReplayContextProcessor';
import { PitStopProcessor } from './PitStopProcessor';
import {
  parseSpeedKph,
  parseTrackLengthMetres,
  resolveLaneLoss,
} from './pitStop/pitStopModel';
import {
  forecast,
  rankStrategy,
  strategyInterval,
} from './pitStop/strategyModel';
import {
  strategySettings,
  watchStrategySettings,
} from './pitStop/strategySettings';
import logger from '../logger';

const blank = (version: number, seeking = false): StrategySnapshot => ({
  version,
  seeking,
  player: -1,
  total: 0,
  time: 0,
  historyKnown: false,
  rows: [],
  required: 0,
  className: '',
});

export class PitStrategyProcessor implements TelemetryProcessor<StrategySnapshot> {
  readonly channel = 'pit-strategy.snapshot';
  readonly tickRateHz = 10;
  private current = blank(0);
  private session?: Session;
  // Gantry's log can be disabled or paused for replay files. Use the same
  // detector on observed frames only, without restoring archived stops.
  private detector = new PitStopProcessor();
  private mode?: ReturnType<typeof detectReplayMode>;
  private lastTime?: number;
  private lastReplayFrame?: number;
  private sessionNum?: number;
  private known = false;
  private lastPublish = -Infinity;
  private settings = strategySettings();
  private readonly lifetime = new AbortController();
  private lanes = new Map<number, number>();
  constructor(
    private readonly source: ProcessorFactoryContext,
    private readonly model?: () => PitStopModelFile,
    watch = watchStrategySettings
  ) {
    void watch((settings) => {
      this.settings = settings;
      this.lanes.clear();
    }, this.lifetime.signal).catch((e: unknown) =>
      logger.error('Pit Strategy settings unavailable', e)
    );
  }
  dispose() {
    this.lifetime.abort();
  }
  init(session: Session) {
    if (
      this.session?.WeekendInfo?.SubSessionID !==
      session.WeekendInfo?.SubSessionID
    )
      this.onLifecycle();
    this.session = session;
    this.detector.init(session);
  }
  onLifecycle() {
    this.sessionNum = undefined;
    this.lastTime = undefined;
    this.lastReplayFrame = undefined;
    this.mode = undefined;
    this.reset(false);
  }
  private reset(seeking: boolean) {
    this.detector = new PitStopProcessor();
    if (this.session) this.detector.init(this.session);
    this.known = false;
    this.lastPublish = -Infinity;
    this.lanes.clear();
    this.current = blank(this.current.version + 1, seeking);
  }
  snapshot() {
    return this.current;
  }
  onFrame(frame: Telemetry) {
    const session = this.session;
    const num = frame.SessionNum?.value[0];
    const time = frame.SessionTime?.value[0];
    if (
      !session ||
      !Number.isFinite(time) ||
      num === undefined ||
      time === undefined
    )
      return;
    if (num !== this.sessionNum) {
      this.onLifecycle();
      this.sessionNum = num;
    }
    const mode = detectReplayMode({
      simMode: session.WeekendInfo?.SimMode,
      isReplayPlaying: !!frame.IsReplayPlaying?.value[0],
    });
    if (this.mode !== undefined && this.mode !== mode) {
      this.reset(true);
      this.lastReplayFrame = undefined;
      this.lastTime = undefined;
    }
    this.mode = mode;
    const replay = mode !== 'live';
    const cursor = replay ? frame.ReplayFrameNum?.value[0] : undefined;
    const delta = this.lastTime === undefined ? 0 : time - this.lastTime;
    const jump =
      cursor !== undefined && this.lastReplayFrame !== undefined
        ? cursor - this.lastReplayFrame
        : 0;
    const first = this.lastTime === undefined;
    this.lastTime = time;
    this.lastReplayFrame = cursor;
    // Discard discontinuous observations. The next advancing frame starts fresh.
    if (delta < 0 || delta > 2 || jump < 0 || jump > 120) {
      if (!this.current.seeking) this.reset(true);
      return;
    }
    if (
      !first &&
      (delta === 0 || (replay && frame.ReplayPlaySpeed?.value[0] === 0))
    )
      return;
    const timing = this.source.snapshot('session-timing.snapshot');
    if (timing?.sessionNum !== num || timing.sessionType !== 'Race') return;
    const laps = frame.CarIdxLapCompleted?.value;
    if (!laps) return;
    // A mid-race join cannot establish how many stops came before it.
    if (this.lastPublish === -Infinity) this.known = !laps.some((n) => n > 0);
    if ((frame.SessionState?.value[0] ?? 0) >= SessionState.Racing)
      this.detector.onFrame(frame);
    if (time - this.lastPublish < 1) return;
    this.lastPublish = time;
    this.publish(frame, time, timing, replay);
  }

  private publish(
    frame: Telemetry,
    time: number,
    timing: SessionTimingSnapshot,
    replay: boolean
  ) {
    const session = this.session;
    if (!session) return;
    const laps = frame.CarIdxLapCompleted.value;
    const standings = this.source.snapshot('standings.snapshot');
    const settings = this.settings;
    const info = session.DriverInfo;
    const player = info?.DriverCarIdx ?? -1;
    const roster = (info?.Drivers ?? []).filter(
      (d) => !d.CarIsPaceCar && !d.IsSpectator
    );
    const mine = roster.find((d) => d.CarIdx === player);
    const target =
      (!settings.relative && settings.className
        ? roster.find((d) => d.CarClassShortName === settings.className)
        : mine) ??
      roster.find((d) => d.CarIdx === standings?.focusCarIdx) ??
      roster[0];
    const total = Math.max(
      0,
      Math.round(
        timing.isFixedLapRace && timing.totalLaps > 0
          ? timing.totalLaps
          : timing.totalRaceLaps || timing.totalLaps
      )
    );
    const records = new Map<number, PitStopRecord[]>();
    for (const stop of this.detector.snapshot().stops) {
      if (stop.kind !== 'pit' || stop.stallTime === null) continue;
      let list = records.get(stop.carIdx);
      if (!list) {
        list = [];
        records.set(stop.carIdx, list);
      }
      list.push(stop);
    }
    const field = roster
      .filter((d) => d.CarClassID === target?.CarClassID)
      .map((d) => {
        const idx = d.CarIdx;
        const completed = Math.max(0, laps[idx] ?? 0);
        const stops = records.get(idx) ?? [];
        let lane = this.lanes.get(d.CarID);
        if (lane === undefined) {
          const weekend = session.WeekendInfo;
          const file = replay ? undefined : this.model?.();
          lane =
            (file &&
              resolveLaneLoss({
                file,
                trackId: weekend?.TrackID ?? 0,
                carId: d.CarID,
                carClassId: d.CarClassID,
                reference: null,
                entryPct: null,
                exitPct: null,
                trackLengthMetres: parseTrackLengthMetres(weekend?.TrackLength),
                pitSpeedLimitKph: parseSpeedKph(weekend?.TrackPitSpeedLimit),
              })?.seconds) ??
            settings.lane;
          this.lanes.set(d.CarID, lane);
        }
        const prediction = forecast({
          profile: settings.profiles.get(d.CarPath),
          stops,
          completed,
          total,
          required: settings.required,
          lane,
          time,
          known: this.known,
        });
        const position =
          standings?.liveClassPosition[idx] ||
          frame.CarIdxClassPosition?.value[idx] ||
          0;
        const row: StrategyRow = {
          idx,
          name: d.UserName || d.CarNumber || String(idx),
          position,
          completed,
          stops: stops.map((s) => s.lap),
          next: prediction.next,
          cpsOnly: prediction.cpsOnly,
          effective: null,
        };
        return {
          row,
          loss: prediction.loss,
          gap: null as number | null,
          classId: d.SimCarClassID ?? d.CarClassID,
          estimate: d.CarClassEstLapTime,
          progress: {
            lap: frame.CarIdxLap?.value[idx] ?? -1,
            pct:
              frame.CarIdxTrackSurface?.value[idx] === TrackLocation.NotInWorld
                ? -1
                : (frame.CarIdxLapDistPct?.value[idx] ?? -1),
            pit: !!frame.CarIdxOnPitRoad?.value[idx],
          },
        };
      })
      .filter((c) => c.row.position > 0)
      .sort((a, b) => a.row.position - b.row.position);
    // Borrow existing live references only. Replay must never see a later lap.
    const refs = replay
      ? undefined
      : this.source.snapshot('reference-laps.snapshot');
    const best =
      refs && refs.sessionNum === this.sessionNum
        ? new Map(refs.bestLaps)
        : undefined;
    const saved =
      refs && refs.sessionNum === this.sessionNum
        ? new Map(refs.persistedLaps)
        : undefined;
    if (field.length) field[0].gap = 0;
    for (let i = 1; i < field.length; i++) {
      const ahead = field[i - 1],
        car = field[i];
      const ref =
        (car.row.completed > 0 ? best?.get(car.row.idx) : undefined) ??
        saved?.get(car.classId);
      const delta = strategyInterval(
        ahead.progress,
        car.progress,
        car.estimate,
        ref
      );
      if (delta === null || ahead.gap === null) break;
      car.gap = ahead.gap + delta;
    }
    rankStrategy(field);
    this.current = {
      version: this.current.version + 1,
      seeking: false,
      player,
      required: settings.required,
      time,
      total,
      historyKnown: this.known,
      rows: field.map((c) => c.row),
      className: target?.CarClassShortName ?? '',
    };
  }
}
