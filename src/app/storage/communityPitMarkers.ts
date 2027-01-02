import type { PitLaneTrackData } from '@irdashies/types';
import { MIN_CONTRIBUTORS } from '../../shared/pitTimingCatalogue';

const fields = [
  'pitEntryPct',
  'pitExitPct',
  'pitRoadEntryPct',
  'pitRoadExitPct',
] as const;
type MarkerRow = Partial<
  Record<keyof PitLaneTrackData, { estimate: number; contributors: number }>
>;
export type MarkerTable = Record<string, MarkerRow>;

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

export function parseMarkers(value: unknown): MarkerTable | null {
  if (!record(value) || Object.keys(value).length > 2000) return null;
  const table: MarkerTable = {};
  for (const [id, markers] of Object.entries(value)) {
    if (!/^[1-9]\d{0,9}$/.test(id) || !record(markers)) return null;
    const row: MarkerRow = {};
    for (const field of fields) {
      if (!Object.hasOwn(markers, field)) continue;
      const point = markers[field];
      if (!record(point) || Object.keys(point).length !== 2) return null;
      const { estimate, contributors } = point;
      if (
        typeof estimate !== 'number' ||
        !(estimate >= 0 && estimate <= 1) ||
        typeof contributors !== 'number' ||
        !Number.isSafeInteger(contributors) ||
        contributors < MIN_CONTRIBUTORS
      )
        return null;
      row[field] = { estimate, contributors };
    }
    if (
      !Object.keys(row).length ||
      Object.keys(row).length !== Object.keys(markers).length
    )
      return null;
    table[id] = row;
  }
  return table;
}

export function positions(row?: MarkerRow): PitLaneTrackData | undefined {
  if (!row) return;
  return {
    pitEntryPct: row.pitEntryPct?.estimate ?? null,
    pitExitPct: row.pitExitPct?.estimate ?? null,
    pitRoadEntryPct: row.pitRoadEntryPct?.estimate ?? null,
    pitRoadExitPct: row.pitRoadExitPct?.estimate ?? null,
  };
}

// Publish only changed positions, including removals. Contributor counts
// alone never invalidate a forecast or an overlay's calibration revision.
export function changedTracks(previous: MarkerTable, next: MarkerTable) {
  const ids = new Set([...Object.keys(previous), ...Object.keys(next)]);
  return [...ids].filter((id) =>
    fields.some(
      (field) => previous[id]?.[field]?.estimate !== next[id]?.[field]?.estimate
    )
  );
}
