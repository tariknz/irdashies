import type { FlagContourProps } from './FlagContour';
import type { FlagLabel } from './getFlag';

type FlagContourStyle = Pick<
  FlagContourProps,
  'flagColor' | 'pattern' | 'accentColor'
>;

const FLAG_CONTOUR_STYLES: Record<FlagLabel, FlagContourStyle | undefined> = {
  'BLACK FLAG': {
    flagColor: '#000000',
    pattern: 'outlined',
    accentColor: '#ffffff',
  },
  CHECKERED: { pattern: 'checkered' },
  RED: { flagColor: 'var(--color-red-500)' },
  DISQUALIFIED: {
    flagColor: '#000000',
    pattern: 'outlined',
    accentColor: 'var(--color-red-500)',
  },
  MEATBALL: { flagColor: 'var(--color-orange-500)' },
  YELLOW: { flagColor: 'var(--color-yellow-400)' },
  GREEN: { flagColor: 'var(--color-green-500)' },
  'BLUE FLAG': { flagColor: 'var(--color-blue-500)' },
  DEBRIS: {
    flagColor: 'var(--color-yellow-400)',
    pattern: 'striped',
    accentColor: 'var(--color-red-500)',
  },
  WHITE: { flagColor: '#ffffff' },
  'NO FLAG': undefined,
};

export const getFlagContourStyle = (flag: FlagLabel) =>
  FLAG_CONTOUR_STYLES[flag];
