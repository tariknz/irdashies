import { describe, expect, it } from 'vitest';
import { getWindIntensityClass } from './wind';

describe('wind domain', () => {
  describe('getWindIntensityClass', () => {
    it('returns white when speed is undefined or below 5', () => {
      expect(getWindIntensityClass(undefined)).toBe('text-white');
      expect(getWindIntensityClass(0)).toBe('text-white');
      expect(getWindIntensityClass(4.9)).toBe('text-white');
    });

    it('scales colour through the intensity ramp', () => {
      expect(getWindIntensityClass(5)).toBe('text-sky-300');
      expect(getWindIntensityClass(14.9)).toBe('text-sky-300');
      expect(getWindIntensityClass(15)).toBe('text-emerald-300');
      expect(getWindIntensityClass(29.9)).toBe('text-emerald-300');
      expect(getWindIntensityClass(30)).toBe('text-orange-300');
      expect(getWindIntensityClass(39.9)).toBe('text-orange-300');
      expect(getWindIntensityClass(40)).toBe('text-red-400');
      expect(getWindIntensityClass(200)).toBe('text-red-400');
    });
  });
});
