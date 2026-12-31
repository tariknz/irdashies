import { Meta, StoryObj } from '@storybook/react-vite';
import { useEffect, type ReactNode, useState } from 'react';
import { FuelCalculator } from './FuelCalculator';
import {
  DynamicTelemetrySelector,
  ChannelSnapshotDecorator,
  TelemetryDecorator,
} from '@irdashies/storybook';
import { useFuelStore } from '@irdashies/context';
import { defaultFuelCalculatorSettings } from './defaults';
import type { FuelLapData } from './types';
import { demoFuelData } from './demoData';
import type { LayoutNode } from '@irdashies/types';

const OverlayFrame = ({
  children,
  height,
}: {
  children: ReactNode;
  height: 260 | 520;
}) => (
  <div
    className={`w-[300px] [&>div]:min-h-full ${height === 520 ? 'min-h-[520px]' : 'min-h-[260px]'}`}
  >
    {children}
  </div>
);

const strategyLayout: LayoutNode = {
  id: 'fuel-strategy',
  type: 'box',
  direction: 'col',
  widgets: ['fuelHeader', 'fuelGauge', 'fuelGrid'],
};

const strategyWithHistoryLayout: LayoutNode = {
  id: 'fuel-strategy-history',
  type: 'box',
  direction: 'col',
  widgets: ['fuelHeader', 'fuelGauge', 'fuelGrid', 'fuelGraph'],
};

const strategyWithPlanningLayout: LayoutNode = {
  id: 'fuel-strategy-planning',
  type: 'box',
  direction: 'col',
  widgets: [
    'fuelHeader',
    'fuelGauge',
    'fuelGrid',
    'fuelTargetMessage',
    'fuelScenarios',
  ],
};

const targetPitMessageLayout: LayoutNode = {
  id: 'fuel-target-pit-message',
  type: 'box',
  direction: 'col',
  widgets: ['fuelHeader', 'fuelGauge', 'fuelTargetMessage'],
};

const fuelSaveTargetsLayout: LayoutNode = {
  id: 'fuel-save-targets',
  type: 'box',
  direction: 'col',
  widgets: ['fuelHeader', 'fuelGauge', 'fuelEconomyPredict'],
};

const fuelAtFinishLayout: LayoutNode = {
  id: 'fuel-at-finish',
  type: 'box',
  direction: 'col',
  widgets: ['fuelHeader', 'fuelGauge', 'fuelAtFinish'],
};

const sideBySideLayout: LayoutNode = {
  id: 'fuel-side-by-side',
  type: 'split',
  direction: 'row',
  children: [
    {
      id: 'fuel-side-by-side-main',
      type: 'split',
      direction: 'col',
      weight: 2,
      children: [
        {
          id: 'fuel-side-by-side-gauge',
          type: 'box',
          direction: 'col',
          widgets: ['fuelHeader', 'fuelGauge'],
        },
        {
          id: 'fuel-side-by-side-grid',
          type: 'box',
          direction: 'col',
          widgets: ['fuelGrid'],
        },
      ],
    },
    {
      id: 'fuel-side-by-side-finish',
      type: 'box',
      direction: 'col',
      weight: 1,
      widgets: ['fuelAtFinish'],
    },
  ],
};

const baselineArgs = {
  ...defaultFuelCalculatorSettings,
  showOnlyWhenOnTrack: false,
  layoutTree: strategyLayout,
  showFuelStatusBorder: false,
};

