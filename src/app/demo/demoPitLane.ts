import { TrackLocation, type PitLaneTrackData } from '@irdashies/types';
import mockSessionInfo from '../irsdk/node/utils/mock-data/session.json';

export const DEMO_TRACK_ID = String(mockSessionInfo.WeekendInfo.TrackID);
export const DEMO_PIT_ENTRY_PCT = 0.955;
export const DEMO_PIT_EXIT_PCT = 0.035;
export const DEMO_PIT_BOX_PCT = mockSessionInfo.DriverInfo.DriverPitTrkPct;
export const DEMO_PACE_CAR_PARKED_PCT = 0.03;

export const DEMO_PIT_LANE: PitLaneTrackData = {
  pitEntryPct: DEMO_PIT_ENTRY_PCT,
  pitExitPct: DEMO_PIT_EXIT_PCT,
};

export const DEMO_PIT_ENTRY_SPEED = 62.5 / 3.6;
export const DEMO_PIT_LIMITER_SPEED = 59 / 3.6;
export const DEMO_PIT_APPROACH_M = 250;
export const DEMO_PIT_EXIT_BLEND_M = 120;

const BRAKING = 8;
const STOPPING = 5;
const LANE_ACCELERATION = 4;
const TRACK_ACCELERATION = 5;
const CREEP_SPEED = 0.5;
const STOPPED_WITHIN_M = 0.25;
const SERVICE_MARGIN_S = 0.5;

export const forwardMetres = (
  fromPct: number,
  toPct: number,
  trackLength: number
): number => ((((toPct - fromPct) % 1) + 1) % 1) * trackLength;

export const demoPitLaneLength = (trackLength: number): number =>
  forwardMetres(DEMO_PIT_ENTRY_PCT, DEMO_PIT_EXIT_PCT, trackLength);

export const isInDemoPitLane = (pct: number, trackLength: number): boolean =>
  forwardMetres(DEMO_PIT_ENTRY_PCT, pct, trackLength) <
  demoPitLaneLength(trackLength);

const isNearDemoPitLane = (pct: number, trackLength: number): boolean => {
  const toEntry = forwardMetres(pct, DEMO_PIT_ENTRY_PCT, trackLength);
  return (
    (toEntry > 0 && toEntry <= DEMO_PIT_APPROACH_M) ||
    isInDemoPitLane(pct, trackLength) ||
    forwardMetres(DEMO_PIT_EXIT_PCT, pct, trackLength) < DEMO_PIT_EXIT_BLEND_M
  );
};

export const demoPitSurface = (
  pct: number,
  trackLength: number
): TrackLocation =>
  isNearDemoPitLane(pct, trackLength)
    ? TrackLocation.ApproachingPits
    : TrackLocation.OnTrack;

export type DemoPitPhase =
  'racing' | 'entering' | 'lane' | 'stall' | 'leaving' | 'rejoining' | 'done';

export interface DemoPitRunOptions {
  boxPct?: number;
  entryLeadM?: number;
  exitClearM?: number;
  limiterDelayS?: number;
  leaveAt: (stalledAt: number) => number;
}

export class DemoPitRun {
  phase: DemoPitPhase = 'racing';
  speed = Infinity;
  onPitRoad = false;
  limiterOn = false;
  surface: TrackLocation | undefined;
  private laneAt = 0;
  private stalledAt = 0;
  private leavesAt = 0;
  private leftAt = 0;
  private rejoinedAt = 0;
  private at = 0;

  constructor(private readonly options: DemoPitRunOptions) {}

  get active(): boolean {
    return this.phase !== 'racing' && this.phase !== 'done';
  }

  get serviceActive(): boolean {
    return (
      this.phase === 'stall' &&
      this.at >= this.stalledAt + SERVICE_MARGIN_S &&
      this.at < this.leavesAt - SERVICE_MARGIN_S
    );
  }

  reset(): void {
    this.phase = 'racing';
    this.speed = Infinity;
    this.onPitRoad = false;
    this.limiterOn = false;
    this.surface = undefined;
  }

  step(
    pct: number,
    loopTime: number,
    trackLength: number,
    racingSpeed: number
  ): void {
    const { boxPct, entryLeadM = 0, exitClearM = 0 } = this.options;
    this.at = loopTime;
    const toEntry = forwardMetres(pct, DEMO_PIT_ENTRY_PCT, trackLength);
    const pastExit = forwardMetres(DEMO_PIT_EXIT_PCT, pct, trackLength);
    const exited = pastExit < trackLength / 2;
    const toBox =
      boxPct === undefined ? 0 : forwardMetres(pct, boxPct, trackLength);

    if (
      this.phase === 'racing' &&
      toEntry > 0 &&
      toEntry <= DEMO_PIT_APPROACH_M
    ) {
      this.phase = 'entering';
    }
    if (this.phase === 'entering' && toEntry > DEMO_PIT_APPROACH_M) {
      this.phase = 'lane';
      this.laneAt = loopTime;
    }
    if (
      this.phase === 'lane' &&
      boxPct !== undefined &&
      (toBox < STOPPED_WITHIN_M || toBox > trackLength / 2)
    ) {
      this.phase = 'stall';
      this.stalledAt = loopTime;
      this.leavesAt = this.options.leaveAt(loopTime);
    }
    if (this.phase === 'stall' && loopTime >= this.leavesAt) {
      this.phase = 'leaving';
      this.leftAt = loopTime;
    }
    if (
      (this.phase === 'leaving' ||
        (this.phase === 'lane' && boxPct === undefined)) &&
      exited &&
      pastExit >= exitClearM
    ) {
      this.phase = 'rejoining';
      this.rejoinedAt = loopTime;
    }

    switch (this.phase) {
      case 'entering':
        this.speed = Math.sqrt(
          DEMO_PIT_ENTRY_SPEED ** 2 +
            2 * BRAKING * Math.max(0, toEntry - entryLeadM)
        );
        break;
      case 'lane': {
        const limit =
          loopTime - this.laneAt < (this.options.limiterDelayS ?? 0)
            ? DEMO_PIT_ENTRY_SPEED
            : DEMO_PIT_LIMITER_SPEED;
        this.speed =
          boxPct === undefined
            ? limit
            : Math.min(
                limit,
                Math.max(CREEP_SPEED, Math.sqrt(2 * STOPPING * toBox))
              );
        break;
      }
      case 'stall':
        this.speed = 0;
        break;
      case 'leaving':
        this.speed = Math.min(
          DEMO_PIT_LIMITER_SPEED,
          Math.max(CREEP_SPEED, LANE_ACCELERATION * (loopTime - this.leftAt))
        );
        break;
      case 'rejoining':
        this.speed =
          DEMO_PIT_LIMITER_SPEED +
          TRACK_ACCELERATION * (loopTime - this.rejoinedAt);
        if (this.speed >= racingSpeed) this.phase = 'done';
        break;
      default:
        break;
    }
    if (!this.active) {
      this.speed = Infinity;
      this.onPitRoad = false;
      this.limiterOn = false;
      this.surface = undefined;
      return;
    }

    this.onPitRoad =
      this.phase === 'stall' ||
      ((this.phase === 'lane' || this.phase === 'leaving') && !exited);
    this.limiterOn =
      this.onPitRoad &&
      !(
        this.phase === 'lane' &&
        loopTime - this.laneAt < (this.options.limiterDelayS ?? 0)
      );
    this.surface =
      this.phase === 'stall'
        ? TrackLocation.InPitStall
        : demoPitSurface(pct, trackLength);
  }
}
