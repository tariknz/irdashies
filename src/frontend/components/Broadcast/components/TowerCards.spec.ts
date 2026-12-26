import { describe, expect, it } from 'vitest';
import { windowLanguage } from '@irdashies/frontend/i18n/windowLanguage';
import { formatSpeed } from './TowerCards';

describe('formatSpeed', () => {
  const t = windowLanguage.translations.translator('en', 'widgets/broadcast');

  it("follows the sim's display units", () => {
    expect(formatSpeed(t, 160.9344, 0)).toBe('100 mph');
    expect(formatSpeed(t, 160.9344, 1)).toBe('161 km/h');
    expect(formatSpeed(t, 160.9344, undefined)).toBe('161 km/h');
  });
});
