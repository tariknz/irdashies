import { render } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { PitlaneHelper } from './PitlaneHelper';
import * as context from '@irdashies/context';

// Mock all the context hooks
vi.mock('@irdashies/context', () => ({
  useTrackStateSelector: vi.fn(),
  useDriverControlsSnapshot: vi.fn(),
  useDashboard: vi.fn(),
  useSessionVisibility: vi.fn(),
  useFuelProjectionSnapshot: vi.fn(),
}));

const mockSnapshots = (read: (key: string) => unknown) => {
  const trackState = {
    playerTrackSurface: read('PlayerTrackSurface'),
    onPitRoad: read('OnPitRoad'),
    displayUnits: read('DisplayUnits'),
  };
  vi.mocked(context.useTrackStateSelector).mockImplementation(
    (selector) => selector(trackState as never) as never
  );
  vi.mocked(context.useDriverControlsSnapshot).mockReturnValue({
    throttle: read('Throttle'),
    clutch: read('Clutch'),
  } as never);
};

// Mock the custom hooks
vi.mock('./hooks/usePitlaneHelperSettings', () => ({
  usePitlaneHelperSettings: vi.fn(),
}));

vi.mock('./hooks/usePitSpeed', () => ({
  usePitSpeed: vi.fn(),
}));

vi.mock('./hooks/usePitboxPosition', () => ({
  usePitboxPosition: vi.fn(),
}));

vi.mock('./hooks/usePitlaneVisibility', () => ({
  usePitlaneVisibility: vi.fn(),
}));

vi.mock('./hooks/usePitLimiterWarning', () => ({
  usePitLimiterWarning: vi.fn(),
}));

vi.mock('./hooks/usePitlaneTraffic', () => ({
  usePitlaneTraffic: vi.fn(),
}));

import { usePitlaneHelperSettings } from './hooks/usePitlaneHelperSettings';
import { usePitSpeed } from './hooks/usePitSpeed';
import { usePitboxPosition } from './hooks/usePitboxPosition';
import { usePitlaneVisibility } from './hooks/usePitlaneVisibility';
import { usePitLimiterWarning } from './hooks/usePitLimiterWarning';
import { usePitlaneTraffic } from './hooks/usePitlaneTraffic';

