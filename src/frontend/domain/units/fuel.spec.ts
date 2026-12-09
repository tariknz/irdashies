import { describe, expect, it } from 'vitest';
import {
  litersToGallons,
  gallonsToLiters,
  formatFuel,
  fuelDisplayValue,
} from './fuel';

describe('unit conversions', () => {
  it('should convert liters to gallons', () => {
    expect(litersToGallons(10)).toBeCloseTo(2.64172, 4);
    expect(litersToGallons(0)).toBe(0);
  });

  it('should convert gallons to liters', () => {
    expect(gallonsToLiters(2.64172)).toBeCloseTo(10, 2);
    expect(gallonsToLiters(0)).toBe(0);
  });

  it('should be reversible', () => {
    const liters = 50;
    const gallons = litersToGallons(liters);
    const backToLiters = gallonsToLiters(gallons);
    expect(backToLiters).toBeCloseTo(liters, 4);
  });
});

describe('formatFuel', () => {
  it('should format liters with default decimals', () => {
    expect(formatFuel(10.5, 'L')).toBe('10.50 L');
    expect(formatFuel(2.123, 'L')).toBe('2.12 L');
  });

  it('should format gallons with conversion', () => {
    expect(formatFuel(10, 'gal')).toBe('2.64 gal');
  });

  it('should respect custom decimal places', () => {
    expect(formatFuel(10.5, 'L', 1)).toBe('10.5 L');
    expect(formatFuel(10.5, 'L', 3)).toBe('10.500 L');
  });
});

describe('fuelDisplayValue', () => {
  it('converts litre values for a gallon display without changing litre output', () => {
    expect(fuelDisplayValue(0.8, 'gal')).toBeCloseTo(0.2113, 4);
    expect(fuelDisplayValue(0.8, 'L')).toBe(0.8);
  });
});
