import type { Driver } from '@irdashies/types';
import { describe, expect, it } from 'vitest';
import {
  carClassLabel,
  getCarClassDisplayName,
} from './getCarClassDisplayName';
import { windowLanguage } from '../../../i18n/windowLanguage';

const t = windowLanguage.getSnapshot().translator('widgets/standings');

const driver = (overrides: Partial<Driver>): Driver =>
  ({
    CarClassID: 4011,
    CarClassShortName: null,
    CarID: 132,
    CarScreenNameShort: 'BMW M4 GT3 EVO',
    ...overrides,
  }) as Driver;

describe('getCarClassDisplayName', () => {
  it('prefers a class name supplied by iRacing', () => {
    expect(
      getCarClassDisplayName([driver({ CarClassShortName: 'GT3 2025' })])
    ).toBe('GT3 2025');
  });

  it.each([
    [4011, [132, 133, 156, 169, 173, 184, 185, 188, 194, 206], 'GT3'],
    [2523, [128], 'LMP2'],
    [4029, [159, 168, 170, 174, 196], 'GTP'],
  ])('infers class %s from its mapped cars', (classId, carIds, expected) => {
    expect(
      getCarClassDisplayName(
        carIds.map((CarID) => driver({ CarClassID: classId, CarID }))
      )
    ).toBe(expected);
  });

  it('uses the car name for an unmapped single-model class', () => {
    expect(
      getCarClassDisplayName([
        driver({
          CarClassID: 9999,
          CarID: 999,
          CarScreenNameShort: 'Example Cup Car',
        }),
      ])
    ).toBe('Example Cup Car');
  });

  it('leaves a multi-model class it cannot infer unnamed', () => {
    expect(
      getCarClassDisplayName([
        driver({ CarClassID: 9999, CarID: 998 }),
        driver({ CarClassID: 9999, CarID: 999 }),
      ])
    ).toBeUndefined();
  });
});

describe('carClassLabel', () => {
  const stats = { color: 0, total: 2, sof: undefined };

  it('words a class with no name by its ID, when it is drawn', () => {
    expect(carClassLabel({ ...stats, shortName: undefined }, 9999, t)).toBe(
      'Class 9999'
    );
    expect(carClassLabel({ ...stats, shortName: 'GT3' }, 9999, t)).toBe('GT3');
    expect(carClassLabel(undefined, 9999, t)).toBeUndefined();
  });
});