const previewProjection = {
  isReplay: false,
  fuelLevel: demoFuelData.fuelLevel,
  fuelLevelPct: demoFuelData.fuelLevel / 60,
  currentLap: demoFuelData.currentLap,
  lapDistPct: 0.55,
  currentLapUsage: demoFuelData.currentLapUsage ?? 0,
  projectedLapUsage: demoFuelData.projectedLapUsage ?? 0,
  lastLapUsage: demoFuelData.lastLapUsage,
  sessionLapsRemain: demoFuelData.lapsRemaining,
  sessionTimeRemain: 2700,
  sessionTimeTotal: 3600,
  sessionFlags: 0,
  sessionState: 4,
  sessionNum: 0,
  sessionLaps: demoFuelData.totalLaps,
  calculatedTotalRaceLaps: demoFuelData.totalLaps,
  estimatedLapsRemaining: 0,
  hasValidRaceEstimate: false,
  isFixedLapRace: true,
  sessionType: 'Race',
  isOnTrack: true,
  fuelTankCapacity: 60,
  completedLaps: [],
  engine: {
    accumulatedRefuel: 0,
    isLapDistPctReset: false,
    lapCrossingTime: 180,
    lapStartFuel: 33.9,
    lastLap: 2,
    lastLapDistPct: 0.55,
    lastSessionFlags: 0,
    wasOnPitRoad: false,
    lapStartVirtualEnergy: 0,
    accumulatedEnergyRefill: 0,
  },
};

export default {
  component: FuelCalculator,
  title: 'widgets/FuelCalculator',
  args: baselineArgs,
  decorators: [
    TelemetryDecorator(),
    ChannelSnapshotDecorator({ 'fuel.projection': previewProjection }),
    (Story, context) => (
      <OverlayFrame
        height={
          context.id.includes('strategy-with-history') ||
          context.id.includes('strategy-with-pit-planning')
            ? 520
            : 260
        }
      >
        <Story />
      </OverlayFrame>
    ),
  ],
} satisfies Meta<typeof FuelCalculator>;

type Story = StoryObj<typeof FuelCalculator>;

/** The default overlay: one strategy hierarchy, aligned with Standings/Relative. */
export const Primary: Story = {
  decorators: [
    (Story) => (
      <MockFuelDataProvider>
        <Story />
      </MockFuelDataProvider>
    ),
  ],
  args: { ...baselineArgs, previewData: demoFuelData },
};

/** LMU energy-limited car: VE gauge, VE consumption row and fuel ratio advice. */
export const LmuVirtualEnergy: Story = {
  decorators: [
    (Story) => (
      <MockFuelDataProvider>
        <Story />
      </MockFuelDataProvider>
    ),
    TelemetryDecorator(),
  ],
  args: {
    ...baselineArgs,
    previewData: {
      ...demoFuelData,
      isEnergyLimited: true,
      virtualEnergy: 62,
      maxVirtualEnergy: 100,
      avgVirtualEnergyPerLap: 4.1,
      lastLapVirtualEnergyUsage: 4.2,
      lapsWithEnergy: 15.1,
      energyToFinish: 78,
      energyToAdd: 16,
      currentFuelRatio: 0.9,
      recommendedFuelRatio: 0.51,
    },
  },
};

/** LMU energy-limited car: fuel at end also shows the virtual-energy balance. */
export const LmuFinishFuel: Story = {
  decorators: [
    (Story) => (
      <MockFuelDataProvider>
        <Story />
      </MockFuelDataProvider>
    ),
    TelemetryDecorator(),
  ],
  args: {
    ...baselineArgs,
    layoutTree: fuelAtFinishLayout,
    previewData: {
      ...demoFuelData,
      isEnergyLimited: true,
      virtualEnergy: 62,
      maxVirtualEnergy: 100,
      avgVirtualEnergyPerLap: 4.1,
      lastLapVirtualEnergyUsage: 4.2,
      lapsWithEnergy: 15.1,
      energyToFinish: 78,
      energyToAdd: 16,
      currentFuelRatio: 0.9,
      recommendedFuelRatio: 0.51,
      fuelAtFinish: -42.3,
    },
  },
};

/** Guards the widest consumption label at a font size that exceeded the old fixed column. */
export const Avg10AtLargerFontSize: Story = {
  decorators: [
    (Story) => (
      <MockFuelDataProvider>
        <Story />
      </MockFuelDataProvider>
    ),
    TelemetryDecorator(),
  ],
  args: {
    ...baselineArgs,
    avgLapsCount: 10,
    widgetStyles: {
      fuelGrid: {
        labelFontSize: 14,
        valueFontSize: 15,
      },
    },
    previewData: demoFuelData,
  },
};

