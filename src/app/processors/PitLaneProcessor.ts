import {
  TrackLocation,
  type PitLaneTrackData,
  type Session,
  type Telemetry,
} from '@irdashies/types';
import { PitRoadBoundaries } from './pitStop/PitRoadBoundaries';
import { simSessionOf } from '../league/simSession';
import { parseTrackLength } from './RadarProcessor';

const AGREEMENT_METRES = 5;
const MAX_SAMPLES = 6;
const MAX_FRAME_GAP = 0.25;

const wrap = (pct: number) => pct - Math.floor(pct);

class Crossings {
  private readonly samples: { car: number; time: number; pct: number }[] = [];
  confirmed = false;

  reset() {
    this.samples.length = 0;
    this.confirmed = false;
  }

  observe(car: number, time: number, pct: number, length: number) {
    if (this.confirmed) return;
    for (const other of this.samples) {
      // A solo driver can confirm on a later visit, but flag chatter cannot.
      if (other.car === car && time - other.time < 30) return;
      const delta = wrap(pct - other.pct + 0.5) - 0.5;
      if (Math.abs(delta) * length <= AGREEMENT_METRES) {
        this.confirmed = true;
        return wrap(other.pct + delta / 2);
      }
    }
    if (this.samples.length === MAX_SAMPLES) this.samples.shift();
    this.samples.push({ car, time, pct });
  }
}

/** One observer for the whole grid. Only confirmed positions leave the processor. */
export class PitLaneProcessor {
  private readonly road = new PitRoadBoundaries();
  private readonly roadEntry = new Crossings();
  private readonly roadExit = new Crossings();
  private readonly entry = new Crossings();
  private readonly exit = new Crossings();
  private readonly drivers = new Set<number>();
  private readonly previousPct: number[] = [];
  private readonly previousPit: boolean[] = [];
  private readonly previousSurface: number[] = [];
  private length = 0;
  private eventId?: number;
  private sessionNum?: number;
  private lastTime?: number;
  trackId?: string;

  init(session: Session) {
    const info = session.WeekendInfo;
    const trackId = info?.TrackID?.toString();
    if (this.trackId !== trackId || this.eventId !== info?.SubSessionID)
      this.reset();
    this.trackId = trackId;
    this.eventId = info?.SubSessionID;
    this.length = parseTrackLength(info?.TrackLength);
    this.drivers.clear();
    for (const driver of simSessionOf(session).DriverInfo?.Drivers ?? []) {
      if (!driver.CarIsPaceCar && !driver.IsSpectator)
        this.drivers.add(driver.CarIdx);
    }
  }

  reset() {
    this.lastTime = undefined;
    this.previousPct.length = 0;
    this.road.reset();
    this.roadEntry.reset();
    this.roadExit.reset();
    this.entry.reset();
    this.exit.reset();
  }

  onFrame(frame: Telemetry): Partial<PitLaneTrackData> | undefined {
    const time = Number(frame.SessionTime?.value[0]);
    const num = frame.SessionNum?.value[0];
    const flags = frame.CarIdxOnPitRoad?.value;
    const positions = frame.CarIdxLapDistPct?.value;
    const surfaces = frame.CarIdxTrackSurface?.value;
    if (
      !this.length ||
      !Number.isFinite(time) ||
      !flags?.length ||
      !positions ||
      !surfaces ||
      frame.LmuDataStale?.value[0] ||
      frame.LmuNotInSession?.value[0] ||
      frame.IsReplayPlaying?.value[0]
    ) {
      this.reset();
      return;
    }
    if (
      this.sessionNum !== num ||
      (this.lastTime !== undefined &&
        (time < this.lastTime || time - this.lastTime > MAX_FRAME_GAP))
    )
      this.reset();
    this.sessionNum = num;
    if (time === this.lastTime) return;
    const dt = time - (this.lastTime ?? time);
    this.lastTime = time;
    if (
      this.entry.confirmed &&
      this.exit.confirmed &&
      this.roadEntry.confirmed &&
      this.roadExit.confirmed
    )
      return;

    let update: Partial<PitLaneTrackData> | undefined;
    const count = Math.min(flags.length, positions.length, surfaces.length);
    this.previousPct.length = count;
    for (let car = 0; car < count; car++) {
      const prev = this.previousPct[car];
      const wasIn = this.previousPit[car];
      const from = this.previousSurface[car];
      const pct = flags[car] == null ? NaN : positions[car];
      const inPit = !!flags[car];
      const to = surfaces[car];
      // Native telemetry reuses its buffers. Keep only the scalars we need.
      this.previousPct[car] = pct;
      this.previousPit[car] = inPit;
      this.previousSurface[car] = to;
      if (!this.drivers.has(car)) {
        this.road.clear(car);
        continue;
      }
      const outer = this.road.observe(
        car,
        time,
        dt,
        prev,
        pct,
        from,
        to,
        wasIn,
        inPit,
        this.length
      );
      if (outer) {
        const boundary = (inPit ? this.roadEntry : this.roadExit).observe(
          car,
          outer.time,
          outer.pct,
          this.length
        );
        if (boundary !== undefined) {
          update ??= {};
          update[inPit ? 'pitRoadEntryPct' : 'pitRoadExitPct'] = boundary;
        }
      }
      if (
        wasIn === inPit ||
        !Number.isFinite(prev) ||
        !Number.isFinite(pct) ||
        prev < 0 ||
        prev > 1 ||
        pct < 0 ||
        pct > 1
      )
        continue;
      // LMU changes surface and flag together. iRacing usually reports
      // ApproachingPits on both sides of the speed line.
      const pitSide = inPit ? to : from;
      const trackSide = inPit ? from : to;
      if (
        pitSide !== TrackLocation.ApproachingPits ||
        (trackSide !== TrackLocation.ApproachingPits &&
          trackSide !== TrackLocation.OnTrack)
      )
        continue;
      const step = wrap(pct - prev);
      // Reject stationary flags, reverse travel and tows. Allow 1 m of
      // quantisation on top of a generous 100 m/s upper bound.
      if (step <= 0 || step * this.length > 100 * dt + 1) continue;
      const crossing = (inPit ? this.entry : this.exit).observe(
        car,
        time,
        wrap(prev + step / 2),
        this.length
      );
      if (crossing !== undefined) {
        update ??= {};
        update[inPit ? 'pitEntryPct' : 'pitExitPct'] = crossing;
      }
    }
    return update;
  }
}
