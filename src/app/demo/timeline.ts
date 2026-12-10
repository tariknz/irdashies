import type { Session, Telemetry, TrackLocation } from '@irdashies/types';

export type DemoTelemetryPatch = {
  [K in keyof Telemetry]?: NonNullable<Telemetry[K]>['value'];
};

export interface DemoBeatContext {
  loop: number;
  loopTime: number;
  beatTime: number;
  progress: number;
}

export type DemoCarSide = 'left' | 'right';

export interface DemoCarCommand {
  carIdx: number;
  offset?: number;
  pace?: number;
  minPace?: number;
  maxPace?: number;
  speed?: number;
  side?: DemoCarSide;
  surface?: TrackLocation;
  onPitRoad?: boolean;
}

export interface DemoWorld {
  trackLength: number;
  playerCarIdx: number;
  carLapDistPct: readonly number[];
  carTrackSurfaces: readonly number[];
  carOnPitRoad: readonly boolean[];
  carEstLapSecs: readonly number[];
  paceCarIdx: number;
  escorts: ReadonlyMap<number, number>;
}

export interface DemoBeat {
  id: string;
  start: number;
  duration: number;
  telemetry?: (
    frame: Readonly<Telemetry>,
    context: DemoBeatContext
  ) => DemoTelemetryPatch;
  session?: (session: Session, context: DemoBeatContext) => Session;
  playerPace?: (context: DemoBeatContext) => number;
  playerRefuel?: (context: DemoBeatContext) => number;
  cars?: (
    world: DemoWorld,
    context: DemoBeatContext
  ) => readonly DemoCarCommand[];
}

export interface DemoTimeline {
  loopSeconds: number;
  beats: readonly DemoBeat[];
  escorts: ReadonlyMap<number, number>;
}

export interface ActiveDemoBeat {
  beat: DemoBeat;
  context: DemoBeatContext;
}

export const NO_DEMO_COMMANDS: readonly DemoCarCommand[] = [];

export function defineDemoTimeline(
  loopSeconds: number,
  beats: readonly DemoBeat[],
  escorts: ReadonlyMap<number, number> = new Map()
): DemoTimeline {
  if (!Number.isFinite(loopSeconds) || loopSeconds <= 0) {
    throw new Error(`Demo loop length must be positive, got ${loopSeconds}`);
  }
  const ids = new Set<string>();
  for (const beat of beats) {
    if (ids.has(beat.id)) {
      throw new Error(`Demo beat '${beat.id}' is defined twice`);
    }
    ids.add(beat.id);
    if (
      !Number.isFinite(beat.start) ||
      !Number.isFinite(beat.duration) ||
      beat.start < 0 ||
      beat.duration <= 0 ||
      beat.start + beat.duration > loopSeconds
    ) {
      throw new Error(
        `Demo beat '${beat.id}' must start at 0 or later and end within the ${loopSeconds}s loop`
      );
    }
  }
  return {
    loopSeconds,
    beats: [...beats].sort((a, b) => a.start - b.start),
    escorts,
  };
}

export function demoTrackOffset(world: DemoWorld, carIdx: number): number {
  let delta =
    world.carLapDistPct[carIdx] - world.carLapDistPct[world.playerCarIdx];
  if (delta > 0.5) delta -= 1;
  else if (delta < -0.5) delta += 1;
  return delta * world.trackLength;
}

const newActiveBeat = (beat: DemoBeat): ActiveDemoBeat => ({
  beat,
  context: { loop: 0, loopTime: 0, beatTime: 0, progress: 0 },
});

function collectActiveBeats(
  timeline: DemoTimeline,
  elapsed: number,
  into: ActiveDemoBeat[],
  slotFor: (beat: DemoBeat) => ActiveDemoBeat
): ActiveDemoBeat[] {
  const { loopSeconds } = timeline;
  const loop = Math.floor(elapsed / loopSeconds);
  const loopTime = elapsed - loop * loopSeconds;
  into.length = 0;
  for (const beat of timeline.beats) {
    const beatTime = loopTime - beat.start;
    if (beatTime < 0 || beatTime >= beat.duration) continue;
    const slot = slotFor(beat);
    slot.context.loop = loop;
    slot.context.loopTime = loopTime;
    slot.context.beatTime = beatTime;
    slot.context.progress = beatTime / beat.duration;
    into.push(slot);
  }
  return into;
}

