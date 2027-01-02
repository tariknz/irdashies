import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getWidgetDefaultConfig,
  IncidentType,
  type Incident,
} from '@irdashies/types';
import type { Standings } from '@irdashies/domain';
import { BroadcastEvents, EventCard } from './BroadcastEvents';
import type { ReactNode } from 'react';
import { DemoModeContext } from '@irdashies/frontend/widgetDemo/demoable';

const dashboard = vi.hoisted(() => ({ isDemoMode: true, visible: false }));

const Host = ({ children }: { children: ReactNode }) => (
  <DemoModeContext.Provider value={dashboard.isDemoMode}>
    {children}
  </DemoModeContext.Provider>
);
const excluded = vi.hoisted(() => ({
  idxs: new Set<number>() as ReadonlySet<number>,
  standingsOptions: [] as unknown[],
  standings: undefined as unknown,
  leagueHidden: undefined as ReadonlySet<number> | undefined,
}));

vi.mock('@irdashies/domain/broadcast/useBroadcastExcludedCarIdxs', () => ({
  useBroadcastExcludedCarIdxs: () => excluded.idxs,
  useBroadcastExcludedCarsKey: () => '',
}));

vi.mock('@irdashies/context', () => ({
  useLeagueView: () =>
    excluded.leagueHidden ? { hidden: excluded.leagueHidden } : undefined,
  leagueIncidents: (
    incidents: { carIdx: number }[],
    view: { hidden: ReadonlySet<number> }
  ) => incidents.filter((incident) => !view.hidden.has(incident.carIdx)),
  trackStateSelectors: { sessionFlags: () => 0, sessionNum: () => 0 },
  useTrackStateSelector: () => 0,
  // Demo sessions are usually practice, which this widget hides by default.
  useSessionVisibility: () => dashboard.visible,
  useDashboard: () => ({
    currentDashboard: {
      widgets: [
        {
          id: 'broadcastevents',
          config: getWidgetDefaultConfig('broadcastevents'),
        },
      ],
    },
  }),
}));

vi.mock('@irdashies/domain/standings/useDriverStandings', () => ({
  useDriverStandings: (_settings: unknown, options: unknown) => {
    excluded.standingsOptions.push(options);
    return excluded.standings ?? STANDINGS;
  },
}));

const STANDINGS = vi.hoisted(() => [
  [
    '1',
    [
      {
        carIdx: 4,
        classPosition: 2,
        driver: { name: 'Max Driver', carNum: '44' },
        carClass: { id: 1, color: 0xffda59, name: 'GT3' },
      } as Standings,
    ],
  ],
]) as unknown as [string, Standings[]][];

describe('EventCard', () => {
  it('words the lap and the pit lane time', () => {
    const { container } = render(
      <EventCard
        event={{
          id: 'pit',
          kind: 'pitStop',
          carNumber: '44',
          lap: 12,
          pitLaneSeconds: 38.42,
        }}
      />
    );
    expect(container).toHaveTextContent('Pit Stop44 · Lap 12Pit lane 38.4s');
  });
});

