import { getColor } from './colors';
import type { FlagContourProps } from './FlagContour';
import type { FlagLabel } from './getFlag';

export const getFlagColor = (flag: FlagLabel): string => {
  // Built per call: getColor reads CSS variables from the live document.
  const colors: Record<FlagLabel, string> = {
    'BLACK FLAG': '#000000',
    CHECKERED: '#ffffff',
    RED: getColor('red', 500),
    DISQUALIFIED: '#000000',
    MEATBALL: getColor('orange', 500),
    YELLOW: getColor('yellow', 400),
    GREEN: getColor('green', 500),
    'BLUE FLAG': getColor('blue', 500),
    DEBRIS: getColor('yellow', 400),
    WHITE: '#ffffff',
    'NO FLAG': getColor('gray', 400),
  };

  return colors[flag];
};

/** Flags that a single border colour cannot show clearly enough. */
export const getFlagContourStyle = (
  flag: FlagLabel
): Pick<FlagContourProps, 'pattern' | 'accentColor'> => {
  if (flag === 'CHECKERED') return { pattern: 'checkered' };
  if (flag === 'BLACK FLAG') {
    return { pattern: 'outlined', accentColor: '#ffffff' };
  }
  if (flag === 'DISQUALIFIED') {
    return { pattern: 'outlined', accentColor: getColor('red', 500) };
  }
  if (flag === 'DEBRIS') {
    return { pattern: 'striped', accentColor: getColor('red', 500) };
  }
  return { pattern: 'solid' };
};
