import { describe, expect, it } from 'vitest';
import {
  FASTER_CARS_DISPLAY_ITEMS,
  normalizeFasterCarsDisplayOrder,
} from './displayOrder';

describe('normalizeFasterCarsDisplayOrder', () => {
  it('defaults to class, name, rating, relative, position', () => {
    expect(normalizeFasterCarsDisplayOrder(undefined)).toEqual([
      'class',
      'driverName',
      'badge',
      'distance',
      'position',
    ]);
    expect(FASTER_CARS_DISPLAY_ITEMS).toEqual([
      'class',
      'driverName',
      'badge',
      'distance',
      'position',
    ]);
  });

  it('keeps a saved order', () => {
    expect(
      normalizeFasterCarsDisplayOrder([
        'distance',
        'position',
        'driverName',
        'class',
        'badge',
      ])
    ).toEqual(['distance', 'position', 'driverName', 'class', 'badge']);
  });

  it('keeps the class first in an order saved before it could move', () => {
    expect(
      normalizeFasterCarsDisplayOrder(['distance', 'driverName', 'badge'])
    ).toEqual(['class', 'distance', 'driverName', 'badge', 'position']);
  });

  it('appends other items the saved order is missing', () => {
    expect(normalizeFasterCarsDisplayOrder(['distance', 'class'])).toEqual([
      'distance',
      'class',
      'driverName',
      'badge',
      'position',
    ]);
  });

  it('drops unknown, duplicate and non-string entries', () => {
    expect(
      normalizeFasterCarsDisplayOrder(['badge', 'gap', 3, 'badge', null])
    ).toEqual(['class', 'badge', 'driverName', 'distance', 'position']);
  });

  it('ignores a value that is not a list', () => {
    expect(normalizeFasterCarsDisplayOrder('distance')).toEqual([
      'class',
      'driverName',
      'badge',
      'distance',
      'position',
    ]);
  });
});
