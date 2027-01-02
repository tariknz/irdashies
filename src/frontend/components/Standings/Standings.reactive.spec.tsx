import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const live = vi.hoisted(() => ({
  standings: [] as unknown[],
  settings: {} as Record<string, unknown>,
}));

vi.mock('@irdashies/context', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@irdashies/context')>()),
  useGeneralSettings: () => undefined,
  useLapTimesStoreUpdater: () => undefined,
  useP2PDisplayStates: () => [],
  useDrivingState: () => ({ isDriving: true }),
  useWeekendInfoNumCarClasses: () => 1,
  useWeekendInfoTeamRacing: () => false,
  useSessionVisibility: () => true,
  useCarIdxRollingAvgLapTime: () => [],
  usePitStopDuration: () => [],
  usePitLaneStore: () => null,
  useStandingsSelector: () => [],
  useActiveSimulator: () => 'iracing',
}));

vi.mock('./hooks', () => ({
  useCarClassStats: () => ({ c1: { shortName: 'GT3' } }),
  useDriverStandings: () => live.standings,
  useStandingsSettings: () => live.settings,
  useHighlightColor: () => 0xffffff,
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
  DriverClassHeader: () => null,
}));
// Each row reports whether it was given the PIT column to draw.
vi.mock('./components/DriverInfoRow/DriverInfoRow', () => ({
  DriverInfoRow: ({
    name,
    config,
  }: {
    name: string;
    config?: { pitStatus?: { enabled?: boolean } };
  }) => (
    <tr>
      <td data-testid={`pit-${name}`}>
        {config?.pitStatus?.enabled ? 'pit column' : 'no pit column'}
      </td>
    </tr>
  ),
}));

import { Standings } from './Standings';

const car = (carIdx: number, extra: Record<string, unknown> = {}) => ({
  carIdx,
  classPosition: carIdx,
  carClass: { color: 0xff0000 },
  driver: { name: `#${carIdx}`, carNum: String(carIdx) },
  onPitRoad: false,
  carTrackSurface: 3,
  prevCarTrackSurface: 3,
  lastLap: 5,
  currentSessionType: 'Race',
  ...extra,
});

const table = () => screen.getByRole('table');

describe('Standings with a reactive PIT column', () => {
  beforeEach(() => {
    live.settings = {
      pitStatus: { enabled: true },
      driverStandings: { numTopDrivers: 0 },
    };
    live.standings = [['c1', [car(1), car(7, { dnf: true })]]];
  });

  it('draws as before, at full width, with no reactive column', () => {
    render(<Standings />);
    expect(screen.getByTestId('pit-#1')).toHaveTextContent('pit column');
    expect(table()).toHaveClass('w-full');
    expect(table()).not.toHaveClass('w-max');
  });

  it("keeps the column for car #7's DNF when no car has pitted", () => {
    live.settings = { ...live.settings, reactiveColumns: ['pitStatus'] };
    render(<Standings />);
    expect(screen.getByTestId('pit-#7')).toHaveTextContent('pit column');
    expect(table()).toHaveClass('w-max');
  });

  it('hides the column while every PIT cell would be empty', () => {
    live.settings = { ...live.settings, reactiveColumns: ['pitStatus'] };
    live.standings = [['c1', [car(1), car(7)]]];
    render(<Standings />);
    expect(screen.getByTestId('pit-#7')).toHaveTextContent('no pit column');
  });

  it('returns to a fixed width when the reactive column is switched off', () => {
    live.settings = {
      ...live.settings,
      pitStatus: { enabled: false },
      reactiveColumns: ['pitStatus'],
    };
    render(<Standings />);
    expect(table()).toHaveClass('w-full');
  });
});
