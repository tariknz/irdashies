import { render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getTailwindStyle } from '@irdashies/utils/colors';
import type { DriverClassHeaderProps } from './components/DriverClassHeader/DriverClassHeader';

const live = vi.hoisted(() => ({
  numCarClasses: 1,
  highlightColor: 0,
  classColor: 0,
  topDriverDivider: 'highlight' as 'none' | 'theme' | 'highlight',
  headerProps: [] as DriverClassHeaderProps[],
}));

vi.mock('@irdashies/context', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@irdashies/context')>()),
  useGeneralSettings: () => undefined,
  useLapTimesStoreUpdater: () => undefined,
  useP2PDisplayStates: () => [],
  useDrivingState: () => ({ isDriving: true }),
  useWeekendInfoNumCarClasses: () => live.numCarClasses,
  useWeekendInfoTeamRacing: () => false,
  useSessionVisibility: () => true,
  useCarIdxRollingAvgLapTime: () => [],
  usePitStopDuration: () => [],
  usePitLaneStore: () => null,
  useStandingsSelector: () => [],
  useActiveSimulator: () => 'iracing',
}));

vi.mock('./hooks', () => ({
  useCarClassStats: () => ({
    c1: { shortName: 'GT3', color: live.classColor },
  }),
  // P1, then P3: the gap below the top driver is what draws the divider.
  useDriverStandings: () => [
    [
      'c1',
      [1, 3].map((position) => ({
        carIdx: position,
        classPosition: position,
        carClass: { color: live.classColor },
        driver: { name: `Driver ${position}`, carNum: String(position) },
      })),
    ],
  ],
  useStandingsSettings: () => ({
    driverStandings: {
      numTopDrivers: 1,
      topDriverDivider: live.topDriverDivider,
    },
  }),
  useHighlightColor: () => live.highlightColor,
  useDriverTagMap: () => ({ tagMap: new Map(), hasAnyTag: false }),
  useManufacturerCounts: () => ({}),
  useClassLapEstimates: () => ({}),
}));

vi.mock('./hooks/useIsSingleMake', () => ({ useIsSingleMake: () => false }));
vi.mock('./hooks/useTrackLimitsMax', () => ({
  useTrackLimitsMax: () => undefined,
}));
vi.mock('./components/TitleBar/TitleBar', () => ({ TitleBar: () => null }));
vi.mock('./components/SessionBar/SessionBar', () => ({
  SessionBar: () => null,
}));
vi.mock('./components/DriverClassHeader/DriverClassHeader', () => ({
  DriverClassHeader: (props: DriverClassHeaderProps) => {
    live.headerProps.push(props);
    return null;
  },
}));
vi.mock('./components/DriverInfoRow/DriverInfoRow', () => ({
  DriverInfoRow: () => null,
}));

import { Standings } from './Standings';

// What the class header paints its border with, from the props it was given.
const headerBorderColor = () => {
  const header = live.headerProps.at(-1);
  if (!header) throw new Error('class header not rendered');
  return getTailwindStyle(
    header.classColor,
    header.highlightColor,
    header.isMultiClass
  ).borderColor;
};

const renderDivider = () => {
  const { container } = render(<Standings />);
  return container.querySelector('hr');
};

describe('Standings top driver divider colour', () => {
  beforeEach(() => {
    live.numCarClasses = 1;
    live.highlightColor = 11430911; // Purple preset
    live.classColor = 16734344; // iRacing's second-fastest class colour
    live.topDriverDivider = 'highlight';
    live.headerProps = [];
  });

  it('matches the class header in a single-class session', () => {
    const divider = renderDivider();

    expect(divider).not.toBeNull();
    expect(divider?.classList).toContain('border-purple-500');
    expect(divider?.classList).toContain(headerBorderColor());
    expect(divider?.style.borderColor).toBe('');
  });

  it('uses the mapped class colour, not the raw sim value, in multi-class', () => {
    live.numCarClasses = 2;

    const divider = renderDivider();

    // The shared lookup maps this iRacing colour to its red tier; drawn raw
    // it was pink (#ff5888) under a red class header.
    expect(divider?.classList).toContain('border-red-500');
    expect(divider?.classList).toContain(headerBorderColor());
    expect(divider?.style.borderColor).toBe('');
  });

  it('follows the theme colour when set to theme', () => {
    live.topDriverDivider = 'theme';

    const divider = renderDivider();

    expect(divider?.classList).toContain('border-slate-500');
    expect(divider?.classList).not.toContain(headerBorderColor());
  });

  it('draws no divider when set to none', () => {
    live.topDriverDivider = 'none';

    expect(renderDivider()).toBeNull();
  });
});
