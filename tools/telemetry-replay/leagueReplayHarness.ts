import type { League, Session, Telemetry } from '@irdashies/types';
import {
  createLeagueAdapter,
  setLeagueSettings,
} from '../../src/app/league/leagueRuntime';
import {
  leagueViewOf,
  leagueLapHistory,
} from '../../src/frontend/context/SessionStore/leagueView';
import { StandingsProcessor } from '../../src/app/processors/StandingsProcessor';
import { FuelProjectionProcessor } from '../../src/app/processors/FuelProjectionProcessor';
import { LapTimesProcessor } from '../../src/app/processors/LapTimesProcessor';
import { SessionTimingProcessor } from '../../src/app/processors/SessionTimingProcessor';
import { SessionBarProcessor } from '../../src/app/processors/SessionBarProcessor';
import { ReferenceLapProcessor } from '../../src/app/processors/ReferenceLapProcessor';
import { RelativeGapProcessor } from '../../src/app/processors/RelativeGapProcessor';
import { LapHistoryProcessor } from '../../src/app/processors/LapHistoryProcessor';
import { PitStopProcessor } from '../../src/app/processors/PitStopProcessor';
import { IncidentProcessor } from '../../src/app/processors/IncidentProcessor';

const createPipeline = () => {
  let elapsed = 0;
  const lapTimes = new LapTimesProcessor();
  const referenceLaps = new ReferenceLapProcessor({
    load: () => null,
    save: () => undefined,
  });
  const processors = {
    standings: new StandingsProcessor(),
    fuel: new FuelProjectionProcessor({ clock: () => elapsed }),
    lapTimes,
    timing: new SessionTimingProcessor(() => lapTimes.snapshot().lapTimes),
    bar: new SessionBarProcessor(),
    referenceLaps,
    relative: new RelativeGapProcessor(referenceLaps),
    lapHistory: new LapHistoryProcessor(),
    pitStops: new PitStopProcessor(),
    incidents: new IncidentProcessor(),
  };
  const all = Object.values(processors);
  return {
    processors,
    init(session: Session) {
      for (const processor of all) processor.init(session);
    },
    frame(telemetry: Telemetry, elapsedMs: number) {
      elapsed = elapsedMs;
      for (const processor of all) processor.onFrame(telemetry);
    },
    disconnect() {
      for (const processor of all)
        processor.onLifecycle?.({ type: 'disconnect' });
    },
  };
};

const json = (value: unknown) => JSON.stringify(value);

interface Failure {
  count: number;
  first?: string;
}

export interface LeagueReplayResult {
  frames: number;
  hiddenCount: number;
  leagueClassCounts: Record<string, number>;
  hiddenLeaderFrames: number;
  checks: Record<string, number>;
  failures: string[];
}

/**
 * Runs the same frames twice, once as the sim sent them and once through
 * league mode, and checks that everything following the real race matches
 * while the league view stays consistent.
 */
