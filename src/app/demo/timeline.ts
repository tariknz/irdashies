import type { Session, Telemetry } from '@irdashies/types';

export type DemoTelemetryPatch = {
  [K in keyof Telemetry]?: NonNullable<Telemetry[K]>['value'];
};

export interface DemoBeatContext {
  loop: number;
  loopTime: number;
  beatTime: number;
  progress: number;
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
}

export interface DemoTimeline {
  loopSeconds: number;
  beats: readonly DemoBeat[];
}

export interface ActiveDemoBeat {
  beat: DemoBeat;
  context: DemoBeatContext;
}

export function defineDemoTimeline(
  loopSeconds: number,
  beats: readonly DemoBeat[]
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
  };
}

export function activeDemoBeats(
  timeline: DemoTimeline,
  elapsed: number
): ActiveDemoBeat[] {
  const { loopSeconds } = timeline;
  const loop = Math.floor(elapsed / loopSeconds);
  const loopTime = elapsed - loop * loopSeconds;
  const active: ActiveDemoBeat[] = [];
  for (const beat of timeline.beats) {
    const beatTime = loopTime - beat.start;
    if (beatTime < 0 || beatTime >= beat.duration) continue;
    active.push({
      beat,
      context: {
        loop,
        loopTime,
        beatTime,
        progress: beatTime / beat.duration,
      },
    });
  }
  return active;
}

export function applyDemoTelemetry(
  timeline: DemoTimeline,
  frame: Telemetry,
  elapsed: number
): Telemetry {
  let next: Telemetry | undefined;
  for (const { beat, context } of activeDemoBeats(timeline, elapsed)) {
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
