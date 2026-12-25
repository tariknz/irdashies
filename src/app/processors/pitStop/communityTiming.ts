import type { PitStopModelFile, PitServiceSample } from '@irdashies/types';
import {
  median,
  MAX_LANE_SAMPLE_STATIONARY_SECONDS,
  overheadExclusion,
} from './pitStopModel';
import { ruleFamilyFromTag } from './pitServiceRules';

export type TimingSummary = Record<string, { seconds: number; count: number }>;
export type CommunityTable = Record<
  string,
  { seconds: number; spread: number; contributors: number }
>;

export const timingKey = (
  track: number,
  carClass: number,
  kph: number,
  car?: number
) =>
  [track, carClass === 0 ? 'car-' + car : carClass, Math.round(kph * 10)].join(
    ':'
  );

// Never send a free-form asset tag or assume every unknown tag is default.
function serviceKey(car: number, tag: string) {
  const family = ruleFamilyFromTag(tag);
  if (tag !== family) return null;
  return family + ':' + car;
}

export function communityService(
  table: CommunityTable,
  car: number,
  tag: string
) {
  const key = serviceKey(car, tag);
  if (!key) return;
  return {
    tenLitreSeconds: table['fuel10:' + key]?.seconds,
    overheadSeconds: table['overhead:' + key]?.seconds,
    fourTyreStopSeconds: table['tyres4:' + key]?.seconds,
  };
}

// All values are seconds. Fuel is normalised to ten litres. The tyre
// observation includes the hold and is independent of the local model.
const limits = {
  lane: { min: 0.01, max: 179.99, tolerance: 5, floor: 2 },
  fuel10: { min: 0.5, max: 30, tolerance: 0.5, floor: 0.1 },
  overhead: { min: 0, max: 5, tolerance: 1, floor: 0.25 },
  tyres4: { min: 5, max: 90, tolerance: 3, floor: 1 },
};
function bounds(key: string) {
  if (/^[1-9]\d{0,7}:(?:car-)?[1-9]\d{0,7}:[1-9]\d{1,3}$/.test(key))
    return limits.lane;
  const match =
    /^(fuel10|overhead|tyres4):(default|imsa|nec|dtm):[1-9]\d{0,7}$/.exec(key);
  return match ? limits[match[1] as keyof typeof limits] : null;
}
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
  services = true
): TimingSummary {
  const buckets: Buckets = new Map();
  for (const samples of Object.values(model.transit)) {
    for (const sample of samples) {
      if (
        sample.source !== 'player' ||
        // The original lane pilot never included a car ID.
        (!services && sample.carClassId === 0) ||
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
      add(
        buckets,
        key,
        sample.windowSeconds -
          sample.stationarySeconds -
          sample.referenceSeconds
      );
    }
  }
  if (services) {
    for (const samples of Object.values(model.service ?? {}))
      for (const sample of samples) addService(buckets, sample);
  }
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

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

// PostHog exports, oldest first unless all events have timestamps. Each
// installation replaces its previous snapshot, even when a bucket disappears.
export function aggregateTiming(events: readonly unknown[]): CommunityTable {
  const latest = new Map<
    string,
    { time: number; rows: Record<string, unknown>; pilot: boolean }
  >();
  for (const event of events) {
    if (
      !record(event) ||
      (event.event !== undefined && event.event !== 'pit_timing_summary') ||
      typeof event.distinct_id !== 'string' ||
      !event.distinct_id.trim() ||
      !record(event.properties)
    )
      continue;
    const { timings, schema } = event.properties;
    if (
      !record(timings) ||
      (schema !== undefined && schema !== 1 && schema !== 2)
    )
      continue;
    const time =
      typeof event.timestamp === 'string' ? Date.parse(event.timestamp) : 0;
    if (
      !Number.isFinite(time) ||
      (latest.get(event.distinct_id)?.time ?? 0) > time
    )
      continue;
    latest.set(event.distinct_id, { time, rows: timings, pilot: schema !== 2 });
  }
  const buckets: Buckets = new Map();
  for (const { rows, pilot } of latest.values()) {
    for (const [key, row] of Object.entries(rows)) {
      if (
        !record(row) ||
        typeof row.seconds !== 'number' ||
        typeof row.count !== 'number' ||
        !Number.isSafeInteger(row.count) ||
        row.count < 1 ||
        (pilot && (bounds(key) !== limits.lane || key.includes('car-')))
      )
        continue;
      add(buckets, key, row.seconds);
    }
  }
  const result: CommunityTable = {};
  for (const [key, values] of [...buckets].sort(([a], [b]) =>
    a.localeCompare(b)
  )) {
    const range = bounds(key);
    if (!range) continue;
    const mid = median(values);
    if (mid === null) continue;
    const agreed = values.filter(
      (value) => Math.abs(value - mid) <= range.tolerance
    );
    if (agreed.length < 5 || agreed.length < values.length * 0.75) continue;
    const seconds = median(agreed) ?? mid;
    const spread = agreed.reduce(
      (max, x) => Math.max(max, Math.abs(x - seconds)),
      range.floor
    );
    result[key] = {
      seconds: Number(seconds.toFixed(3)),
      spread: Number(spread.toFixed(3)),
      contributors: agreed.length,
    };
  }
  return result;
}