describe('PitlaneHelper', () => {
  const defaultConfig = {
    showMode: 'approaching' as const,
    approachDistance: 200,
    earlyPitboxThreshold: 75,
    progressBarOrientation: 'vertical' as const,
    speedBarOrientation: 'vertical' as const,
    showProgressBar: true,
    showSpeedBar: true,
    showSpeedSummary: true,
    showSpeedDelta: true,
    speedLimitStyle: 'european' as const,
    showPastPitBox: false,
    background: { opacity: 80 },
    showPitExitInputs: false,
    showInputsPhase: 'always' as const,
    pitExitInputs: { throttle: true, clutch: true },
    enablePitLimiterWarning: true,
    enableEarlyPitboxWarning: true,
    showPitlaneTraffic: true,
    sessionVisibility: {
      race: true,
      loneQualify: false,
      openQualify: false,
      practice: true,
      offlineTesting: true,
    },
  };

  const defaultSpeedResult = {
    limitKph: 72,
    limitMph: 45,
    hasLimit: true,
    speedKph: 67,
    speedMph: 41.6,
    deltaKph: -5.0,
    deltaMph: -3.1,
    colorClass: 'text-green-500',
    isPulsing: false,
    isSpeeding: false,
    isSeverelyOver: false,
  };

  const defaultPositionResult = {
    distanceToPitEntry: 0,
    distanceToPit: 0,
    distanceToPitExit: 0,
    progressPercent: 0,
    isApproaching: false,
    pitboxPct: 0,
    playerPct: 0,
    isEarlyPitbox: false,
  };

  const defaultLimiterWarning = {
    showWarning: false,
    warningText: '',
    isTeamRaceWarning: false,
  };

  const defaultTraffic = {
    carsAhead: 0,
    carsBehind: 0,
    totalCars: 0,
  };

  beforeEach(() => {
    vi.clearAllMocks();

    // Default mock implementations
    vi.mocked(context.useDashboard).mockReturnValue({
      isDemoMode: false,
      editMode: false,
      currentDashboard: undefined,
      onDashboardUpdated: vi.fn(),
      resetDashboard: vi.fn(),
      bridge: {} as never,
      version: '0.0.0',
      toggleDemoMode: vi.fn(),
      containerBoundsInfo: null,
      currentProfile: null,
      profiles: [],
      createProfile: vi.fn(),
      cloneProfile: vi.fn(),
      deleteProfile: vi.fn(),
      renameProfile: vi.fn(),
      switchProfile: vi.fn(),
      refreshProfiles: vi.fn(),
    });

    vi.mocked(context.useSessionVisibility).mockReturnValue(true);
    vi.mocked(usePitlaneHelperSettings).mockReturnValue(defaultConfig);
    vi.mocked(usePitSpeed).mockReturnValue(defaultSpeedResult);
    vi.mocked(usePitboxPosition).mockReturnValue(defaultPositionResult);
    vi.mocked(usePitlaneVisibility).mockReturnValue(true);
    vi.mocked(usePitLimiterWarning).mockReturnValue(defaultLimiterWarning);
    vi.mocked(usePitlaneTraffic).mockReturnValue(defaultTraffic);
  });

  describe('Visibility', () => {
    it('renders nothing when not visible', () => {
      vi.mocked(usePitlaneVisibility).mockReturnValue(false);

      const { container } = render(<PitlaneHelper />);

      expect(container.firstChild).toBeNull();
    });

    it('renders when visible', () => {
      vi.mocked(usePitlaneVisibility).mockReturnValue(true);

      const { container } = render(<PitlaneHelper />);

      expect(container.firstChild).toBeInTheDocument();
    });
  });

  describe('Telemetry Detection - Surface vs OnPitRoad', () => {
    it('detects on track (Surface=3, OnPitRoad=false)', () => {
      mockSnapshots((key) => {
        if (key === 'PlayerTrackSurface') return 3;
        if (key === 'OnPitRoad') return false;
        return undefined;
      });

      vi.mocked(usePitboxPosition).mockReturnValue({
        ...defaultPositionResult,
        distanceToPitEntry: 150, // Approaching
      });

      const { container } = render(<PitlaneHelper />);

      // Should show pit entry countdown when approaching from track
      expect(container.firstChild).toBeInTheDocument();
    });

    it('detects blend zone (Surface=2, OnPitRoad=false) BEFORE pit entry line', () => {
      mockSnapshots((key) => {
        if (key === 'PlayerTrackSurface') return 2;
        if (key === 'OnPitRoad') return false;
        return undefined;
      });

      vi.mocked(usePitboxPosition).mockReturnValue({
        ...defaultPositionResult,
        distanceToPitEntry: 50, // Still showing distance to pit entry
      });

      const { getByText } = render(<PitlaneHelper />);

      // Should still show pit entry countdown in blend zone
      expect(getByText('Pit Entry')).toBeInTheDocument();
    });

    it('detects blend zone without pit entry data (Surface=2, OnPitRoad=false, no distance)', () => {
      mockSnapshots((key) => {
        if (key === 'PlayerTrackSurface') return 2;
        if (key === 'OnPitRoad') return false;
        return undefined;
      });

      vi.mocked(usePitboxPosition).mockReturnValue({
        ...defaultPositionResult,
        distanceToPitEntry: 0, // No pit entry position detected yet
      });

      const { getByText } = render(<PitlaneHelper />);

      // Should show "Entering Pit Lane" message
      expect(getByText('Entering Pit Lane')).toBeInTheDocument();
    });

    it('detects on pit road AFTER crossing pit entry line (OnPitRoad=true)', () => {
      mockSnapshots((key) => {
        if (key === 'PlayerTrackSurface') return 2;
        if (key === 'OnPitRoad') return true; // Crossed pit entry line
        return undefined;
      });

      vi.mocked(usePitboxPosition).mockReturnValue({
        ...defaultPositionResult,
        distanceToPit: 45, // Approaching pitbox
      });

      const { getByText } = render(<PitlaneHelper />);

      // Should show pitbox countdown, NOT pit entry
      expect(getByText('Pitbox')).toBeInTheDocument();
    });

    it('detects in pitbox (Surface=1)', () => {
      mockSnapshots((key) => {
        if (key === 'PlayerTrackSurface') return 1;
        if (key === 'OnPitRoad') return true;
        return undefined;
      });

      vi.mocked(usePitboxPosition).mockReturnValue({
        ...defaultPositionResult,
        distanceToPit: 2, // At pitbox
      });

      const { getByText } = render(<PitlaneHelper />);

      // Should show "At Pitbox" when within 5m
      expect(getByText('At Pitbox')).toBeInTheDocument();
    });
  });

  describe('Countdown Bar Display Logic', () => {
    it('shows pit entry countdown when approaching (not on pit road)', () => {
      mockSnapshots((key) => {
        if (key === 'PlayerTrackSurface') return 3;
        if (key === 'OnPitRoad') return false;
        return undefined;
      });

      vi.mocked(usePitboxPosition).mockReturnValue({
        ...defaultPositionResult,
        distanceToPitEntry: 150,
      });

      const { getByText } = render(<PitlaneHelper />);

      expect(getByText('Pit Entry')).toBeInTheDocument();
    });

    it('shows pitbox countdown when on pit road', () => {
      mockSnapshots((key) => {
        if (key === 'OnPitRoad') return true;
        return undefined;
      });

      vi.mocked(usePitboxPosition).mockReturnValue({
        ...defaultPositionResult,
        distanceToPit: 50,
      });

      const { getByText } = render(<PitlaneHelper />);

      expect(getByText('Pitbox')).toBeInTheDocument();
    });

    it('shows past pitbox countdown when past pitbox', () => {
      mockSnapshots((key) => {
        if (key === 'OnPitRoad') return true;
        return undefined;
      });

      vi.mocked(usePitlaneHelperSettings).mockReturnValue({
        ...defaultConfig,
        showPastPitBox: true,
      });

      vi.mocked(usePitboxPosition).mockReturnValue({
        ...defaultPositionResult,
        distanceToPit: -25, // Past pitbox
      });

      const { getByText } = render(<PitlaneHelper />);

      expect(getByText('Past Box')).toBeInTheDocument();
    });

    it('shows both pitbox and pit exit countdown side-by-side when past pitbox', () => {
      mockSnapshots((key) => {
        if (key === 'OnPitRoad') return true;
        return undefined;
      });

      vi.mocked(usePitlaneHelperSettings).mockReturnValue({
        ...defaultConfig,
        showPastPitBox: true,
      });

      vi.mocked(usePitboxPosition).mockReturnValue({
        ...defaultPositionResult,
        distanceToPit: -25, // Past pitbox
        distanceToPitExit: 80, // Approaching exit
      });

      const { getByText } = render(<PitlaneHelper />);

      // Both should be visible
      expect(getByText('Past Box')).toBeInTheDocument();
      expect(getByText('Pit Exit')).toBeInTheDocument();
    });

    it('hides pit exit countdown when distance exceeds 150m', () => {
      mockSnapshots((key) => {
        if (key === 'OnPitRoad') return true;
        return undefined;
      });

      vi.mocked(usePitboxPosition).mockReturnValue({
        ...defaultPositionResult,
        distanceToPit: -25,
        distanceToPitExit: 200, // Too far
      });

      const { queryByText } = render(<PitlaneHelper />);

      expect(queryByText('Pit Exit')).not.toBeInTheDocument();
    });

    it('hides pit entry countdown when distance exceeds approachDistance', () => {
      mockSnapshots((key) => {
        if (key === 'OnPitRoad') return false;
        return undefined;
      });

      vi.mocked(usePitboxPosition).mockReturnValue({
        ...defaultPositionResult,
        distanceToPitEntry: 250, // Beyond approach distance (200m default)
      });

      const { queryByText } = render(<PitlaneHelper />);

      expect(queryByText('Pit Entry')).not.toBeInTheDocument();
    });
  });

  describe('Speed Display', () => {
    it('hides limit-dependent displays when the limit is unknown', () => {
      vi.mocked(usePitSpeed).mockReturnValue({
        ...defaultSpeedResult,
        hasLimit: false,
        limitKph: 0,
        limitMph: 0,
        deltaKph: 0,
        deltaMph: 0,
      });
      const { queryByText } = render(<PitlaneHelper />);
      expect(queryByText('0.0')).not.toBeInTheDocument();
      expect(queryByText('Speed')).not.toBeInTheDocument();
    });

    it('displays speed delta in km/h when speedUnit is km/h', () => {
      vi.mocked(usePitlaneHelperSettings).mockReturnValue({
        ...defaultConfig,
        speedUnit: 'km/h',
      });
      vi.mocked(usePitSpeed).mockReturnValue({
        limitKph: 72,
        limitMph: 45,
        hasLimit: true,
        speedKph: 67,
        speedMph: 41.6,
        deltaKph: -5.0,
        deltaMph: -3.1,
        colorClass: 'text-green-500',
        isPulsing: false,
        isSpeeding: false,
        isSeverelyOver: false,
      });

      const { getByText } = render(<PitlaneHelper />);

      // Delta and unit are in separate elements
      expect(getByText('-5.0')).toBeInTheDocument();
      expect(getByText('km/h')).toBeInTheDocument();
      expect(getByText('72')).toBeInTheDocument();
    });

    it('displays speed delta in mph when speedUnit is mph', () => {
      vi.mocked(usePitlaneHelperSettings).mockReturnValue({
        ...defaultConfig,
        speedUnit: 'mph',
      });
      vi.mocked(usePitSpeed).mockReturnValue({
        limitKph: 45,
        limitMph: 72,
        hasLimit: true,
        speedKph: 41.6,
        speedMph: 67,
        deltaKph: -3.1,
        deltaMph: -5.0,
        colorClass: 'text-green-500',
        isPulsing: false,
        isSpeeding: false,
        isSeverelyOver: false,
      });

      const { getByText } = render(<PitlaneHelper />);

      // Delta and unit are in separate elements
      expect(getByText('-5.0')).toBeInTheDocument();
      expect(getByText('mph')).toBeInTheDocument();
      expect(getByText('72')).toBeInTheDocument();
    });

    it('displays speed delta in km/h when speedUnit is auto and DisplayUnits is metric', () => {
      vi.mocked(usePitlaneHelperSettings).mockReturnValue({
        ...defaultConfig,
        speedUnit: 'auto',
      });
      mockSnapshots((key) => {
        if (key === 'DisplayUnits') return 1; // metric
        return undefined;
      });
      vi.mocked(usePitSpeed).mockReturnValue({
        limitKph: 72,
        limitMph: 45,
        hasLimit: true,
        speedKph: 67,
        speedMph: 41.6,
        deltaKph: -5.0,
        deltaMph: -3.1,
        colorClass: 'text-green-500',
        isPulsing: false,
        isSpeeding: false,
        isSeverelyOver: false,
      });

      const { getByText } = render(<PitlaneHelper />);

      expect(getByText('-5.0')).toBeInTheDocument();
      expect(getByText('km/h')).toBeInTheDocument();
    });

    it('displays speed delta in mph when speedUnit is auto and DisplayUnits is imperial', () => {
      vi.mocked(usePitlaneHelperSettings).mockReturnValue({
        ...defaultConfig,
        speedUnit: 'auto',
      });
      mockSnapshots((key) => {
        if (key === 'DisplayUnits') return 0; // imperial
        return undefined;
      });
      vi.mocked(usePitSpeed).mockReturnValue({
        limitKph: 72,
        limitMph: 45,
        hasLimit: true,
        speedKph: 67,
        speedMph: 41.6,
        deltaKph: -5.0,
        deltaMph: -3.1,
        colorClass: 'text-green-500',
        isPulsing: false,
        isSpeeding: false,
        isSeverelyOver: false,
      });

      const { getByText } = render(<PitlaneHelper />);

      expect(getByText('-3.1')).toBeInTheDocument();
      expect(getByText('mph')).toBeInTheDocument();
    });

    it('shows green color when under speed limit', () => {
      vi.mocked(usePitSpeed).mockReturnValue({
        ...defaultSpeedResult,
        deltaKph: -5.0,
        colorClass: 'text-green-500',
        isSpeeding: false,
      });

      const { container } = render(<PitlaneHelper />);

      const speedElement = container.querySelector('.text-green-500');
      expect(speedElement).toBeInTheDocument();
    });

    it('shows red background when speeding', () => {
      vi.mocked(usePitSpeed).mockReturnValue({
        ...defaultSpeedResult,
        deltaKph: 1.0,
        isSpeeding: true,
        isSeverelyOver: false,
      });

      const { container } = render(<PitlaneHelper />);

      const speedContainer = container.querySelector('.bg-red-600\\/50');
      expect(speedContainer).toBeInTheDocument();
    });

    it('shows flashing red background when severely over limit', () => {
      vi.mocked(usePitSpeed).mockReturnValue({
        ...defaultSpeedResult,
        deltaKph: 4.2,
        isSpeeding: true,
        isSeverelyOver: true,
      });

      const { container } = render(<PitlaneHelper />);

      const speedContainer = container.querySelector(
        '.bg-red-600.animate-pulse'
      );
      expect(speedContainer).toBeInTheDocument();
    });
  });

  describe('Warnings', () => {
    it('shows pit limiter warning when enabled', () => {
      vi.mocked(usePitLimiterWarning).mockReturnValue({
        showWarning: true,
        warningText: '⚠ ACTIVATE LIMITER',
        isTeamRaceWarning: false,
      });

      const { getByText } = render(<PitlaneHelper />);

      expect(getByText('⚠ ACTIVATE LIMITER')).toBeInTheDocument();
    });

    it('shows disable limiter warning in auto-limiter series', () => {
      vi.mocked(usePitLimiterWarning).mockReturnValue({
        showWarning: true,
        warningText: '⚠ DISABLE LIMITER',
        isTeamRaceWarning: false,
      });

      const { getByText } = render(<PitlaneHelper />);

      expect(getByText('⚠ DISABLE LIMITER')).toBeInTheDocument();
    });

    it('shows team race warning with pulsing animation', () => {
      vi.mocked(usePitLimiterWarning).mockReturnValue({
        showWarning: true,
        warningText: '⚠ LIMITER! (TEAM RACE)',
        isTeamRaceWarning: true,
      });

      const { container, getByText } = render(<PitlaneHelper />);

      expect(getByText('⚠ LIMITER! (TEAM RACE)')).toBeInTheDocument();
      const warningElement = container.querySelector(
        '.bg-red-700.animate-pulse'
      );
      expect(warningElement).toBeInTheDocument();
    });

    it('shows early pitbox warning when on pit road and pitbox is close to entry', () => {
      mockSnapshots((key) => {
        if (key === 'OnPitRoad') return true;
        return undefined;
      });

      vi.mocked(usePitboxPosition).mockReturnValue({
        ...defaultPositionResult,
        distanceToPit: 50,
        isEarlyPitbox: true,
      });

      const { getByText } = render(<PitlaneHelper />);

      expect(getByText('EARLY PITBOX')).toBeInTheDocument();
    });

    it('hides early pitbox warning when not on pit road', () => {
      mockSnapshots((key) => {
        if (key === 'OnPitRoad') return false;
        return undefined;
      });

      vi.mocked(usePitboxPosition).mockReturnValue({
        ...defaultPositionResult,
        isEarlyPitbox: true, // Even if flagged as early
      });

      const { queryByText } = render(<PitlaneHelper />);

      expect(queryByText('EARLY PITBOX')).not.toBeInTheDocument();
    });

    it('hides early pitbox warning when disabled in config', () => {
      vi.mocked(usePitlaneHelperSettings).mockReturnValue({
        ...defaultConfig,
        enableEarlyPitboxWarning: false,
      });

      mockSnapshots((key) => {
        if (key === 'OnPitRoad') return true;
        return undefined;
      });

      vi.mocked(usePitboxPosition).mockReturnValue({
        ...defaultPositionResult,
        isEarlyPitbox: true,
      });

      const { queryByText } = render(<PitlaneHelper />);

      expect(queryByText('EARLY PITBOX')).not.toBeInTheDocument();
    });
  });

  describe('Pit Exit Inputs', () => {
    it('shows pit exit inputs when enabled and on pit road', () => {
      vi.mocked(usePitlaneHelperSettings).mockReturnValue({
        ...defaultConfig,
        showPitExitInputs: true,
        showInputsPhase: 'always',
        pitExitInputs: { throttle: true, clutch: true },
      });

      mockSnapshots((key) => {
        if (key === 'OnPitRoad') return true;
        return undefined;
      });

      vi.mocked(usePitboxPosition).mockReturnValue({
        ...defaultPositionResult,
        distanceToPit: 50,
      });

      const { getByText } = render(<PitlaneHelper />);

      // PitExitInputs renders 'thr' and 'clt' labels
      expect(getByText('thr')).toBeInTheDocument();
    });

    it('hides pit exit inputs when not on pit road', () => {
      vi.mocked(usePitlaneHelperSettings).mockReturnValue({
        ...defaultConfig,
        showPitExitInputs: true,
        pitExitInputs: { throttle: true, clutch: true },
      });

      mockSnapshots((key) => {
        if (key === 'OnPitRoad') return false;
        return undefined;
      });

      const { queryByText } = render(<PitlaneHelper />);

      expect(queryByText('thr')).not.toBeInTheDocument();
    });

    it('shows inputs only at pitbox when phase is "atPitbox"', () => {
      vi.mocked(usePitlaneHelperSettings).mockReturnValue({
        ...defaultConfig,
        showPitExitInputs: true,
        showInputsPhase: 'atPitbox',
        pitExitInputs: { throttle: true, clutch: true },
      });

      mockSnapshots((key) => {
        if (key === 'OnPitRoad') return true;
        return undefined;
      });

      // At pitbox (within 10m)
      vi.mocked(usePitboxPosition).mockReturnValue({
        ...defaultPositionResult,
        distanceToPit: 5,
      });

      const { getByText } = render(<PitlaneHelper />);

      expect(getByText('thr')).toBeInTheDocument();
    });

    it('hides inputs before pitbox when phase is "atPitbox"', () => {
      vi.mocked(usePitlaneHelperSettings).mockReturnValue({
        ...defaultConfig,
        showPitExitInputs: true,
        showInputsPhase: 'atPitbox',
        pitExitInputs: { throttle: true, clutch: true },
      });

      mockSnapshots((key) => {
        if (key === 'OnPitRoad') return true;
        return undefined;
      });

      // Before pitbox (more than 10m away)
      vi.mocked(usePitboxPosition).mockReturnValue({
        ...defaultPositionResult,
        distanceToPit: 50,
      });

      const { queryByText } = render(<PitlaneHelper />);

      expect(queryByText('thr')).not.toBeInTheDocument();
    });

    it('shows inputs only after pitbox when phase is "afterPitbox"', () => {
      vi.mocked(usePitlaneHelperSettings).mockReturnValue({
        ...defaultConfig,
        showPitExitInputs: true,
        showInputsPhase: 'afterPitbox',
        pitExitInputs: { throttle: true, clutch: true },
      });

      mockSnapshots((key) => {
        if (key === 'OnPitRoad') return true;
        return undefined;
      });

      // Past pitbox (negative distance, more than 10m)
      vi.mocked(usePitboxPosition).mockReturnValue({
        ...defaultPositionResult,
        distanceToPit: -25,
      });

      const { getByText } = render(<PitlaneHelper />);

      expect(getByText('thr')).toBeInTheDocument();
    });
  });

  describe('Traffic Display', () => {
    it('shows pitlane traffic when cars are present', () => {
      vi.mocked(usePitlaneTraffic).mockReturnValue({
        carsAhead: 2,
        carsBehind: 1,
        totalCars: 3,
      });

      const { getByText } = render(<PitlaneHelper />);

      expect(getByText('2 ahead · 1 behind')).toBeInTheDocument();
    });

    it('hides traffic when no cars in pitlane', () => {
      vi.mocked(usePitlaneTraffic).mockReturnValue({
        carsAhead: 0,
        carsBehind: 0,
        totalCars: 0,
      });

      const { queryByText } = render(<PitlaneHelper />);

      expect(queryByText(/ahead · behind/)).not.toBeInTheDocument();
    });

    it('hides traffic when disabled in config', () => {
      vi.mocked(usePitlaneHelperSettings).mockReturnValue({
        ...defaultConfig,
        showPitlaneTraffic: false,
      });

      vi.mocked(usePitlaneTraffic).mockReturnValue({
        carsAhead: 2,
        carsBehind: 1,
        totalCars: 3,
      });

      const { queryByText } = render(<PitlaneHelper />);

      expect(queryByText(/ahead · behind/)).not.toBeInTheDocument();
    });
  });

  describe('Fuel projection', () => {
    it('maps virtual energy, fuel level and fuel ratio', () => {
      mockSnapshots((key) => (key === 'OnPitRoad' ? true : undefined));
      vi.mocked(context.useFuelProjectionSnapshot).mockReturnValue({
        virtualEnergyPct: 45,
        fuelLevel: 12.3,
        fuelRatio: 1.5,
      } as never);

      const { getByText } = render(<PitlaneHelper />);

      expect(getByText(/VE 45%/)).toBeInTheDocument();
      expect(getByText(/Fuel 12\.3L/)).toBeInTheDocument();
      expect(getByText(/150 L\/% VE/)).toBeInTheDocument();
    });
  });
});
