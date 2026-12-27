export type PitTimingCatalogue = Record<
  string,
  { seconds: number; spread: number; contributors: number; source?: 'baseline' }
>;

// All values are seconds. Fuel is normalised to ten litres. The tyre
// observation includes the hold and is independent of the local model.
export const limits = {
  transition: { min: -15, max: 15, tolerance: 1.5, floor: 0.5 },
  lane: { min: 0.01, max: 179.99, tolerance: 5, floor: 2 },
  fuel10: { min: 0.5, max: 30, tolerance: 0.5, floor: 0.1 },
  overhead: { min: 0, max: 5, tolerance: 1, floor: 0.25 },
  tyres4: { min: 5, max: 90, tolerance: 3, floor: 1 },
};
export function bounds(key: string) {
  if (/^[1-9]\d{0,7}:(?:car-)?[1-9]\d{0,7}:[1-9]\d{1,3}$/.test(key))
    return limits.lane;
  if (
    /^(approach|merge):[1-9]\d{0,7}:(?:car-)?[1-9]\d{0,7}:[1-9]\d{1,3}$/.test(
      key
    )
  )
    return limits.transition;
  const match =
    /^(fuel10|overhead|tyres4):(default|imsa|nec|dtm):[1-9]\d{0,7}$/.exec(key);
  return match ? limits[match[1] as keyof typeof limits] : null;
}

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

export const MAX_CATALOGUE_BYTES = 1024 * 1024;
export const MIN_CONTRIBUTORS = 5;

// Validate the whole catalogue before replacing the previous one. A partial or incompatible
// update must never evict a known-good catalogue.
export function parseCatalogue(value: unknown): PitTimingCatalogue | null {
  if (
    !record(value) ||
    (value.version !== 1 && value.version !== 2) ||
    !record(value.timings) ||
    Object.keys(value).length !== 2
  )
    return null;
  const table: PitTimingCatalogue = {};
  for (const [key, row] of Object.entries(value.timings)) {
    const observed = key.startsWith('observed:');
    if (!record(row)) return null;
    const { seconds, spread, contributors, source } = row;
    const seed = value.version === 2 && source === 'baseline';
    const layout = /^layout:[1-9]\d{0,7}:[1-9]\d{1,3}$/.test(key);
    if (
      seed &&
      !layout &&
      !/^[1-9]\d{0,7}:[1-9]\d{0,7}:[1-9]\d{1,3}$/.test(key) &&
      !/^(fuel10|tyres4):default:[1-9]\d{0,7}$/.test(key)
    )
      return null;
    const range =
      layout && seed
        ? limits.lane
        : bounds(observed ? key.slice('observed:'.length) : key);
    if (!range || (observed && range !== limits.lane)) return null;
    if (
      Object.keys(row).length !== (seed ? 4 : 3) ||
      typeof seconds !== 'number' ||
      !(seconds >= range.min && seconds <= range.max) ||
      typeof spread !== 'number' ||
      !(spread >= range.floor && spread <= 2 * range.tolerance) ||
      typeof contributors !== 'number' ||
      !Number.isSafeInteger(contributors) ||
      (seed ? contributors !== 0 : contributors < MIN_CONTRIBUTORS)
    )
      return null;
    table[key] = seed
      ? { seconds, spread, contributors, source: 'baseline' }
      : { seconds, spread, contributors };
  }
  return Object.keys(table).length ? table : null;
}
