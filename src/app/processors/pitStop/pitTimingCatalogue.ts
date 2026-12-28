import { bounds, limits } from '../../../shared/pitTimingCatalogue';
import { createHash } from 'node:crypto';
import type { PitStopModelFile, PitServiceSample } from '@irdashies/types';
import {
  median,
  MAX_LANE_SAMPLE_STATIONARY_SECONDS,
  overheadExclusion,
} from './pitStopModel';
import { serviceKey, timingKey } from './pitTimingLookup';
export { catalogueLane, catalogueService, timingKey } from './pitTimingLookup';

export type TimingSummary = Record<string, { seconds: number; count: number }>;
type Buckets = Map<string, number[]>;
function add(buckets: Buckets, key: string, seconds: number) {
  const range = bounds(key);
  if (
    !range ||
    !Number.isFinite(seconds) ||
    seconds < range.min ||
    seconds > range.max
  )
    return;
  const values = buckets.get(key) ?? [];
  values.push(seconds);
  buckets.set(key, values);
}

function addService(buckets: Buckets, sample: PitServiceSample) {
  const key = serviceKey(sample.carId, sample.ruleSet);
  const {
    stationarySeconds: stopped,
    serviceSeconds,
    fuelSeconds,
    fuelAddedLitres,
    tyresChanged,
  } = sample;
  // Older recordings could not distinguish optional work. Mixed services,
  // partial tyre changes and small top-ups do not isolate a reliable time.
  if (
    !key ||
    sample.fastRepair ||
    sample.optionalRepairSeconds !== 0 ||
    sample.repairSeconds !== 0 ||
    stopped === undefined ||
    !(
      serviceSeconds > 0 &&
      stopped >= serviceSeconds &&
      stopped - serviceSeconds <= 5
    )
  )
    return;
  if (tyresChanged === 15 && fuelAddedLitres === 0 && fuelSeconds === null) {
    add(buckets, 'tyres4:' + key, stopped);
  } else if (
    tyresChanged === 0 &&
    fuelSeconds !== null &&
    fuelSeconds >= 1 &&
    fuelSeconds <= serviceSeconds &&
    fuelAddedLitres >= 5 &&
    fuelAddedLitres <= sample.tankLitres &&
    overheadExclusion(sample) === null
  ) {
    add(buckets, 'fuel10:' + key, (10 * fuelSeconds) / fuelAddedLitres);
    add(buckets, 'overhead:' + key, stopped - fuelSeconds);
  }
}

// Only bucket, median and count leave the installation. Never send an
// individual stop, prediction, car path, driver name or session identifier.
export function summarizeTiming(
  model: PitStopModelFile,
  officialOnly = false
): TimingSummary {
  const buckets: Buckets = new Map();
  for (const samples of Object.values(model.transit)) {
    for (const sample of samples) {
      if (
        (officialOnly && sample.raceKind !== 'official') ||
        sample.source !== 'player' ||
        sample.referenceSeconds === null ||
        sample.referenceSeconds <= 0 ||
        sample.stationarySeconds < 1 ||
        sample.stationarySeconds > MAX_LANE_SAMPLE_STATIONARY_SECONDS
      )
        continue;
      const key = timingKey(
        sample.trackId,
        sample.carClassId,
        sample.pitSpeedLimitKph,
        sample.carId
      );
      const loss =
        sample.windowSeconds -
        sample.stationarySeconds -
        sample.referenceSeconds;
      if (!(loss > 0 && loss < 180)) continue;
      add(buckets, key, loss);
      if (sample.approachSeconds !== undefined)
        add(buckets, 'approach:' + key, sample.approachSeconds);
      if (sample.mergeSeconds !== undefined)
        add(buckets, 'merge:' + key, sample.mergeSeconds);
    }
  }
  for (const samples of Object.values(model.service))
    for (const sample of samples)
      if (
        !officialOnly ||
        (sample.raceKind === 'official' && sample.sessionType === 'Race')
      )
        addService(buckets, sample);
  const summary: TimingSummary = {};
  for (const [key, values] of [...buckets].sort(([a], [b]) =>
    a.localeCompare(b)
  )) {
    const mid = median(values);
    if (mid !== null)
      summary[key] = { seconds: Number(mid.toFixed(2)), count: values.length };
  }
  return summary;
}

interface RaceSummary {
  race: string;
  key: string;
  seconds: number;
  count: number;
}

// A race contributes once per bucket, irrespective of the number of stints
// or spectators. The token lets observers agree on a race without sending
// session, driver, car index or lap identifiers.
export function summarizeObservations(model: PitStopModelFile): RaceSummary[] {
  const races = new Map<string, Map<string, Map<number, number[]>>>();
  for (const samples of Object.values(model.transit)) {
    for (const s of samples) {
      const o = s.observation;
      if (
        s.source !== 'opponent' ||
        s.raceKind !== 'official' ||
        !o ||
        !Number.isSafeInteger(o.subSessionId) ||
        o.subSessionId <= 0 ||
        !Number.isSafeInteger(o.sessionNum) ||
        o.sessionNum < 0 ||
        !Number.isSafeInteger(o.carIdx) ||
        o.carIdx < 0 ||
        o.carIdx >= 64 ||
        !Number.isSafeInteger(o.lap) ||
        o.lap < 1 ||
        !s.referenceSeconds ||
        s.referenceSeconds <= 0 ||
        s.stationarySeconds < 1 ||
        s.stationarySeconds > MAX_LANE_SAMPLE_STATIONARY_SECONDS
      )
        continue;
      const key = timingKey(
        s.trackId,
        s.carClassId,
        s.pitSpeedLimitKph,
        s.carId
      );
      const loss = s.windowSeconds - s.stationarySeconds - s.referenceSeconds;
      if (bounds(key) !== limits.lane || !(loss > 0 && loss < 180)) continue;
      const id = o.subSessionId + ':' + o.sessionNum;
      const race = races.get(id) ?? new Map<string, Map<number, number[]>>();
      const cars = race.get(key) ?? new Map<number, number[]>();
      const values = cars.get(o.carIdx) ?? [];
      values.push(loss);
      cars.set(o.carIdx, values);
      race.set(key, cars);
      races.set(id, race);
    }
  }
  const summary: RaceSummary[] = [];
  for (const [id, groups] of races) {
    const race = createHash('sha256')
      .update('irdashies-lane:' + id)
      .digest('hex')
      .slice(0, 24);
    for (const [key, cars] of groups) {
      const values = [...cars.values()].map((v) => median(v) as number);
      const mid = median(values);
      if (mid === null) continue;
      const agreed = values.filter(
        (v) => Math.abs(v - mid) <= limits.lane.tolerance
      );
      if (agreed.length < 3 || agreed.length < values.length * 0.75) continue;
      summary.push({
        race,
        key,
        seconds: Number((median(agreed) ?? mid).toFixed(2)),
        count: agreed.length,
      });
    }
  }
  return summary.sort(
    (a, b) => a.race.localeCompare(b.race) || a.key.localeCompare(b.key)
  );
}
