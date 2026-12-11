const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The class block used to sit first in every Faster Cars row, outside the
 * display order. Now that it is an item in that order, a saved order without
 * it gets it at the front, where it always appeared. This runs before the
 * defaults merge, which would otherwise insert it next to its default
 * neighbour.
 */
export const migrateFasterCarsDisplayOrder = (saved: unknown): unknown => {
  if (!isRecord(saved) || !Array.isArray(saved.displayOrder)) return saved;
  if (saved.displayOrder.includes('class')) return saved;
  return { ...saved, displayOrder: ['class', ...saved.displayOrder] };
};
