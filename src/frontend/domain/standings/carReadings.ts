/**
 * One car's four wheel compounds, or undefined when the sim reports one.
 *
 * Undefined rather than four copies of the single value, so the renderer can
 * tell "this sim has per-wheel data" from "all four happen to match" -- the
 * first picks the single-glyph path, the second is a real reading.
 */
export const wheelCompoundsFor = (
  flat: readonly number[] | undefined,
  carIdx: number
): number[] | undefined => {
  if (!flat || flat.length === 0) return undefined;
  const base = carIdx * 4;
  if (base + 4 > flat.length) return undefined;
  return [flat[base], flat[base + 1], flat[base + 2], flat[base + 3]];
};

export const nonnegativeCarReading = (
  values: readonly number[] | undefined,
  carIdx: number
): number | undefined => {
  const value = values?.[carIdx];
  return typeof value === 'number' && value >= 0 ? value : undefined;
};
