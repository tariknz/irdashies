export const FASTER_CARS_DISPLAY_ITEMS = [
  'class',
  'driverName',
  'badge',
  'distance',
  'position',
] as const;

export type FasterCarsDisplayItem = (typeof FASTER_CARS_DISPLAY_ITEMS)[number];

const isDisplayItem = (value: unknown): value is FasterCarsDisplayItem =>
  FASTER_CARS_DISPLAY_ITEMS.some((item) => item === value);

export const normalizeFasterCarsDisplayOrder = (
  saved: unknown
): FasterCarsDisplayItem[] => {
  const kept = Array.isArray(saved)
    ? [...new Set(saved.filter(isDisplayItem))]
    : [];
  const missing = FASTER_CARS_DISPLAY_ITEMS.filter(
    (item) => !kept.includes(item)
  );
  const leading = missing.filter((item) => item === 'class');
  const trailing = missing.filter((item) => item !== 'class');
  return [...leading, ...kept, ...trailing];
};
