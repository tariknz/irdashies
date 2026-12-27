import { describe, expect, it } from 'vitest';
import { formatDistance, formatSpeed, speedIn } from './radarStyle';
import { radarText } from './radarText';
import { windowLanguage } from '../../i18n/windowLanguage';

const TEXT = radarText(
  windowLanguage.getSnapshot().translator('widgets/radar'),
  'en'
);

describe('radarStyle units', () => {
  it('writes tenths under ten and whole numbers above', () => {
    expect(formatDistance(2.44, true, TEXT)).toBe('2.4m');
    expect(formatDistance(10, true, TEXT)).toBe('10m');
    expect(formatDistance(340.6, true, TEXT)).toBe('341m');
  });

  it('writes feet for imperial', () => {
    expect(formatDistance(2, false, TEXT)).toBe('6.6ft');
    expect(formatDistance(10, false, TEXT)).toBe('33ft');
  });

  it('converts speeds from m/s', () => {
    expect(speedIn(25, true)).toBe(90);
    expect(speedIn(25, false)).toBe(56);
    expect(formatSpeed(25, true, TEXT)).toBe('90 km/h');
    expect(formatSpeed(25, false, TEXT)).toBe('56 mph');
  });
});
