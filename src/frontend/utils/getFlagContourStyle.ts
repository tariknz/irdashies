import type { FlagContourProps } from './FlagContour';
import type { FlagName } from './getFlag';

type FlagContourStyle = Pick<
  FlagContourProps,
  'flagColor' | 'pattern' | 'accentColor'
>;

const FLAG_CONTOUR_STYLES: Record<FlagName, FlagContourStyle | undefined> = {
  black: {
    flagColor: '#000000',
    pattern: 'outlined',
    accentColor: '#ffffff',
  },
  checkered: { pattern: 'checkered' },
  red: { flagColor: 'var(--color-red-500)' },
  disqualified: {
    flagColor: '#000000',
    pattern: 'outlined',
    accentColor: 'var(--color-red-500)',
  },
  meatball: { flagColor: 'var(--color-orange-500)' },
  yellow: { flagColor: 'var(--color-yellow-400)' },
  green: { flagColor: 'var(--color-green-500)' },
  blue: { flagColor: 'var(--color-blue-500)' },
  debris: {
    flagColor: 'var(--color-yellow-400)',
    pattern: 'striped',
    accentColor: 'var(--color-red-500)',
  },
  white: { flagColor: '#ffffff' },
  none: undefined,
};

export const getFlagContourStyle = (flag: FlagName) =>
  FLAG_CONTOUR_STYLES[flag];
