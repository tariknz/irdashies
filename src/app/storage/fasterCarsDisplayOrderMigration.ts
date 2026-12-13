const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The class block used to sit first in every Faster Cars row, outside the
 * display order. Now that it is an item in that order, a saved order without
 * it gets it at the front, where it always appeared. This runs before the
 * defaults merge, which would otherwise insert it next to its default
 * neighbour. A saved order that is not a list is dropped, so the default
 * order takes its place.
 */
export const migrateFasterCarsDisplayOrder = (saved: unknown): unknown => {
  if (!isRecord(saved) || saved.displayOrder === undefined) return saved;
  if (!Array.isArray(saved.displayOrder)) {
    const rest = { ...saved };
    delete rest.displayOrder;
    return rest;
  }
  if (saved.displayOrder.includes('class')) return saved;
  return { ...saved, displayOrder: ['class', ...saved.displayOrder] };
};