/** Fuel required at the next stop fits within the car's usable tank capacity. */
export const RefuelFitsTank: Story = {
  decorators: [
    (Story) => (
      <MockFuelDataProvider>
        <Story />
      </MockFuelDataProvider>
    ),
    TelemetryDecorator(),
  ],
  args: { ...baselineArgs, previewData: demoFuelData },
};

/** Fuel required exceeds one tank, signalling that another stop is necessary. */
export const RefuelExceedsTank: Story = {
  decorators: [
    (Story) => (
      <MockFuelDataProvider>
        <Story />
      </MockFuelDataProvider>
    ),
    TelemetryDecorator(),
  ],
  args: {
    ...baselineArgs,
    previewData: {
      ...demoFuelData,
      fuelLevel: 8,
      lapsWithFuel: 3.4,
      fuelToAdd: 66.9,
      pitWindowOpen: 4,
      pitWindowClose: 5.4,
      fuelAtFinish: -66.9,
      stopsRemaining: 2,
      earliestPitLap: 4,
      fuelStatus: 'danger',
    },
  },
};

/** Verifies that the layout tree, grid order, and visibility settings are applied. */
export const StrategyWithHistory: Story = {
  decorators: [
    (Story) => (
      <MockFuelDataProvider>
        <Story />
      </MockFuelDataProvider>
    ),
    TelemetryDecorator(),
  ],
  args: {
    ...baselineArgs,
    layoutTree: strategyWithHistoryLayout,
    fuelHistoryType: 'histogram',
    showLastLap: true,
    consumptionGridOrder: [
      'last',
      'avg',
      'max',
      'min',
      'avg10',
      'curr',
      'qual',
    ],
    previewData: demoFuelData,
  },
};

/** Text history within the complete strategy overlay. */
export const StrategyWithTableHistory: Story = {
  decorators: [
    ChannelSnapshotDecorator({
      'fuel.projection': {
        ...previewProjection,
        currentLap: 6,
        completedLaps: [2.28, 2.4, 2.3, 2.32, 2.4].map((fuelUsed, index) => ({
          lapNumber: index + 1,
          sessionNum: 0,
          fuelUsed,
          lapTime: 90,
          isGreenFlag: true,
          isValidForCalc: true,
          isOutLap: false,
          timestamp: Date.UTC(2026, 0, 1) + index * 90000,
        })),
      },
    }),
  ],
  args: {
    ...baselineArgs,
    layoutTree: strategyWithHistoryLayout,
    fuelHistoryType: 'table',
    fuelHistoryLapCount: 5,
    previewData: { ...demoFuelData, currentLap: 6, lastFinishedLap: 5 },
  },
};

export const StrategyWithThreeLapHistory: Story = {
  ...StrategyWithTableHistory,
  args: { ...StrategyWithTableHistory.args, fuelHistoryLapCount: 3 },
};

/** Planning tools deliberately sit below the core strategy, rather than competing with it. */
export const StrategyWithPitPlanning: Story = {
  decorators: [
    (Story) => (
      <MockFuelDataProvider>
        <Story />
      </MockFuelDataProvider>
    ),
    TelemetryDecorator(),
  ],
  args: {
    ...baselineArgs,
    layoutTree: strategyWithPlanningLayout,
    enableTargetPitLap: true,
    targetPitLap: 15,
    showFuelScenarios: true,
    previewData: demoFuelData,
  },
};

/** Isolates the target pit instruction so its copy and spacing can be reviewed. */
export const TargetPitMessage: Story = {
  decorators: [
    (Story) => (
      <MockFuelDataProvider>
        <Story />
      </MockFuelDataProvider>
    ),
    TelemetryDecorator(),
  ],
  args: {
    ...baselineArgs,
    layoutTree: targetPitMessageLayout,
    enableTargetPitLap: true,
    targetPitLap: 15,
    previewData: demoFuelData,
  },
};

