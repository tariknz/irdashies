import {
  bounds,
  limits,
  type PitTimingCatalogue,
} from '../../../shared/pitTimingCatalogue';
import { createHash } from 'node:crypto';
import type { PitStopModelFile, PitServiceSample } from '@irdashies/types';
import {
  median,
  MAX_LANE_SAMPLE_STATIONARY_SECONDS,
  overheadExclusion,
} from './pitStopModel';
import { ruleFamilyFromTag } from './pitServiceRules';

export type TimingSummary = Record<string, { seconds: number; count: number }>;
export const timingKey = (
  track: number,
  carClass: number,
  kph: number,
  car?: number
) =>
  [track, carClass === 0 ? 'car-' + car : carClass, Math.round(kph * 10)].join(
    ':'
  );

// iRacing car IDs grouped by the classes used in the lane catalogue. A
// single-class AI grid can report class 0 for every car. Only infer a class
// for a seed lookup, never for race order, driver votes or observations.
const aiClasses = new Map<number, number>();
for (const [classId, cars] of [
  [100, [92, 93, 102, 109, 127]], // GTE
  [2523, [128]], // Dallara P217
  [2708, [132, 156, 169, 173, 176, 184, 185, 188, 194, 206, 220]], // GT3
  [3188, [148]], // FIA F4
  [4012, [160]], // GR86
  [4018, [165]], // Ligier JS P320
  [4029, [159, 168, 170, 174, 196, 212]], // GTP
] as const) {
  for (const car of cars) aiClasses.set(car, classId);
}

// Keys use tenths of a km/h. A whole-number session limit can differ from
// a converted catalogue limit by up to half a km/h. Bound the lookup to
// eleven keys and decline an ambiguous nearest match.
function laneSeed(table: PitTimingCatalogue, prefix: string, kph: number) {
  const speed = Math.round(kph * 10);
  const exact = table[prefix + speed];
  if (exact?.source === 'baseline') return exact;
  let closest: PitTimingCatalogue[string] | undefined;
  let distance = Infinity;
  for (let offset = -5; offset <= 5; offset++) {
    if (!offset) continue;
    const candidate = table[prefix + (speed + offset)];
    if (candidate?.source !== 'baseline') continue;
    const delta = Math.abs(kph * 10 - (speed + offset));
    if (delta > 5 || delta > distance) continue;
    closest = delta === distance ? undefined : candidate;
    distance = delta;
  }
  return closest;
}

export function catalogueLane(
  table: PitTimingCatalogue,
  track: number,
  carClass: number,
  kph: number,
  car: number,
  aiRuleSet?: string
) {
  const key = timingKey(track, carClass, kph, car);
  const exact = table[key];
  let baseline = exact?.source === 'baseline' ? exact : undefined;
  if (!exact && kph > 0 && Number.isFinite(kph)) {
    const group =
      carClass === 0 && aiRuleSet !== undefined ? aiClasses.get(car) : carClass;
    // IMSA GT3 excludes the Audi R8 EVO II (176). Prefer its series-specific
    // estimate for eligible cars, then the general GT3 class.
    if (carClass === 0 && group === 2708 && car !== 176 && aiRuleSet === 'imsa')
      baseline = laneSeed(table, track + ':4011:', kph);
    if (group) baseline ??= laneSeed(table, track + ':' + group + ':', kph);
    baseline ??= laneSeed(table, 'layout:' + track + ':', kph);
  }
  return {
    catalogue:
      exact && !exact.source
        ? {
            ...exact,
            approachSeconds: table['approach:' + key]?.seconds,
            mergeSeconds: table['merge:' + key]?.seconds,
          }
        : undefined,
    catalogueObserved: table['observed:' + key],
    baseline,
  };
}

// Never send a free-form asset tag or assume every unknown tag is default.
function serviceKey(car: number, tag: string) {
  const family = ruleFamilyFromTag(tag);
  if (tag !== family) return null;
  return family + ':' + car;
}

export function catalogueService(
  table: PitTimingCatalogue,
  car: number,
  tag: string
) {
  const key = serviceKey(car, tag);
  if (!key) return;
  const fuel = table['fuel10:' + key];
  const tyres = table['tyres4:' + key];
  return {
    tenLitreSeconds: fuel?.seconds,
    fuelBaselineSpread: fuel?.source === 'baseline' ? fuel.spread : undefined,
    overheadSeconds: table['overhead:' + key]?.seconds,
    fourTyreStopSeconds: tyres?.seconds,
    tyreBaselineSpread: tyres?.source === 'baseline' ? tyres.spread : undefined,
  };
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