describe('BroadcastEvents', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('makes no events up in demo mode', () => {
    dashboard.isDemoMode = true;
    render(<BroadcastEvents />, { wrapper: Host });
    act(() => vi.advanceTimersByTime(20_000));
    expect(screen.queryByText('Incident')).toBeNull();
  });

  it('shows an incident the demo world raises', () => {
    dashboard.isDemoMode = true;
    let listener: ((incident: Incident) => void) | undefined;
    window.channelBridge = {
      subscribe: (_channel: string, cb: (incident: Incident) => void) => {
        listener = cb;
        return () => undefined;
      },
    } as unknown as typeof window.channelBridge;
    render(<BroadcastEvents />, { wrapper: Host });
    act(() =>
      listener?.({
        id: 'crash-4',
        type: IncidentType.Crash,
        carIdx: 4,
        carNumber: '44',
        driverName: 'Max Driver',
        lapNum: 3,
      } as unknown as Incident)
    );
    expect(screen.getByText('Incident')).toBeTruthy();
    expect(screen.getByText('MAX DRIVER', { exact: false })).toBeTruthy();
    window.channelBridge = undefined as unknown as typeof window.channelBridge;
  });

  it('stays empty outside demo mode until something happens', () => {
    dashboard.isDemoMode = false;
    render(<BroadcastEvents />, { wrapper: Host });
    act(() => vi.advanceTimersByTime(20_000));
    expect(screen.queryByText('Incident')).toBeNull();
  });

  describe('excluded cars', () => {
    let listener: ((incident: Incident) => void) | undefined;

    beforeEach(() => {
      dashboard.isDemoMode = false;
      dashboard.visible = true;
      excluded.standingsOptions = [];
      listener = undefined;
      window.channelBridge = {
        subscribe: (_channel: string, cb: (incident: Incident) => void) => {
          listener = cb;
          return () => undefined;
        },
      } as unknown as typeof window.channelBridge;
    });

    afterEach(() => {
      dashboard.visible = false;
      excluded.idxs = new Set();
      excluded.standings = undefined;
      excluded.leagueHidden = undefined;
      window.channelBridge =
        undefined as unknown as typeof window.channelBridge;
    });

    const crash = (carIdx: number) =>
      ({
        id: `crash-${carIdx}`,
        type: IncidentType.Crash,
        carIdx,
        carNumber: '44',
        driverName: 'Max Driver',
        lapNum: 3,
      }) as unknown as Incident;

    it('passes the excluded set to the standings', () => {
      excluded.idxs = new Set([7]);
      render(<BroadcastEvents />, { wrapper: Host });
      expect(excluded.standingsOptions.at(-1)).toMatchObject({
        showAll: true,
        excludedCarIdxs: excluded.idxs,
      });
    });

    it('drops an incident on an excluded car', () => {
      excluded.idxs = new Set([4]);
      render(<BroadcastEvents />, { wrapper: Host });
      act(() => listener?.(crash(4)));
      act(() => vi.advanceTimersByTime(1000));
      expect(screen.queryByText('Incident')).toBeNull();
    });

    it('drops a queued incident once its car is excluded', () => {
      const { rerender } = render(<BroadcastEvents />, { wrapper: Host });
      act(() => listener?.(crash(4)));
      expect(screen.getByText('Incident')).toBeTruthy();

      excluded.idxs = new Set([4]);
      rerender(<BroadcastEvents />);

      expect(screen.queryByText('Incident')).toBeNull();
    });

    it('measures fastest laps against the remaining field after an exclusion', () => {
      const field = (cars: [number, number][]) => [
        [
          '1',
          cars.map(([carIdx, fastestTime]) => ({
            carIdx,
            fastestTime,
            lap: 5,
            onPitRoad: false,
            repair: false,
            dnf: false,
            classPosition: 1,
            driver: { name: `Driver ${carIdx}`, carNum: `${carIdx}` },
            carClass: { id: 1, color: 0xffda59, name: 'GT3' },
          })),
        ],
      ];
      excluded.standings = field([
        [4, 95],
        [7, 90],
      ]);
      const { rerender } = render(<BroadcastEvents />, { wrapper: Host });

      excluded.idxs = new Set([7]);
      excluded.standings = field([[4, 95]]);
      rerender(<BroadcastEvents />);
      excluded.standings = field([[4, 94]]);
      rerender(<BroadcastEvents />);

      expect(screen.getByText('Fastest Lap')).toBeTruthy();
    });

    it('drops an incident on a car league mode hides', () => {
      excluded.leagueHidden = new Set([4]);
      render(<BroadcastEvents />, { wrapper: Host });
      act(() => listener?.(crash(4)));
      act(() => vi.advanceTimersByTime(1000));
      expect(screen.queryByText('Incident')).toBeNull();
    });

    it('still shows an incident on a competitor', () => {
      excluded.idxs = new Set([9]);
      render(<BroadcastEvents />, { wrapper: Host });
      act(() => listener?.(crash(4)));
      act(() => vi.advanceTimersByTime(1000));
      expect(screen.getByText('Incident')).toBeTruthy();
    });
  });
});