/** Isolates the three fuel-save targets, including the selected recommendation. */
export const FuelSaveTargets: Story = {
  decorators: [
    (Story) => (
      <MockFuelDataProvider>
        <Story />
      </MockFuelDataProvider>
    ),
    TelemetryDecorator(),
  ],
  args: {
    ...baselineArgs,
    layoutTree: fuelSaveTargetsLayout,
    previewData: demoFuelData,
  },
};

/** Shows the optional, explicit fuel balance expected at the chequered flag. */
export const FuelAtFinish: Story = {
  decorators: [
    (Story) => (
      <MockFuelDataProvider>
        <Story />
      </MockFuelDataProvider>
    ),
    TelemetryDecorator(),
  ],
  args: {
    ...baselineArgs,
    layoutTree: fuelAtFinishLayout,
    previewData: demoFuelData,
  },
};

export const SideBySideGroups: Story = {
  args: { layoutTree: sideBySideLayout },
};

/** Confirms unit formatting without changing the strategy layout. */
export const Gallons: Story = {
  decorators: [
    (Story) => (
      <MockFuelDataProvider>
        <Story />
      </MockFuelDataProvider>
    ),
    TelemetryDecorator(),
  ],
  args: {
    ...baselineArgs,
    fuelUnits: 'gal',
    previewData: demoFuelData,
  },
};

/** An amber shell makes the approaching pit decision visible without relying on the table. */
export const Caution: Story = {
  decorators: [
    (Story) => (
      <MockFuelDataProvider>
        <Story />
      </MockFuelDataProvider>
    ),
    TelemetryDecorator(),
  ],
  args: {
    ...baselineArgs,
    showFuelStatusBorder: true,
    previewData: { ...demoFuelData, fuelStatus: 'caution' },
  },
};

/** A new session communicates uncertainty explicitly while calculations establish a trend. */
export const LowConfidence: Story = {
  decorators: [
    (Story) => (
      <MockFuelDataProvider lapCount={1}>
        <Story />
      </MockFuelDataProvider>
    ),
    TelemetryDecorator(),
  ],
  args: {
    ...baselineArgs,
    previewData: {
      ...demoFuelData,
      confidence: 'low',
      lapsRange: [28, 36],
    },
  },
};

/** A live-data picker for checking the baseline against recorded sessions. */
export const DynamicTelemetry: Story = {
  decorators: [
    (Story, context) => {
      const [selectedPath, setSelectedPath] = useState(
        '/test-data/1745291694179'
      );

      return (
        <>
          <DynamicTelemetrySelector
            onPathChange={setSelectedPath}
            initialPath={selectedPath}
          />
          {TelemetryDecorator(selectedPath)(Story, context)}
        </>
      );
    },
  ],
};

const MockFuelDataProvider = ({
  children,
  lapCount = 30,
}: {
  children: ReactNode;
  lapCount?: number;
}) => {
  const addLapData = useFuelStore((state) => state.addLapData);
  const updateLapCrossing = useFuelStore((state) => state.updateLapCrossing);
  const clearAllData = useFuelStore((state) => state.clearAllData);

  useEffect(() => {
    clearAllData();

    const variations = [
      -0.3, 0, 0.05, -0.02, 0.02, -0.05, 0.08, 0, 0.01, -0.06, 0.15, -0.1, 0.03,
      -0.02, 0.05,
    ];
    const mockLaps: FuelLapData[] = Array.from(
      { length: lapCount },
      (_, index) => ({
        lapNumber: index + 1,
        fuelUsed: 2.1 + variations[index % variations.length],
        lapTime: 90 + (index % 3),
        isGreenFlag: true,
        isValidForCalc: true,
        isOutLap: false,
        timestamp: Date.UTC(2025, 0, 1) + index * 100000,
      })
    );

    mockLaps.forEach((lap) => addLapData(lap));
    updateLapCrossing(0.1, 35.5, 2700, 31, false);

    return () => clearAllData();
  }, [addLapData, clearAllData, lapCount, updateLapCrossing]);

  return <>{children}</>;
};
