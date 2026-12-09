import { expect, it } from 'vitest';
import { nonnegativeCarReading, wheelCompoundsFor } from './carReadings';

it('returns complete wheel sets, including four matching compounds', () => {
  const compounds = [1, 3, 1, 2, 4, 4, 4, 4, 2];
  expect(wheelCompoundsFor(compounds, 0)).toEqual([1, 3, 1, 2]);
  expect(wheelCompoundsFor(compounds, 1)).toEqual([4, 4, 4, 4]);
  expect(wheelCompoundsFor(compounds, 2)).toBeUndefined();
  expect(wheelCompoundsFor(undefined, 0)).toBeUndefined();
});

it('distinguishes zero energy or penalty points from missing readings', () => {
  const readings = [0, -1, NaN, 0.75];
  expect(nonnegativeCarReading(readings, 0)).toBe(0);
  expect(nonnegativeCarReading(readings, 1)).toBeUndefined();
  expect(nonnegativeCarReading(readings, 2)).toBeUndefined();
  expect(nonnegativeCarReading(readings, 3)).toBe(0.75);
  expect(nonnegativeCarReading(readings, 4)).toBeUndefined();
  expect(nonnegativeCarReading(undefined, 0)).toBeUndefined();
});