export const createLeagueReplayHarness = (league: League) => {
  setLeagueSettings({
    enabled: true,
    activeLeagueId: league.id,
    leagues: [league],
  });
  const adapter = createLeagueAdapter();
  const base = createPipeline();
  const leaguePipeline = createPipeline();
  const failures = new Map<string, Failure>();
  const checks = new Map<string, number>();
  let leagueSession: Session | undefined;
  let rawSession: Session | undefined;
  let hiddenLeaderFrames = 0;
  let frames = 0;

  const check = (name: string, ok: boolean, detail: () => string) => {
    checks.set(name, (checks.get(name) ?? 0) + 1);
    if (ok) return;
    const failure = failures.get(name) ?? { count: 0 };
    failure.count += 1;
    if (!failure.first) failure.first = `frame ${frames}: ${detail()}`;
    failures.set(name, failure);
  };

  return {
    session(raw: Session) {
      rawSession = raw;
      leagueSession = adapter.session(raw);
      base.init(raw);
      leaguePipeline.init(leagueSession);
    },
    frame(plain: Telemetry, rewritten: Telemetry, elapsedMs: number) {
      frames += 1;
      adapter.frame(rewritten);
      base.frame(plain, elapsedMs);
      leaguePipeline.frame(rewritten, elapsedMs);
      if (!leagueSession || !rawSession) return;
      const hidden = new Set(
        (leagueSession.DriverInfo?.LeagueHiddenDrivers ?? []).map(
          (driver) => driver.CarIdx
        )
      );
      const rawPositions = plain.CarIdxPosition?.value ?? [];
      const positions = rewritten.CarIdxPosition?.value ?? [];
      const classes = rewritten.CarIdxClass?.value ?? [];
      const classPositions = rewritten.CarIdxClassPosition?.value ?? [];

      check(
        'sim positions kept next to the league ones',
        rewritten.LeagueSimCarIdxPosition?.value ===
          plain.CarIdxPosition?.value &&
          rewritten.LeagueSimCarIdxClassPosition?.value ===
            plain.CarIdxClassPosition?.value,
        () => 'LeagueSim cells differ from the raw cells'
      );
      const realLeader = rawPositions.indexOf(1);
      if (realLeader >= 0 && hidden.has(realLeader)) hiddenLeaderFrames += 1;
      check(
        'hidden cars have no position or class',
        [...hidden].every(
          (carIdx) => positions[carIdx] === 0 && classes[carIdx] === -1
        ),
        () =>
          json(
            [...hidden].map((carIdx) => [
              carIdx,
              positions[carIdx],
              classes[carIdx],
            ])
          )
      );
      const shown = positions
        .map((position, carIdx) => ({ position, carIdx }))
        .filter(({ position }) => position > 0)
        .sort((a, b) => a.position - b.position);
      check(
        'shown positions run 1..N without gaps',
        shown.every(({ position }, index) => position === index + 1),
        () => json(shown.map(({ position }) => position))
      );
      const perClass = new Map<number, number[]>();
      for (const { carIdx } of shown) {
        const list = perClass.get(classes[carIdx]) ?? [];
        list.push(classPositions[carIdx]);
        perClass.set(classes[carIdx], list);
      }
      check(
        'league class positions run 1..N per class',
        [...perClass.values()].every((list) =>
          list.every((position, index) => position === index + 1)
        ),
        () => json([...perClass])
      );

      const b = base.processors;
      const l = leaguePipeline.processors;
      check(
        'session timing follows the real race',
        json(b.timing.snapshot()) === json(l.timing.snapshot()),
        () => `${json(b.timing.snapshot())} vs ${json(l.timing.snapshot())}`
      );
      check(
        'fuel projection follows the real race',
        json(b.fuel.snapshot()) === json(l.fuel.snapshot()),
        () => 'fuel snapshots differ'
      );
      check(
        'race finish timing follows the real race',
        json(b.standings.snapshot().finalRaceTiming) ===
          json(l.standings.snapshot().finalRaceTiming),
        () => 'finalRaceTiming differs'
      );
      check(
        'session bar SOF rates the sim class',
        b.bar.snapshot().playerStrengthOfField ===
          l.bar.snapshot().playerStrengthOfField,
        () =>
          `${b.bar.snapshot().playerStrengthOfField} vs ${l.bar.snapshot().playerStrengthOfField}`
      );
      const baseHistory = b.lapHistory.snapshot();
      const leagueHistory = l.lapHistory.snapshot();
      check(
        'lap history records sim values',
        json([
          baseHistory.count,
          baseHistory.lap,
          baseHistory.classPosition,
          baseHistory.flags,
        ]) ===
          json([
            leagueHistory.count,
            leagueHistory.lap,
            leagueHistory.classPosition,
            leagueHistory.flags,
          ]),
        () => 'lap history buffers differ'
      );
      check(
        'lap history records overall positions under league mode',
        leagueHistory.position !== undefined &&
          baseHistory.position === undefined,
        () => 'position array missing or present in the baseline'
      );
      const persisted = (processor: ReferenceLapProcessor) =>
        processor
          .snapshot()
          .persistedLaps.map(([classId, lap]) => [
            classId,
            lap.finishTime - lap.startTime,
          ]);
      check(
        'reference laps are kept per sim class',
        json(persisted(b.referenceLaps)) === json(persisted(l.referenceLaps)),
        () =>
          `${json(persisted(b.referenceLaps))} vs ${json(persisted(l.referenceLaps))}`
      );
      const baseDeltas = b.relative.snapshot().deltas;
      const leagueDeltas = l.relative.snapshot().deltas;
      check(
        'relative gaps of shown cars match',
        shown.every(
          ({ carIdx }) => baseDeltas[carIdx] === leagueDeltas[carIdx]
        ),
        () => 'a shown car has a different relative gap'
      );
      const stops = (processor: PitStopProcessor) =>
        processor
          .snapshot()
          .stops.map((stop) => [
            stop.carIdx,
            stop.lap,
            stop.entryTime,
            stop.exitTime,
            stop.classPositionIn,
            stop.classPositionOut,
            stop.driverNameIn,
          ]);
      check(
        'pit stops record sim values',
        json(stops(b.pitStops)) === json(stops(l.pitStops)),
        () => 'pit stop records differ'
      );
      const incidents = (processor: IncidentProcessor) =>
        processor
          .snapshot()
          .map((incident) => [
            incident.carIdx,
            incident.type,
            incident.driverName,
          ]);
      check(
        'incidents are detected for every car, under real names',
        json(incidents(b.incidents)) === json(incidents(l.incidents)),
        () =>
          `${json(incidents(b.incidents))} vs ${json(incidents(l.incidents))}`
      );
      if (frames % 600 === 0) {
        const view = leagueViewOf(
          leagueSession.DriverInfo?.Drivers,
          leagueSession.DriverInfo?.LeagueHiddenDrivers
        );
        if (view) {
          const rebuilt = leagueLapHistory(leagueHistory, view);
          const byLap = new Map<string, number[]>();
          for (let carIdx = 0; carIdx < rebuilt.carCount; carIdx += 1) {
            const count = Math.min(rebuilt.count[carIdx], rebuilt.capacity);
            for (let index = 0; index < count; index += 1) {
              const slot =
                carIdx * rebuilt.capacity +
                ((rebuilt.start[carIdx] + index) % rebuilt.capacity);
              if (!view.classOf.has(carIdx) || !(rebuilt.position?.[slot] ?? 0))
                continue;
              const key = `${rebuilt.lap[slot]}:${view.classOf.get(carIdx)}`;
              const list = byLap.get(key) ?? [];
              list.push(rebuilt.classPosition[slot]);
              byLap.set(key, list);
            }
          }
          check(
            'rebuilt lap chart ranks each league class 1..N per lap',
            [...byLap.values()].every((list) =>
              list
                .sort((a, x) => a - x)
                .every((position, index) => position === index + 1)
            ),
            () => json([...byLap].slice(0, 5))
          );
        }
      }
    },
    disconnect() {
      base.disconnect();
      leaguePipeline.disconnect();
      adapter.reset();
    },
    result(): LeagueReplayResult {
      const leagueClassCounts: Record<string, number> = {};
      for (const driver of leagueSession?.DriverInfo?.Drivers ?? []) {
        if (driver.CarIsPaceCar || driver.IsSpectator) continue;
        const name = String(driver.CarClassShortName ?? '');
        leagueClassCounts[name] = (leagueClassCounts[name] ?? 0) + 1;
      }
      return {
        frames,
        hiddenCount:
          leagueSession?.DriverInfo?.LeagueHiddenDrivers?.length ?? 0,
        leagueClassCounts,
        hiddenLeaderFrames,
        checks: Object.fromEntries(checks),
        failures: [...failures].map(
          ([name, failure]) =>
            `${name} (${failure.count} of ${checks.get(name)}): ${failure.first}`
        ),
      };
    },
  };
};