export function activeDemoBeats(
  timeline: DemoTimeline,
  elapsed: number
): ActiveDemoBeat[] {
  return collectActiveBeats(timeline, elapsed, [], newActiveBeat);
}

export function createActiveDemoBeats(): (
  timeline: DemoTimeline,
  elapsed: number
) => readonly ActiveDemoBeat[] {
  const active: ActiveDemoBeat[] = [];
  const slots = new Map<DemoBeat, ActiveDemoBeat>();
  const slotFor = (beat: DemoBeat) => {
    let slot = slots.get(beat);
    if (!slot) {
      slot = newActiveBeat(beat);
      slots.set(beat, slot);
    }
    return slot;
  };
  return (timeline, elapsed) =>
    collectActiveBeats(timeline, elapsed, active, slotFor);
}

export function demoPlayerPace(active: readonly ActiveDemoBeat[]): number {
  let pace = 1;
  for (const { beat, context } of active) {
    if (beat.playerPace) pace *= beat.playerPace(context);
  }
  return pace;
}

export function demoPlayerRefuel(active: readonly ActiveDemoBeat[]): number {
  let litresPerSecond = 0;
  for (const { beat, context } of active) {
    if (beat.playerRefuel) litresPerSecond += beat.playerRefuel(context);
  }
  return litresPerSecond;
}

export function demoCarCommands(
  active: readonly ActiveDemoBeat[],
  world: DemoWorld,
  apply: (command: DemoCarCommand) => void
): void {
  for (const { beat, context } of active) {
    if (!beat.cars) continue;
    for (const command of beat.cars(world, context)) apply(command);
  }
}

export function applyDemoTelemetry(
  timeline: DemoTimeline,
  frame: Telemetry,
  elapsed: number
): Telemetry {
  return patchDemoTelemetry(activeDemoBeats(timeline, elapsed), frame);
}

export function patchDemoTelemetry(
  active: readonly ActiveDemoBeat[],
  frame: Telemetry
): Telemetry {
  let next: Telemetry | undefined;
  for (const { beat, context } of active) {
    if (!beat.telemetry) continue;
    const patch = beat.telemetry(next ?? frame, context);
    const keys = Object.keys(patch) as (keyof Telemetry)[];
    if (!keys.length) continue;
    next ??= { ...frame };
    const cells = next as Record<string, unknown>;
    for (const key of keys) {
      cells[key] = { ...frame[key], value: patch[key] };
    }
  }
  return next ?? frame;
}

export interface DemoTelemetryPatcher {
  apply(active: readonly ActiveDemoBeat[], frame: Telemetry): Telemetry;
  base<Key extends keyof Telemetry>(frame: Telemetry, key: Key): Telemetry[Key];
}

export function createDemoTelemetryPatcher(): DemoTelemetryPatcher {
  const keys: string[] = [];
  const patchedCells: unknown[] = [];
  const baseCells: unknown[] = [];
  let patchedFrame: Telemetry | undefined;
  return {
    apply(active, frame) {
      const cells = frame as unknown as Record<string, unknown>;
      for (let index = 0; index < keys.length; index += 1) {
        if (cells[keys[index]] === patchedCells[index]) {
          cells[keys[index]] = baseCells[index];
        }
      }
      keys.length = 0;
      patchedCells.length = 0;
      baseCells.length = 0;
      patchedFrame = frame;
      for (const { beat, context } of active) {
        if (!beat.telemetry) continue;
        const patch = beat.telemetry(frame, context);
        for (const key in patch) {
          let index = keys.indexOf(key);
          if (index < 0) {
            index = keys.length;
            keys.push(key);
            baseCells.push(cells[key]);
          }
          const cell = {
            ...(baseCells[index] as object),
            value: patch[key as keyof DemoTelemetryPatch],
          };
          patchedCells[index] = cell;
          cells[key] = cell;
        }
      }
      return frame;
    },
    base(frame, key) {
      const index = frame === patchedFrame ? keys.indexOf(key) : -1;
      return (
        index < 0 ? frame[key] : baseCells[index]
      ) as Telemetry[typeof key];
    },
  };
}

export function applyDemoSession(
  timeline: DemoTimeline,
  session: Session,
  elapsed: number
): Session {
  let next = session;
  for (const { beat, context } of activeDemoBeats(timeline, elapsed)) {
    if (beat.session) next = beat.session(next, context);
  }
  return next;
}
