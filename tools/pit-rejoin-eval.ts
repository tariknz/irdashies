import { readFileSync } from 'node:fs';
import type { Session } from '@irdashies/types';
import {
  PitStopEstimateProcessor,
  memoryOverlay,
} from '../src/app/processors/PitStopEstimateProcessor';
import { ReferenceLapProcessor } from '../src/app/processors/ReferenceLapProcessor';
import { LapTimesProcessor } from '../src/app/processors/LapTimesProcessor';
import {
  takeTick,
  iracingFrameClock,
  type TickSchedule,
} from '../src/app/processors/ProcessorHost';
import {
  parseSession,
  telemetryFrom,
} from './telemetry-replay/processorInputs';
import { validateReplay } from './telemetry-replay/validator';
import {
  RejoinEval,
  summariseRejoins,
  type RejoinResult,
} from './telemetry-replay/pitRejoinEval';

const variables = [
  'SessionTime',
  'SessionTick',
  'SessionState',
  'SessionNum',
  'SessionFlags',
  'CarIdxLapDistPct',
  'CarIdxLap',
  'CarIdxLastLapTime',
  'CarIdxLapCompleted',
  'CarIdxOnPitRoad',
  'CarIdxTrackSurface',
  'PitSvFlags',
  'PitSvFuel',
  'PitstopActive',
  'FuelLevel',
  'PitRepairLeft',
  'PitOptRepairLeft',
  'FastRepairUsed',
  'PlayerCarTowTime',
  'Gear',
  'IsOnTrack',
  'Speed',
];

const tracks: Record<string, { pitentry?: number; pitexit?: number }> =
  JSON.parse(
    readFileSync('src/frontend/assets/data/tracks-bundle.json', 'utf8')
  ).tracks;

async function evaluate(path: string) {
  const evaluator = new RejoinEval();
  const references = new ReferenceLapProcessor({
    load: () => null,
    save: () => undefined,
  });
  const laps = new LapTimesProcessor();
  let session: Session | undefined,
    schedule: TickSchedule = {},
    time = 0;
  const processor = new PitStopEstimateProcessor({
    persistence: memoryOverlay({
      read: () => ({
        version: 1,
        transit: {},
        service: {},
        order: [],
        overrides: {},
      }),
      addTransit: () => undefined,
      addService: () => undefined,
    }),
    referenceLaps: () => references.snapshot(),
    lapTimes: () => laps.snapshot(),
    fuel: () => undefined,
    now: () => Math.round(time * 1000),
    report: (r) => evaluator.finish(r),
    pitLane: async (_, layout) => {
      const track = tracks[layout];
      return track
        ? {
            lovely: {
              pitEntryPct: track.pitentry ?? null,
              pitExitPct: track.pitexit ?? null,
            },
          }
        : null;
    },
  });
  const processors = [references, laps, processor];
  await validateReplay({
    path,
    probes: [
      {
        name: 'pit-rejoin',
        schemaVersion: 1,
        variables,
        onSessionInfo(yaml) {
          if (!session)
            for (const p of processors)
              p.onLifecycle({ type: 'enter', replay: false });
          session = parseSession(yaml);
          for (const p of processors) p.init(session);
        },
        onDisconnect() {
          for (const p of processors) p.onLifecycle({ type: 'disconnect' });
          evaluator.reset();
          session = undefined;
          schedule = {};
        },
        onFrame(values) {
          if (!session) return null;
          const frame = telemetryFrom(values);
          // validateReplay encodes SDK boolean arrays as zeroes and ones.
          frame.CarIdxOnPitRoad.value =
            frame.CarIdxOnPitRoad.value.map(Boolean);
          time = Number(values.SessionTime);
          references.onFrame(frame);
          laps.onFrame(frame);
          if (!takeTick(schedule, 10, iracingFrameClock(frame))) return null;
          processor.onFrame(frame);
          const snapshot = processor.snapshot();
          evaluator.observe(session, frame, snapshot);
          return snapshot.version;
        },
      },
    ],
  });
  return evaluator.results;
}

async function main() {
  const paths = process.argv.slice(2);
  if (!paths.length)
    throw Error('Usage: npm run pit:eval -- <race.irdt | results.json> [...]');
  const results: RejoinResult[] = [];
  for (const path of paths) {
    const rows: RejoinResult[] | { results: RejoinResult[] } = path.endsWith(
      '.json'
    )
      ? JSON.parse(readFileSync(path, 'utf8'))
      : await evaluate(path);
    results.push(...(Array.isArray(rows) ? rows : rows.results));
  }
  const scores = summariseRejoins(results);
  console.log(
    JSON.stringify(
      {
        baseline:
          'JRT-style distance lookback using the same entry loss. Reconstructed from static analysis.',
        checkpoint:
          'Class race order at the end of the post-exit measurement window',
        trafficChanges: results.reduce(
          (totals, r) => {
            if (!r.excluded.length) {
              totals.live += r.liveChanges;
              totals.displayed += r.displayChanges;
            }
            return totals;
          },
          { live: 0, displayed: 0 }
        ),
        scores,
        results,
      },
      null,
      2
    )
  );
  if (!scores[0].stops) process.exitCode = 1;
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
