import { TrackLocation } from '@irdashies/types';
import {
  demoCarCommands,
  type ActiveDemoBeat,
  type DemoCarCommand,
  type DemoCarSide,
  type DemoTimeline,
  type DemoWorld,
} from './timeline';

const STEERING_GAIN = 1.2;
const DEFAULT_MAX_PACE = 1.03;
const NO_COMMAND = -1;

export const parseDemoTrackLength = (raw: string | undefined): number => {
  const [value, unit] = raw?.trim().split(/\s+/) ?? [];
  const parsed = Number.parseFloat(value ?? '');
  if (!Number.isFinite(parsed) || parsed <= 0) return 0;
  if (unit === 'km') return parsed * 1000;
  if (unit === 'mi') return parsed * 1609.344;
  return parsed;
};

export const DEMO_LAP_PACE_SPREAD = 0.005;

export const demoLapVariation = (carIdx: number, lap: number): number => {
  const x = Math.sin(carIdx * 12.9898 + lap * 78.233) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
};

export const demoLapPace = (carIdx: number, lap: number): number =>
  1 + demoLapVariation(carIdx, lap) * DEMO_LAP_PACE_SPREAD;

const wrapPct = (delta: number): number =>
  delta > 0.5 ? delta - 1 : delta < -0.5 ? delta + 1 : delta;

interface DemoMotionCars {
  timeline: DemoTimeline;
  trackLength: number;
  playerCarIdx: number;
  paceCarIdx: number;
  carLapDistPcts: number[];
  carLapCompleted: number[];
  carTrackSurfaces: number[];
  carOnPitRoad: boolean[];
  carEstLapSecs: readonly number[];
  carSpeedMultipliers: number[];
}

export class DemoMotion {
  readonly sides: (DemoCarSide | undefined)[];
  private readonly world: DemoWorld;
  private readonly commandSlot: number[];
  private readonly commands: DemoCarCommand[] = [];
  private readonly baseSurfaces: number[];
  private readonly baseOnPitRoad: boolean[];
  private readonly lapPace: number[];

  constructor(private readonly cars: DemoMotionCars) {
    const count = cars.carLapDistPcts.length;
    this.sides = new Array<DemoCarSide | undefined>(count).fill(undefined);
    this.commandSlot = new Array<number>(count).fill(NO_COMMAND);
    this.baseSurfaces = [...cars.carTrackSurfaces];
    this.baseOnPitRoad = [...cars.carOnPitRoad];
    this.lapPace = cars.carLapCompleted.map((lap, carIdx) =>
      demoLapPace(carIdx, lap)
    );
    this.world = {
      trackLength: cars.trackLength,
      playerCarIdx: cars.playerCarIdx,
      paceCarIdx: cars.paceCarIdx,
      carLapDistPct: cars.carLapDistPcts,
      carTrackSurfaces: cars.carTrackSurfaces,
      carOnPitRoad: cars.carOnPitRoad,
      carEstLapSecs: cars.carEstLapSecs,
      escorts: cars.timeline.escorts,
    };
    for (const carIdx of cars.timeline.escorts.keys()) {
      cars.carSpeedMultipliers[carIdx] = 1;
    }
  }

  seedEscorts(playerPct: number, playerLapCompleted: number): void {
    const { cars } = this;
    cars.carLapDistPcts[cars.playerCarIdx] = playerPct;
    for (const [carIdx, offset] of cars.timeline.escorts) {
      const progress =
        playerLapCompleted + playerPct + offset / cars.trackLength;
      cars.carLapCompleted[carIdx] = Math.floor(progress);
      cars.carLapDistPcts[carIdx] = progress - Math.floor(progress);
      cars.carTrackSurfaces[carIdx] = TrackLocation.OnTrack;
      this.baseSurfaces[carIdx] = TrackLocation.OnTrack;
      cars.carOnPitRoad[carIdx] = false;
      this.baseOnPitRoad[carIdx] = false;
    }
  }

  step(
    active: readonly ActiveDemoBeat[],
    playerPctBefore: number,
    playerStep: number,
    dt: number
  ): void {
    const { cars, commands, commandSlot } = this;
    for (const command of commands) commandSlot[command.carIdx] = NO_COMMAND;
    commands.length = 0;
    demoCarCommands(active, this.world, this.record);

    const length = cars.trackLength;
    const playerSpeed = (playerStep * length) / dt;
    for (let carIdx = 0; carIdx < cars.carLapDistPcts.length; carIdx += 1) {
      const pct = cars.carLapDistPcts[carIdx];
      const slot = commandSlot[carIdx];
      const command = slot === NO_COMMAND ? undefined : commands[slot];
      cars.carTrackSurfaces[carIdx] =
        command?.surface ?? this.baseSurfaces[carIdx];
      cars.carOnPitRoad[carIdx] =
        command?.onPitRoad ?? this.baseOnPitRoad[carIdx];
      if (command?.side) this.sides[carIdx] = command.side;
      if (pct < 0 || carIdx === cars.playerCarIdx) continue;

      const ownSpeed =
        (length / cars.carEstLapSecs[carIdx]) *
        cars.carSpeedMultipliers[carIdx] *
        this.lapPace[carIdx];
      let speed: number;
      if (command?.offset !== undefined) {
        const offset = wrapPct(pct - playerPctBefore) * length;
        speed = Math.min(
          Math.max(
            playerSpeed + STEERING_GAIN * (command.offset - offset),
            (command.minPace ?? 0) * ownSpeed
          ),
          (command.maxPace ?? DEFAULT_MAX_PACE) * ownSpeed
        );
      } else if (command?.speed !== undefined) {
        speed = Math.min(command.speed, ownSpeed);
      } else if (command?.pace !== undefined) {
        speed = command.pace * ownSpeed;
      } else if (cars.timeline.escorts.has(carIdx)) {
        speed = playerSpeed;
      } else {
        speed = ownSpeed;
      }

      const next = pct + (speed * dt) / length;
      if (next >= 1) {
        cars.carLapCompleted[carIdx] =
          Math.max(0, cars.carLapCompleted[carIdx]) + 1;
        cars.carLapDistPcts[carIdx] = next % 1;
        this.lapPace[carIdx] = demoLapPace(
          carIdx,
          cars.carLapCompleted[carIdx]
        );
      } else {
        cars.carLapDistPcts[carIdx] = next;
      }
    }
  }

  private readonly record = (command: DemoCarCommand): void => {
    const slot = this.commandSlot[command.carIdx];
    if (slot === undefined) return;
    if (slot === NO_COMMAND) {
      this.commandSlot[command.carIdx] = this.commands.length;
      this.commands.push(command);
    } else {
      this.commands[slot] = command;
    }
  };
}
