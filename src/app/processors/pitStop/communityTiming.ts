import type { PitStopModelFile } from '@irdashies/types';
import { median, MAX_LANE_SAMPLE_STATIONARY_SECONDS } from './pitStopModel';

export type TimingSummary = Record<string, { seconds: number; count: number }>;
export type CommunityTable = Record<
  string,
  { seconds: number; spread: number; contributors: number }
>;

export const timingKey = (track: number, carClass: number, kph: number) =>
  [track, carClass, Math.round(kph * 10)].join(':');

const validKey = (key: string) =>
  /^[1-9]\d{0,7}:[1-9]\d{0,7}:[1-9]\d{1,3}$/.test(key);
const plausible = (seconds: number) =>
  Number.isFinite(seconds) && seconds > 0 && seconds < 180;

// The only outbound fields are the numeric bucket, sample count and median.
// No menu requests, predictions, identifiers of drivers or individual stops.
export function summarizeTiming(model: PitStopModelFile): TimingSummary {
  const buckets = new Map<string, number[]>();
  for (const samples of Object.values(model.transit)) {
    for (const sample of samples) {
      if (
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
        sample.pitSpeedLimitKph
      );
      const loss =
        sample.windowSeconds -
        sample.stationarySeconds -
        sample.referenceSeconds;
      if (!validKey(key) || !plausible(loss)) continue;
      const bucket = buckets.get(key) ?? [];
      bucket.push(loss);
      buckets.set(key, bucket);
    }
  }
  const summary: TimingSummary = {};
  for (const [key, values] of buckets) {
    const mid = median(values);
    if (mid !== null)
      summary[key] = { seconds: Number(mid.toFixed(2)), count: values.length };
  }
  return summary;
}

// One vote per installation. Feed snapshots in chronological order, including
// replacements. The bundled result contains no contributor identifiers.
export function aggregateTiming(
  events: readonly {
    distinct_id: string;
    properties: { timings: TimingSummary };
  }[]
): CommunityTable {
  const latest = new Map<string, TimingSummary>();
  for (const event of events) {
    if (
      typeof event.distinct_id === 'string' &&
      event.distinct_id &&
      event.properties?.timings
    )
      latest.set(event.distinct_id, event.properties.timings);
  }
  const buckets = new Map<string, number[]>();
  for (const summary of latest.values()) {
    for (const [key, row] of Object.entries(summary)) {
      if (
        !validKey(key) ||
        !row ||
        !plausible(row.seconds) ||
        !Number.isSafeInteger(row.count) ||
        row.count < 1
      )
        continue;
      const values = buckets.get(key) ?? [];
      values.push(row.seconds);
      buckets.set(key, values);
    }
  }
  const result: CommunityTable = {};
  for (const [key, values] of buckets) {
    const mid = median(values);
    if (mid === null) continue;
    const agreed = values.filter((value) => Math.abs(value - mid) <= 5);
    if (agreed.length < 5 || agreed.length < values.length * 0.75) continue;
    result[key] = {
      seconds: median(agreed) ?? mid,
      spread: Math.max(2, (Math.max(...agreed) - Math.min(...agreed)) / 2),
      contributors: agreed.length,
    };
  }
  return result;
}
