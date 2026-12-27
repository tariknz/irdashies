import { Decorator, Meta, StoryObj } from '@storybook/react-vite';
import { Standings } from './Standings';
import { REACTIVE_COLUMNS } from './reactiveColumns';
import {
  CaptureChannelDecorator,
  TelemetryDecorator,
  DynamicTelemetrySelector,
  TelemetryDecoratorWithConfig,
  ChannelSnapshotDecorator,
  standingsStorySnapshot,
  finishedStandingsStorySnapshot,
  sessionBarStorySnapshot,
  trackStateStorySnapshot,
  timedRaceTimingSnapshot,
  fixedLapRaceTimingSnapshot,
  fixturePlans,
  RACE_SESSION_NUM,
} from '@irdashies/storybook';
import {
  useLapTimesStoreUpdater,
  usePitLapStoreUpdater,
  useDrivingState,
  useWeekendInfoNumCarClasses,
  useTelemetryValue,
  useSessionName,
  useSessionLaps,
  usePushToPassStoreUpdater,
  useSessionDrivers,
  type P2PDisplayState,
} from '@irdashies/context';
import type {
  ChannelPayloads,
  SessionTimingSnapshot,
  StandingsConfig,
  StandingsWidgetSettings,
} from '@irdashies/types';
import {
  defaultDashboard,
  getWidgetDefaultConfig,
  type WidgetCorners,
} from '@irdashies/types';
import {
  calculateIRatingGain,
  type CalculationResult,
  type RaceResult,
} from '@irdashies/utils/iratingGain';
import { useState, Fragment, useMemo } from 'react';
import { DriverClassHeader } from './components/DriverClassHeader/DriverClassHeader';
import { DriverInfoRow } from './components/DriverInfoRow/DriverInfoRow';
import type { ResolvedDriverTag } from './hooks/useDriverTagMap';
import { SessionBar } from './components/SessionBar/SessionBar';

import { TitleBar } from './components/TitleBar/TitleBar';
import { ThemeManager } from '../ThemeManager/ThemeManager';
import { WidgetScale } from '@irdashies/domain/widgetPresentation/WidgetScale';
import {
  useCarClassStats,
  useDriverStandings,
  useStandingsSettings,
  useHighlightColor,
} from './hooks';
import { useDriverIncidents, useSessionLapCount, useBrakeBias } from './hooks';
import { useCurrentTime } from './hooks/useCurrentTime';
import { carClassLabel } from './hooks/getCarClassDisplayName';
import { useT } from '@irdashies/i18n';
import { useTrackWetness } from './hooks/useTrackWetness';
import { usePrecipitation } from './hooks/usePrecipitation';
import { useTrackTemperature } from './hooks/useTrackTemperature';
import { formatTime } from '../../utils/time';
import {
  ClockIcon,
  CloudRainIcon,
  DropIcon,
  RoadHorizonIcon,
  ThermometerIcon,
  TireIcon,
} from '@phosphor-icons/react';

// Custom component that renders standings without header/footer session bars
const StandingsWithoutHeaderFooter = () => {
  const settings = useStandingsSettings();
  const { isDriving } = useDrivingState();

  useLapTimesStoreUpdater(true);

  usePitLapStoreUpdater(true);

  const standings = useDriverStandings(settings);
  const classStats = useCarClassStats();
  const t = useT('widgets/standings');
  const numCarClasses = useWeekendInfoNumCarClasses();
  const isMultiClass = (numCarClasses ?? 0) > 1;
  const highlightColor = useHighlightColor();

  if (settings?.showOnlyWhenOnTrack && !isDriving) {
    return <></>;
  }

  return (
    <div
      className={`w-full bg-slate-800/(--bg-opacity) rounded-sm p-2 text-white overflow-hidden`}
      style={{
        ['--bg-opacity' as string]: `${settings?.background?.opacity ?? 0}%`,
      }}
    >
      <TitleBar titleBarSettings={settings?.titleBar} />
      <table className="w-full table-auto text-sm border-separate border-spacing-y-0.5">
        <tbody>
          {standings.map(([classId, classStandings]) =>
            classStandings.length > 0 ? (
              <Fragment key={classId}>
                <DriverClassHeader
                  key={classId}
                  className={carClassLabel(classStats?.[classId], classId, t)}
                  classColor={
                    isMultiClass ? classStats?.[classId]?.color : highlightColor
                  }
                  totalDrivers={classStats?.[classId]?.total}
                  sof={classStats?.[classId]?.sof}
                  highlightColor={highlightColor}
                  isMultiClass={isMultiClass}
                  colSpan={100}
                />
                {classStandings.map((result) => (
                  <DriverInfoRow
                    hasDriverRatings
                    isAI={false}
                    key={result.carIdx}
                    carIdx={result.carIdx}
                    classColor={result.carClass.color}
                    carNumber={
                      (settings?.carNumber?.enabled ?? true)
                        ? result.driver?.carNum || ''
                        : undefined
                    }
                    name={result.driver?.name || ''}
                    isPlayer={result.isPlayer}
                    hasFastestTime={result.hasFastestTime}
                    delta={settings?.delta?.enabled ? result.delta : undefined}
                    gap={settings?.gap?.enabled ? result.gap : undefined}
                    interval={
                      settings?.interval?.enabled ? result.interval : undefined
                    }
                    position={result.classPosition}
                    lap={result.lap}
                    iratingChangeValue={
                      settings?.iratingChange?.enabled
                        ? result.iratingChange
                        : undefined
                    }
                    lastTime={
                      settings?.lastTime?.enabled ? result.lastTime : undefined
                    }
                    fastestTime={
                      settings?.fastestTime?.enabled
                        ? result.fastestTime
                        : undefined
                    }
                    lastTimeState={
                      settings?.lastTime?.enabled
                        ? result.lastTimeState
                        : undefined
                    }
                    onPitRoad={result.onPitRoad}
                    onTrack={result.onTrack}
                    radioActive={result.radioActive}
                    isMultiClass={isMultiClass}
                    flairId={
                      (settings?.countryFlags?.enabled ?? true)
                        ? result.driver?.flairId
                        : undefined
                    }
                    tireCompound={
                      (settings?.compound?.enabled ?? true)
                        ? result.tireCompound
                        : undefined
                    }
                    carId={result.carId}
                    lastPitLap={result.lastPitLap}
                    lastLap={result.lastLap}
                    carTrackSurface={result.carTrackSurface}
                    prevCarTrackSurface={result.prevCarTrackSurface}
                    license={
                      settings?.badge?.enabled
                        ? result.driver?.license
                        : undefined
                    }
                    rating={
                      settings?.badge?.enabled
                        ? result.driver?.rating
                        : undefined
                    }
                    lapTimeDeltas={
                      settings?.lapTimeDeltas?.enabled
                        ? result.lapTimeDeltas
                        : undefined
                    }
                    numLapDeltasToShow={
                      settings?.lapTimeDeltas?.enabled
                        ? settings.lapTimeDeltas.numLaps
                        : undefined
                    }
                    displayOrder={settings?.displayOrder}
                    currentSessionType={result.currentSessionType}
                    config={settings}
                    highlightColor={highlightColor}
                    dnf={result.dnf}
                    repair={result.repair}
                    penalty={result.penalty}
                    slowdown={result.slowdown}
                  />
                ))}
              </Fragment>
            ) : null
          )}
        </tbody>
      </table>
    </div>
  );
};

export default {
  component: Standings,
  title: 'widgets/Standings',
  decorators: [
    ChannelSnapshotDecorator({
      'lap-times.snapshot': {
        lapTimes: [],
        lapTimeHistory: [],
        sessionNum: null,
        version: 0,
      },
      'standings.snapshot': standingsStorySnapshot,
      'track-state.snapshot': trackStateStorySnapshot,
      'session-bar.snapshot': sessionBarStorySnapshot,
    }),
  ],
} as Meta;

type Story = StoryObj<typeof Standings>;

export const Primary: Story = {
  decorators: [TelemetryDecorator()],
};

/**
 * Every column that can be reactive is: each stays hidden until a driver has
 * data for it, and the widget fits its content.
 */
export const ReactiveColumns: Story = {
  decorators: [
    TelemetryDecoratorWithConfig(undefined, {
      standings: {
        reactiveColumns: Object.keys(REACTIVE_COLUMNS),
        lapTimeDeltas: { enabled: true, numLaps: 3 },
      },
    }),
  ],
};

export const RowSeparators: Story = {
  decorators: [
    TelemetryDecoratorWithConfig(undefined, {
      standings: { rowSeparators: true },
    }),
  ],
};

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

export const MultiClassPCC: Story = {
  decorators: [TelemetryDecorator('/test-data/1731391056221')],
};

export const MultiClassPCCWithClio: Story = {
  decorators: [TelemetryDecorator('/test-data/1731637331038')],
};

const strengthOfFieldCapture = '/test-data/1767346240219';

/** General > Corner Radius: 0 is square, 100% the default, up to 400%. */
export const CornerRadius: StoryObj<{ cornerRadius: number }> = {
  args: { cornerRadius: 300 },
  argTypes: {
    cornerRadius: { control: { type: 'range', min: 0, max: 400, step: 25 } },
  },
  decorators: [
    (Story, context) =>
      TelemetryDecoratorWithConfig(
        undefined,
        {},
        { cornerRadius: context.args.cornerRadius }
      )(Story, context),
  ],
  render: () => (
    <ThemeManager>
      <Standings />
    </ThemeManager>
  ),
};

/** A widget's own corners, which override the general Corner Radius. */
export const OwnCorners: StoryObj<WidgetCorners> = {
  args: { tl: 16, tr: 0, br: 16, bl: 0 },
  argTypes: Object.fromEntries(
    ['tl', 'tr', 'br', 'bl'].map((corner) => [
      corner,
      { control: { type: 'range', min: 0, max: 32, step: 1 } },
    ])
  ),
  decorators: [TelemetryDecorator()],
  render: (corners) => (
    <ThemeManager>
      <WidgetScale corners={corners}>
        <Standings />
      </WidgetScale>
    </ThemeManager>
  ),
};

export const StrengthOfField: StoryObj<{ showStrengthOfField: boolean }> = {
  args: { showStrengthOfField: true },
  argTypes: { showStrengthOfField: { control: 'boolean' } },
  decorators: [
    CaptureChannelDecorator(strengthOfFieldCapture),
    (Story, context) =>
      TelemetryDecoratorWithConfig(strengthOfFieldCapture, {
        standings: {
          headerBar: {
            ...getWidgetDefaultConfig('standings').headerBar,
            strengthOfField: {
              enabled: context.args.showStrengthOfField === true,
            },
          },
        },
      })(Story, context),
  ],
};

// Component that calculates irating change for the standings (demo only)
const StandingsWithIRatingCalculation = () => {
  const settings = useStandingsSettings();
  const { isDriving } = useDrivingState();
  const standings = useDriverStandings(settings);
  const classStats = useCarClassStats();
  const t = useT('widgets/standings');
  const numCarClasses = useWeekendInfoNumCarClasses();
  const isMultiClass = (numCarClasses ?? 0) > 1;
  const highlightColor = useHighlightColor();

  useLapTimesStoreUpdater(true);
  usePitLapStoreUpdater(true);

  // Manually apply irating calculation for demo purposes
  const standingsWithIRating = useMemo(() => {
    const grouped = standings.map(([classId, classStandings]) => {
      const raceResultsInput: RaceResult<number>[] = classStandings
        .filter((s) => !!s.classPosition)
        .map((driverStanding) => ({
          driver: driverStanding.carIdx,
          finishRank: driverStanding.classPosition ?? 0,
          startIRating: driverStanding.driver.rating,
          started: true,
        }));

      if (raceResultsInput.length === 0) {
        return [classId, classStandings] as [string, typeof classStandings];
      }

      const iratingResults = calculateIRatingGain(raceResultsInput);
      const iratingMap = new Map<number, number>();
      iratingResults.forEach((result: CalculationResult<number>) => {
        iratingMap.set(result.raceResult.driver, result.iratingChange);
      });

      const augmented = classStandings.map((s) => ({
        ...s,
        iratingChange: iratingMap.get(s.carIdx),
      }));
      return [classId, augmented] as [string, typeof augmented];
    });
    return grouped;
  }, [standings]);

  if (settings?.showOnlyWhenOnTrack && !isDriving) {
    return <></>;
  }

  return (
    <div
      className={`w-full bg-slate-800/(--bg-opacity) rounded-sm p-2 text-white overflow-hidden`}
      style={{
        ['--bg-opacity' as string]: `${settings?.background?.opacity ?? 0}%`,
      }}
    >
      <TitleBar titleBarSettings={settings?.titleBar} />
      <table className="w-full table-auto text-sm border-separate border-spacing-y-0.5">
        <tbody>
          {standingsWithIRating.map(([classId, classStandings]) =>
            classStandings.length > 0 ? (
              <Fragment key={classId}>
                <DriverClassHeader
                  key={classId}
                  className={carClassLabel(classStats?.[classId], classId, t)}
                  classColor={
                    isMultiClass ? classStats?.[classId]?.color : highlightColor
                  }
                  totalDrivers={classStats?.[classId]?.total}
                  sof={classStats?.[classId]?.sof}
                  highlightColor={highlightColor}
                  isMultiClass={isMultiClass}
                  colSpan={100}
                />
                {classStandings.map((result) => (
                  <DriverInfoRow
                    hasDriverRatings
                    isAI={false}
                    key={result.carIdx}
                    carIdx={result.carIdx}
                    classColor={result.carClass.color}
                    carNumber={
                      (settings?.carNumber?.enabled ?? true)
                        ? result.driver?.carNum || ''
                        : undefined
                    }
                    name={result.driver?.name || ''}
                    isPlayer={result.isPlayer}
                    hasFastestTime={result.hasFastestTime}
                    delta={settings?.delta?.enabled ? result.delta : undefined}
                    gap={settings?.gap?.enabled ? result.gap : undefined}
                    interval={
                      settings?.interval?.enabled ? result.interval : undefined
                    }
                    position={result.classPosition}
                    lap={result.lap}
                    iratingChangeValue={
                      settings?.iratingChange?.enabled
                        ? result.iratingChange
                        : undefined
                    }
                    lastTime={
                      settings?.lastTime?.enabled ? result.lastTime : undefined
                    }
                    fastestTime={
                      settings?.fastestTime?.enabled
                        ? result.fastestTime
                        : undefined
                    }
                    lastTimeState={
                      settings?.lastTime?.enabled
                        ? result.lastTimeState
                        : undefined
                    }
                    onPitRoad={result.onPitRoad}
                    onTrack={result.onTrack}
                    radioActive={result.radioActive}
                    isMultiClass={isMultiClass}
                    flairId={
                      (settings?.countryFlags?.enabled ?? true)
                        ? result.driver?.flairId
                        : undefined
                    }
                    tireCompound={
                      (settings?.compound?.enabled ?? true)
                        ? result.tireCompound
                        : undefined
                    }
                    carId={result.carId}
                    lastPitLap={result.lastPitLap}
                    lastLap={result.lastLap}
                    carTrackSurface={result.carTrackSurface}
                    prevCarTrackSurface={result.prevCarTrackSurface}
                    license={
                      settings?.badge?.enabled
                        ? result.driver?.license
                        : undefined
                    }
                    rating={
                      settings?.badge?.enabled
                        ? result.driver?.rating
                        : undefined
                    }
                    lapTimeDeltas={
                      settings?.lapTimeDeltas?.enabled
                        ? result.lapTimeDeltas
                        : undefined
                    }
                    numLapDeltasToShow={
                      settings?.lapTimeDeltas?.enabled
                        ? settings.lapTimeDeltas.numLaps
                        : undefined
                    }
                    displayOrder={settings?.displayOrder}
                    currentSessionType={result.currentSessionType}
                    config={settings}
                    highlightColor={highlightColor}
                    dnf={result.dnf}
                    repair={result.repair}
                    penalty={result.penalty}
                    slowdown={result.slowdown}
                  />
                ))}
              </Fragment>
            ) : null
          )}
        </tbody>
      </table>
    </div>
  );
};

export const MultiClassPlayground: Story = {
  argTypes: {
    numNonClassDrivers: {
      control: { type: 'number', min: 0, max: 10 },
      name: 'Drivers from other classes',
    },
    numTopDrivers: {
      control: { type: 'number', min: 0, max: 10 },
      name: "Top drivers to always show in player's class",
    },
  },
  args: {
    numNonClassDrivers: 3,
    numTopDrivers: 3,
  },
  render: () => <StandingsWithIRatingCalculation />,
  decorators: [
    (Story, context) => {
      const { numNonClassDrivers, numTopDrivers } = context.args as {
        numNonClassDrivers: number;
        numTopDrivers: number;
      };
      const standingsConfig = defaultDashboard.widgets.find(
        (w) => w.id === 'standings'
      )?.config as StandingsConfig;

      return TelemetryDecoratorWithConfig('/test-data/1731637331038', {
        standings: {
          ...standingsConfig,
          iratingChange: { enabled: true },
          driverStandings: {
            ...standingsConfig?.driverStandings,
            numNonClassDrivers,
            numTopDrivers,
          },
        },
      })(Story, context);
    },
  ],
};

export const SupercarsRace: Story = {
  decorators: [TelemetryDecorator('/test-data/1732274253573')],
};

export const AdvancedMX5: Story = {
  decorators: [TelemetryDecorator('/test-data/1732260478001')],
};

export const GT3Practice: Story = {
  decorators: [TelemetryDecorator('/test-data/1732355190142')],
};

const flagsBeforeTimedLapCapture = '/test-data/1732355190142';
const REPAIR_FLAG = 0x00100000;

/**
 * Flags every third car for repair, so practice drivers with and without a
 * timed lap both carry a meatball. Wraps the capture's channel bridge.
 */
const RepairFlagDecorator: Decorator = (Story) => {
  const base = window.channelBridge;
  window.channelBridge = useMemo(
    () =>
      base && {
        ...base,
        subscribe: (channel, callback) =>
          base.subscribe(channel, (payload) => {
            if (channel !== 'standings.snapshot') return callback(payload);
            const standings = payload as ChannelPayloads['standings.snapshot'];
            const flagged: ChannelPayloads['standings.snapshot'] = {
              ...standings,
              carIdxSessionFlags: standings.carIdxSessionFlags.map(
                (flags, carIdx) =>
                  carIdx % 3 === 0 ? flags | REPAIR_FLAG : flags
              ),
            };
            callback(flagged as typeof payload);
          }),
      },
    [base]
  );
  return <Story />;
};

export const FlagsBeforeTimedLap: Story = {
  decorators: [
    RepairFlagDecorator,
    CaptureChannelDecorator(flagsBeforeTimedLapCapture),
    TelemetryDecorator(flagsBeforeTimedLapCapture),
  ],
};

export const GT3Race: Story = {
  decorators: [TelemetryDecorator('/test-data/1732359661942')],
};

export const LegendsQualifying: Story = {
  decorators: [TelemetryDecorator('/test-data/1731732047131')],
};

export const TestingCustomSessionData: Story = {
  decorators: [TelemetryDecorator('/test-data/GT3 Sprint Arrays')],
};

export const PCCRaceWithMicUse: Story = {
  decorators: [TelemetryDecorator('/test-data/1733030013074')],
};

export const WithFlairs: Story = {
  decorators: [TelemetryDecorator('/test-data/1752616787255')],
};

export const Pitstops: Story = {
  decorators: [TelemetryDecorator('/test-data/1752616787255')],
};

export const SuzukaGT3EnduranceRace: Story = {
  decorators: [TelemetryDecorator('/test-data/1763227688917')],
};

export const HeatRaceFormatRaceStart: Story = {
  decorators: [TelemetryDecorator('/test-data/1772788167371')],
};

export const TeamSession: Story = {
  decorators: [
    TelemetryDecoratorWithConfig('/test-data/1763227688917', {
      standings: {
        teamName: { enabled: true },
        displayOrder: [
          'position',
          'carNumber',
          'countryFlags',
          'badge',
          'teamName',
          'driverName',
          'pitStatus',
          'carManufacturer',
          'compound',
          'iratingChange',
          'gap',
          'interval',
          'fastestTime',
          'lastTime',
          'lapTimeDeltas',
        ],
      },
    }),
  ],
};

const reactiveTeamCapture = '/test-data/1763227688917';

export const ReactiveTeamNames: Story = {
  decorators: [
    CaptureChannelDecorator(reactiveTeamCapture),
    TelemetryDecoratorWithConfig(reactiveTeamCapture, {
      standings: {
        driverName: { enabled: false },
        teamName: { enabled: true },
        pitStatus: { enabled: true },
        reactiveColumns: ['pitStatus'],
      },
    }),
  ],
};

export const TeamSessionWithoutSubtext: Story = {
  decorators: [
    TelemetryDecoratorWithConfig('/test-data/1763227688917', {
      standings: { driverName: { subtext: 'none' } },
    }),
  ],
};

export const TeamSessionDefault: Story = {
  decorators: [TelemetryDecorator('/test-data/1763227688917')],
};

export const TeamSessionDriverWithTeamSubtext: Story = {
  decorators: [
    TelemetryDecoratorWithConfig('/test-data/1763227688917', {
      standings: {
        driverName: { subtext: 'teamName' },
      },
    }),
  ],
};

export const TeamSessionDriverWithTeamSubtextCompact: Story = {
  decorators: [
    TelemetryDecoratorWithConfig(
      '/test-data/1763227688917',
      { standings: { driverName: { subtext: 'teamName' } } },
      { compactMode: 'compact' }
    ),
  ],
};

export const TeamSessionDriverWithTeamSubtextUltra: Story = {
  decorators: [
    TelemetryDecoratorWithConfig(
      '/test-data/1763227688917',
      { standings: { driverName: { subtext: 'teamName' } } },
      { compactMode: 'ultra' }
    ),
  ],
};

export const TeamSessionTeamWithDriverSubtext: Story = {
  decorators: [
    TelemetryDecoratorWithConfig('/test-data/1763227688917', {
      standings: {
        driverName: { enabled: false },
        teamName: { enabled: true, subtext: 'driverName' },
      },
    }),
  ],
};

export const TeamSessionTeamWithDriverSubtextCompact: Story = {
  decorators: [
    TelemetryDecoratorWithConfig(
      '/test-data/1763227688917',
      {
        standings: {
          driverName: { enabled: false },
          teamName: { enabled: true, subtext: 'driverName' },
        },
      },
      { compactMode: 'compact' }
    ),
  ],
};

export const TeamSessionTeamWithDriverSubtextUltra: Story = {
  decorators: [
    TelemetryDecoratorWithConfig(
      '/test-data/1763227688917',
      {
        standings: {
          driverName: { enabled: false },
          teamName: { enabled: true, subtext: 'driverName' },
        },
      },
      { compactMode: 'ultra' }
    ),
  ],
};

// Component that renders standings without header bar but with footer
const StandingsWithoutHeader = () => {
  const settings = useStandingsSettings();
  const { isDriving } = useDrivingState();

  useLapTimesStoreUpdater(true);

  usePitLapStoreUpdater(true);

  const standings = useDriverStandings(settings);
  const classStats = useCarClassStats();
  const t = useT('widgets/standings');
  const numCarClasses = useWeekendInfoNumCarClasses();
  const isMultiClass = (numCarClasses ?? 0) > 1;
  const highlightColor = useHighlightColor();

  if (settings?.showOnlyWhenOnTrack && !isDriving) {
    return <></>;
  }

  return (
    <div
      className={`w-full bg-slate-800/(--bg-opacity) rounded-sm p-2 text-white overflow-hidden`}
      style={{
        ['--bg-opacity' as string]: `${settings?.background?.opacity ?? 0}%`,
      }}
    >
      <TitleBar titleBarSettings={settings?.titleBar} />
      <table className="w-full table-auto text-sm border-separate border-spacing-y-0.5">
        <tbody>
          {standings.map(([classId, classStandings]) =>
            classStandings.length > 0 ? (
              <Fragment key={classId}>
                <DriverClassHeader
                  key={classId}
                  className={carClassLabel(classStats?.[classId], classId, t)}
                  classColor={
                    isMultiClass ? classStats?.[classId]?.color : highlightColor
                  }
                  totalDrivers={classStats?.[classId]?.total}
                  sof={classStats?.[classId]?.sof}
                  highlightColor={highlightColor}
                  isMultiClass={isMultiClass}
                  colSpan={100}
                />
                {classStandings.map((result) => (
                  <DriverInfoRow
                    hasDriverRatings
                    isAI={false}
                    key={result.carIdx}
                    carIdx={result.carIdx}
                    classColor={result.carClass.color}
                    carNumber={
                      (settings?.carNumber?.enabled ?? true)
                        ? result.driver?.carNum || ''
                        : undefined
                    }
                    name={result.driver?.name || ''}
                    isPlayer={result.isPlayer}
                    hasFastestTime={result.hasFastestTime}
                    delta={settings?.delta?.enabled ? result.delta : undefined}
                    gap={settings?.gap?.enabled ? result.gap : undefined}
                    interval={
                      settings?.interval?.enabled ? result.interval : undefined
                    }
                    position={result.classPosition}
                    lap={result.lap}
                    iratingChangeValue={
                      settings?.iratingChange?.enabled
                        ? result.iratingChange
                        : undefined
                    }
                    lastTime={
                      settings?.lastTime?.enabled ? result.lastTime : undefined
                    }
                    fastestTime={
                      settings?.fastestTime?.enabled
                        ? result.fastestTime
                        : undefined
                    }
                    lastTimeState={
                      settings?.lastTime?.enabled
                        ? result.lastTimeState
                        : undefined
                    }
                    onPitRoad={result.onPitRoad}
                    onTrack={result.onTrack}
                    radioActive={result.radioActive}
                    isMultiClass={isMultiClass}
                    flairId={
                      (settings?.countryFlags?.enabled ?? true)
                        ? result.driver?.flairId
                        : undefined
                    }
                    tireCompound={
                      (settings?.compound?.enabled ?? true)
                        ? result.tireCompound
                        : undefined
                    }
                    carId={result.carId}
                    lastPitLap={result.lastPitLap}
                    lastLap={result.lastLap}
                    carTrackSurface={result.carTrackSurface}
                    prevCarTrackSurface={result.prevCarTrackSurface}
                    license={
                      settings?.badge?.enabled
                        ? result.driver?.license
                        : undefined
                    }
                    rating={
                      settings?.badge?.enabled
                        ? result.driver?.rating
                        : undefined
                    }
                    lapTimeDeltas={
                      settings?.lapTimeDeltas?.enabled
                        ? result.lapTimeDeltas
                        : undefined
                    }
                    numLapDeltasToShow={
                      settings?.lapTimeDeltas?.enabled
                        ? settings.lapTimeDeltas.numLaps
                        : undefined
                    }
                    displayOrder={settings?.displayOrder}
                    currentSessionType={result.currentSessionType}
                    config={settings}
                    highlightColor={highlightColor}
                    dnf={result.dnf}
                    repair={result.repair}
                    penalty={result.penalty}
                    slowdown={result.slowdown}
                  />
                ))}
              </Fragment>
            ) : null
          )}
        </tbody>
      </table>
      {settings?.footerBar && (
        <SessionBar settings={settings.footerBar} position="footer" />
      )}
    </div>
  );
};

export const NoHeaderFooter: Story = {
  render: () => <StandingsWithoutHeaderFooter />,
  decorators: [TelemetryDecorator()],
};

export const NoHeader: Story = {
  render: () => <StandingsWithoutHeader />,
  decorators: [TelemetryDecorator()],
};

// Component that renders standings without footer but with header bar
const StandingsWithoutFooter = () => {
  const settings = useStandingsSettings();
  const { isDriving } = useDrivingState();

  useLapTimesStoreUpdater(true);

  usePitLapStoreUpdater(true);

  const standings = useDriverStandings(settings);
  const classStats = useCarClassStats();
  const t = useT('widgets/standings');
  const numCarClasses = useWeekendInfoNumCarClasses();
  const isMultiClass = (numCarClasses ?? 0) > 1;
  const highlightColor = useHighlightColor();

  if (settings?.showOnlyWhenOnTrack && !isDriving) {
    return <></>;
  }

  return (
    <div
      className={`w-full bg-slate-800/(--bg-opacity) rounded-sm p-2 text-white overflow-hidden`}
      style={{
        ['--bg-opacity' as string]: `${settings?.background?.opacity ?? 0}%`,
      }}
    >
      <TitleBar titleBarSettings={settings?.titleBar} />
      {settings?.headerBar && (
        <SessionBar settings={settings.headerBar} position="header" />
      )}
      <table className="w-full table-auto text-sm border-separate border-spacing-y-0.5">
        <tbody>
          {standings.map(([classId, classStandings]) =>
            classStandings.length > 0 ? (
              <Fragment key={classId}>
                <DriverClassHeader
                  key={classId}
                  className={carClassLabel(classStats?.[classId], classId, t)}
                  classColor={
                    isMultiClass ? classStats?.[classId]?.color : highlightColor
                  }
                  totalDrivers={classStats?.[classId]?.total}
                  sof={classStats?.[classId]?.sof}
                  highlightColor={highlightColor}
                  isMultiClass={isMultiClass}
                  colSpan={100}
                />
                {classStandings.map((result) => (
                  <DriverInfoRow
                    hasDriverRatings
                    isAI={false}
                    key={result.carIdx}
                    carIdx={result.carIdx}
                    classColor={result.carClass.color}
                    carNumber={
                      (settings?.carNumber?.enabled ?? true)
                        ? result.driver?.carNum || ''
                        : undefined
                    }
                    name={result.driver?.name || ''}
                    isPlayer={result.isPlayer}
                    hasFastestTime={result.hasFastestTime}
                    delta={settings?.delta?.enabled ? result.delta : undefined}
                    gap={settings?.gap?.enabled ? result.gap : undefined}
                    interval={
                      settings?.interval?.enabled ? result.interval : undefined
                    }
                    position={result.classPosition}
                    lap={result.lap}
                    iratingChangeValue={
                      settings?.iratingChange?.enabled
                        ? result.iratingChange
                        : undefined
                    }
                    lastTime={
                      settings?.lastTime?.enabled ? result.lastTime : undefined
                    }
                    fastestTime={
                      settings?.fastestTime?.enabled
                        ? result.fastestTime
                        : undefined
                    }
                    lastTimeState={
                      settings?.lastTime?.enabled
                        ? result.lastTimeState
                        : undefined
                    }
                    onPitRoad={result.onPitRoad}
                    onTrack={result.onTrack}
                    radioActive={result.radioActive}
                    isMultiClass={isMultiClass}
                    flairId={
                      (settings?.countryFlags?.enabled ?? true)
                        ? result.driver?.flairId
                        : undefined
                    }
                    tireCompound={
                      (settings?.compound?.enabled ?? true)
                        ? result.tireCompound
                        : undefined
                    }
                    carId={result.carId}
                    lastPitLap={result.lastPitLap}
                    lastLap={result.lastLap}
                    carTrackSurface={result.carTrackSurface}
                    prevCarTrackSurface={result.prevCarTrackSurface}
                    license={
                      settings?.badge?.enabled
                        ? result.driver?.license
                        : undefined
                    }
                    rating={
                      settings?.badge?.enabled
                        ? result.driver?.rating
                        : undefined
                    }
                    lapTimeDeltas={
                      settings?.lapTimeDeltas?.enabled
                        ? result.lapTimeDeltas
                        : undefined
                    }
                    numLapDeltasToShow={
                      settings?.lapTimeDeltas?.enabled
                        ? settings.lapTimeDeltas.numLaps
                        : undefined
                    }
                    displayOrder={settings?.displayOrder}
                    currentSessionType={result.currentSessionType}
                    config={settings}
                    highlightColor={highlightColor}
                    dnf={result.dnf}
                    repair={result.repair}
                    penalty={result.penalty}
                    slowdown={result.slowdown}
                  />
                ))}
              </Fragment>
            ) : null
          )}
        </tbody>
      </table>
    </div>
  );
};

export const NoFooter: Story = {
  render: () => <StandingsWithoutFooter />,
  decorators: [TelemetryDecorator()],
};

// Component that shows all available header bar options
const FullHeaderBar = () => {
  const sessionNum = useTelemetryValue('SessionNum');
  const sessionName = useSessionName(sessionNum);
  const sessionLaps = useSessionLaps(sessionNum);
  const { incidentLimit, incidents } = useDriverIncidents();
  const { currentLap, totalLaps, timeTotal, timeRemaining } =
    useSessionLapCount();
  const brakeBias = useBrakeBias();
  const localTime = useCurrentTime();
  const { trackWetness } = useTrackWetness();
  const { precipitation } = usePrecipitation();
  const { trackTemp, airTemp } = useTrackTemperature();

  return (
    <div className="bg-slate-900/70 text-sm px-3 py-1 flex justify-between mb-3">
      <div className="flex items-center gap-1">
        <span>{sessionName}</span>
      </div>
      {currentLap > 0 && (
        <div className="flex items-center gap-1">
          <span>
            L {currentLap} {totalLaps ? ` / ${totalLaps}` : ''}
          </span>
        </div>
      )}
      {sessionLaps == 'unlimited' && (
        <div className="flex items-center gap-1">
          <span>
            {(() => {
              const mode = 'Elapsed';

              const elapsedTime = Math.max(0, timeTotal - timeRemaining);
              const remainingTime = Math.max(0, timeRemaining);
              const totalTime = timeTotal;

              const elapsedStr =
                elapsedTime < totalTime
                  ? formatTime(elapsedTime, 'duration')
                  : null;
              const remainingStr =
                remainingTime < totalTime
                  ? formatTime(remainingTime, 'duration')
                  : null;
              const totalStr = formatTime(totalTime, 'duration-wlabels');

              let timeStr = '';
              if (mode === 'Elapsed') {
                timeStr = elapsedStr
                  ? `${elapsedStr} / ${totalStr}`
                  : totalStr || '';
              } else if (mode === 'Remaining') {
                timeStr = remainingStr
                  ? `${remainingStr} / ${totalStr}`
                  : totalStr || '';
              }

              return timeStr ? (
                <div className="flex justify-center">{timeStr}</div>
              ) : null;
            })()}
          </span>
        </div>
      )}
      {brakeBias && (
        <div className="flex items-center gap-1">
          <TireIcon />
          <span>
            {brakeBias.isClio
              ? `${brakeBias.value.toFixed(0)}`
              : `${brakeBias.value.toFixed(1)}%`}
          </span>
        </div>
      )}
      <div className="flex items-center gap-1">
        <span>
          {incidents}
          {incidentLimit ? ` / ${incidentLimit}` : ''} x
        </span>
      </div>
      <div className="flex items-center gap-1">
        <ClockIcon />
        <span>{localTime}</span>
      </div>
      <div className="flex items-center gap-1">
        <DropIcon />
        <span>{trackWetness}</span>
      </div>
      <div className="flex items-center gap-1">
        <CloudRainIcon />
        <span>{precipitation}</span>
      </div>
      <div className="flex items-center gap-1">
        <ThermometerIcon />
        <span>{airTemp}</span>
      </div>
      <div className="flex items-center gap-1">
        <RoadHorizonIcon />
        <span>{trackTemp}</span>
      </div>
    </div>
  );
};

// Component that renders standings with all header bar options visible, no footer
const StandingsWithFullHeader = () => {
  const settings = useStandingsSettings();
  const { isDriving } = useDrivingState();

  useLapTimesStoreUpdater(true);

  usePitLapStoreUpdater(true);

  const standings = useDriverStandings(settings);
  const classStats = useCarClassStats();
  const t = useT('widgets/standings');
  const numCarClasses = useWeekendInfoNumCarClasses();
  const isMultiClass = (numCarClasses ?? 0) > 1;
  const highlightColor = useHighlightColor();

  if (settings?.showOnlyWhenOnTrack && !isDriving) {
    return <></>;
  }

  return (
    <div
      className={`w-full bg-slate-800/(--bg-opacity) rounded-sm p-2 text-white overflow-hidden`}
      style={{
        ['--bg-opacity' as string]: `${settings?.background?.opacity ?? 0}%`,
      }}
    >
      <TitleBar titleBarSettings={settings?.titleBar} />
      <FullHeaderBar />
      <table className="w-full table-auto text-sm border-separate border-spacing-y-0.5">
        <tbody>
          {standings.map(([classId, classStandings]) =>
            classStandings.length > 0 ? (
              <Fragment key={classId}>
                <DriverClassHeader
                  key={classId}
                  className={carClassLabel(classStats?.[classId], classId, t)}
                  classColor={
                    isMultiClass ? classStats?.[classId]?.color : highlightColor
                  }
                  totalDrivers={classStats?.[classId]?.total}
                  sof={classStats?.[classId]?.sof}
                  highlightColor={highlightColor}
                  isMultiClass={isMultiClass}
                  colSpan={100}
                />
                {classStandings.map((result) => (
                  <DriverInfoRow
                    hasDriverRatings
                    isAI={false}
                    key={result.carIdx}
                    carIdx={result.carIdx}
                    classColor={result.carClass.color}
                    carNumber={
                      (settings?.carNumber?.enabled ?? true)
                        ? result.driver?.carNum || ''
                        : undefined
                    }
                    name={result.driver?.name || ''}
                    isPlayer={result.isPlayer}
                    hasFastestTime={result.hasFastestTime}
                    delta={settings?.delta?.enabled ? result.delta : undefined}
                    gap={settings?.gap?.enabled ? result.gap : undefined}
                    interval={
                      settings?.interval?.enabled ? result.interval : undefined
                    }
                    position={result.classPosition}
                    lap={result.lap}
                    iratingChangeValue={
                      settings?.iratingChange?.enabled
                        ? result.iratingChange
                        : undefined
                    }
                    lastTime={
                      settings?.lastTime?.enabled ? result.lastTime : undefined
                    }
                    fastestTime={
                      settings?.fastestTime?.enabled
                        ? result.fastestTime
                        : undefined
                    }
                    lastTimeState={
                      settings?.lastTime?.enabled
                        ? result.lastTimeState
                        : undefined
                    }
                    onPitRoad={result.onPitRoad}
                    onTrack={result.onTrack}
                    radioActive={result.radioActive}
                    isMultiClass={isMultiClass}
                    flairId={
                      (settings?.countryFlags?.enabled ?? true)
                        ? result.driver?.flairId
                        : undefined
                    }
                    tireCompound={
                      (settings?.compound?.enabled ?? true)
                        ? result.tireCompound
                        : undefined
                    }
                    carId={result.carId}
                    lastPitLap={result.lastPitLap}
                    lastLap={result.lastLap}
                    carTrackSurface={result.carTrackSurface}
                    prevCarTrackSurface={result.prevCarTrackSurface}
                    license={
                      settings?.badge?.enabled
                        ? result.driver?.license
                        : undefined
                    }
                    rating={
                      settings?.badge?.enabled
                        ? result.driver?.rating
                        : undefined
                    }
                    lapTimeDeltas={
                      settings?.lapTimeDeltas?.enabled
                        ? result.lapTimeDeltas
                        : undefined
                    }
                    numLapDeltasToShow={
                      settings?.lapTimeDeltas?.enabled
                        ? settings.lapTimeDeltas.numLaps
                        : undefined
                    }
                    displayOrder={settings?.displayOrder}
                    currentSessionType={result.currentSessionType}
                    config={settings}
                    highlightColor={highlightColor}
                    dnf={result.dnf}
                    repair={result.repair}
                    penalty={result.penalty}
                    slowdown={result.slowdown}
                  />
                ))}
              </Fragment>
            ) : null
          )}
        </tbody>
      </table>
    </div>
  );
};

export const HeaderOnlyAllVisible: Story = {
  render: () => <StandingsWithFullHeader />,
  decorators: [TelemetryDecorator()],
};

export const CompactMode: Story = {
  decorators: [
    TelemetryDecoratorWithConfig(undefined, {}, { compactMode: 'compact' }),
  ],
};

export const CompactUltraMode: Story = {
  decorators: [
    TelemetryDecoratorWithConfig(undefined, {}, { compactMode: 'ultra' }),
  ],
};

export const PositionDividerHighlight: Story = {
  name: 'Position Divider (Highlight)',
  decorators: [
    TelemetryDecoratorWithConfig('/test-data/1732355190142', {
      standings: {
        driverStandings: {
          numTopDrivers: 3,
          topDriverDivider: 'highlight',
        },
      },
    }),
  ],
};

export const PositionDividerTheme: Story = {
  name: 'Position Divider (Theme)',
  decorators: [
    TelemetryDecoratorWithConfig('/test-data/1731637331038', {
      standings: {
        driverStandings: {
          numTopDrivers: 3,
          topDriverDivider: 'theme',
        },
      },
    }),
  ],
};

export const PositionDividerMultiClass: Story = {
  name: 'Position Divider (Multi-class)',
  decorators: [
    TelemetryDecoratorWithConfig('/test-data/1781323503005', {
      standings: {
        driverStandings: {
          numTopDrivers: 3,
          topDriverDivider: 'highlight',
        },
      },
    }),
  ],
};

export const PositionDividerNone: Story = {
  name: 'Position Divider (None)',
  decorators: [
    TelemetryDecoratorWithConfig('/test-data/1731637331038', {
      standings: {
        driverStandings: {
          numTopDrivers: 3,
          topDriverDivider: 'none',
        },
      },
    }),
  ],
};

export const PlayerRelativeGaps: Story = {
  decorators: [
    TelemetryDecoratorWithConfig('/test-data/1731637331038', {
      standings: {
        gap: { enabled: true, reference: 'player' },
        interval: { enabled: true },
      },
    }),
  ],
};

export const FinishedRaceGaps: Story = {
  name: 'Finished Race — Cars Off Track',
  decorators: [
    ChannelSnapshotDecorator({
      'standings.snapshot': finishedStandingsStorySnapshot,
      'track-state.snapshot': trackStateStorySnapshot,
      'session-bar.snapshot': sessionBarStorySnapshot,
    }),
    TelemetryDecoratorWithConfig(undefined, {
      standings: {
        gap: { enabled: true },
        interval: { enabled: true },
      },
    }),
  ],
};

export const PositionDividerNumerousCells: Story = {
  name: 'Position Divider (Numerous Cells)',
  decorators: [
    TelemetryDecoratorWithConfig('/test-data/1731637331038', {
      standings: {
        driverStandings: {
          numTopDrivers: 3,
          topDriverDivider: 'highlight',
        },
        gap: { enabled: true },
        delta: { enabled: true },
        interval: { enabled: true },
        lastTime: { enabled: true },
        fastestTime: { enabled: true },
        lapTimeDeltas: { enabled: true, numLaps: 3 },
        badge: { enabled: true },
        iratingChange: { enabled: true },
      },
    }),
  ],
};

export const MinimalStyling: Story = {
  decorators: [
    TelemetryDecoratorWithConfig('/test-data/1731637331038', {
      standings: {
        badge: { enabled: true, badgeFormat: 'license-color-rating-bw' },
        stylingOptions: {
          badge: true,
          statusBadges: true,
          driverPosition: { background: false },
          driverNumber: { background: false, border: true },
        },
        classHeaderStyle: {
          className: { colorBackground: false },
          classInfo: { colorBackground: false },
          classDivider: { bottomBorder: true },
        },
      },
    }),
  ],
};

const singleDriverTag: ResolvedDriverTag = {
  id: 'friend',
  name: 'Friend',
  icon: 'Star',
  color: 0xffff00,
};

const SingleDriverWithTagComponent = () => (
  <div className="w-full bg-slate-800/70 rounded-sm p-2 text-white">
    <table className="w-full table-auto text-sm border-separate border-spacing-y-0.5">
      <tbody>
        <DriverInfoRow
          hasDriverRatings
          isAI={false}
          carIdx={1}
          carNumber="99"
          classColor={0xff5888}
          name="Jane Smith"
          isPlayer={false}
          hasFastestTime={false}
          delta={0.5}
          position={1}
          lap={5}
          license="A 4.99"
          rating={4999}
          onPitRoad={false}
          onTrack={true}
          radioActive={false}
          isMultiClass={false}
          flairId={223}
          tireCompound={1}
          carId={122}
          currentSessionType="Race"
          dnf={false}
          repair={false}
          penalty={false}
          slowdown={false}
          resolvedTag={singleDriverTag}
          hasAnyDriverTag={true}
          config={
            {
              badge: { enabled: true, badgeFormat: 'license-color-rating-bw' },
            } as import('@irdashies/types').StandingsWidgetSettings['config']
          }
        />
      </tbody>
    </table>
  </div>
);

export const SingleDriverWithTag: Story = {
  decorators: [TelemetryDecorator()],
  render: () => <SingleDriverWithTagComponent />,
  parameters: {
    layout: 'padded',
  },
};

// Demo lap times per carIdx: [baseLapTime, variance] in seconds
// Matches carIdx slots used in default mock data (cars at indices 0–5)
const DEMO_LAP_TIMES: Record<number, number> = {
  0: 92.4,
  1: 93.1,
  2: 91.8,
  3: 94.2,
  4: 92.9,
  5: 93.7,
};

const NUM_CARS = 64;
const AVG_LAP_TIME_SNAPSHOT = (() => {
  const lapTimes = Array.from({ length: NUM_CARS }, (_, idx) =>
    DEMO_LAP_TIMES[idx] !== undefined ? DEMO_LAP_TIMES[idx] : 0
  );
  const variations = [0, 0.3, -0.2, 30, -0.4, 0.1];
  return {
    lapTimes,
    lapTimeHistory: lapTimes.map((base) =>
      base > 0 ? variations.map((variation) => base + variation) : []
    ),
    cleanLapTimeHistory: lapTimes.map((base) =>
      base > 0
        ? variations
            .filter((_, idx) => idx !== 3)
            .map((variation) => base + variation)
        : []
    ),
    sessionNum: 0,
    version: 1,
  };
})();

const baseConfig = {
  badge: { enabled: true, badgeFormat: 'license-color-rating-bw' },
  driverName: {
    enabled: true,
    showStatusBadges: true,
    removeNumbersFromName: false,
  },
  carNumber: { enabled: true },
  position: { enabled: true },
  delta: { enabled: true },
  gap: { enabled: false },
  interval: { enabled: false },
  fastestTime: { enabled: false },
  lastTime: { enabled: false },
} as import('@irdashies/types').StandingsWidgetSettings['config'];

const baseDriverProps = {
  hasDriverRatings: true,
  isAI: false,
  classColor: 0x4488ff,
  isPlayer: false,
  hasFastestTime: false,
  delta: 1.2,
  position: 1,
  lap: 10,
  license: 'A 4.50',
  rating: 4500,
  onPitRoad: false,
  onTrack: true,
  radioActive: false,
  isMultiClass: false,
  currentSessionType: 'Race' as const,
  dnf: false,
  repair: false,
  penalty: false,
  slowdown: false,
  config: baseConfig,
};

const WithFlagsComponent = () => (
  <div className="w-full bg-slate-800/70 rounded-sm p-2 text-white">
    <table className="w-full table-auto text-sm border-separate border-spacing-y-0.5">
      <tbody>
        <DriverInfoRow
          {...baseDriverProps}
          carIdx={10}
          carNumber="4"
          name="Alex Martin"
          position={1}
          delta={0}
        />
        <DriverInfoRow
          {...baseDriverProps}
          carIdx={11}
          carNumber="77"
          name="Sophie Williams"
          position={2}
          delta={-1.4}
          hasFastestTime={true}
        />
        <DriverInfoRow
          {...baseDriverProps}
          carIdx={1}
          carNumber="14"
          name="James Black"
          position={3}
          delta={2.1}
          penalty={true}
        />
        <DriverInfoRow
          {...baseDriverProps}
          carIdx={2}
          carNumber="27"
          name="Mark Slowdown"
          position={4}
          delta={3.5}
          slowdown={true}
        />
        <DriverInfoRow
          {...baseDriverProps}
          carIdx={3}
          carNumber="88"
          name="Tom Repair"
          position={5}
          delta={4.2}
          repair={true}
        />
        <DriverInfoRow
          {...baseDriverProps}
          carIdx={4}
          carNumber="33"
          name="David Pit"
          position={6}
          delta={5.8}
          repair={true}
          onPitRoad={true}
          onTrack={false}
          carTrackSurface={2}
        />
        <DriverInfoRow
          {...baseDriverProps}
          carIdx={5}
          carNumber="55"
          name="Chris Outlap"
          position={7}
          delta={9.1}
          lastPitLap={10}
          lastLap={10}
          carTrackSurface={1}
        />
      </tbody>
    </table>
  </div>
);

export const WithFlags: Story = {
  name: 'With Flags as badges',
  decorators: [TelemetryDecorator()],
  render: () => <WithFlagsComponent />,
  parameters: {
    layout: 'padded',
  },
};

export const AvgLapTime: Story = {
  name: 'Avg Lap Time Column',
  args: { lapsToAverage: 5, excludePitLaps: false },
  argTypes: {
    lapsToAverage: { control: { type: 'number', min: 1, max: 100, step: 1 } },
    excludePitLaps: { control: 'boolean' },
  },
  render: () => <Standings />,
  decorators: [
    ChannelSnapshotDecorator({
      'lap-times.snapshot': AVG_LAP_TIME_SNAPSHOT,
      'standings.snapshot': standingsStorySnapshot,
      'track-state.snapshot': trackStateStorySnapshot,
      'session-bar.snapshot': sessionBarStorySnapshot,
    }),
    (Story, context) =>
      TelemetryDecoratorWithConfig(undefined, {
        standings: {
          avgLapTime: {
            enabled: true,
            numLaps: (context.args as { lapsToAverage: number }).lapsToAverage,
            excludePitLaps: (context.args as { excludePitLaps: boolean })
              .excludePitLaps,
            timeFormat: 'mixed',
          },
          lapTimeDeltas: { enabled: false, numLaps: 3 },
          displayOrder: [
            'position',
            'carNumber',
            'driverName',
            'gap',
            'interval',
            'lastTime',
            'avgLapTime',
          ],
        },
      })(Story, context),
  ],
};

// Each class's leader runs its own class's estimated lap pace over 15 laps, so
// every class projects a different total — the point of the per-class
// estimate. The BMW leader (carIdx 5) pits on lap 10: that 34s-slower lap is
// dropped as an outlier, so it doesn't drag the projected pace down.
const EST_LAPS_LAP_TIMES = (() => {
  const plans = fixturePlans({ laps: 15, pitCarIdx: 5, pitLap: 10 });
  const slots = Math.max(...plans.map((plan) => plan.carIdx)) + 1;
  const lapTimeHistory = Array.from({ length: slots }, () => [] as number[]);
  for (const plan of plans) {
    lapTimeHistory[plan.carIdx] = Array.from(
      { length: plan.laps },
      (_, index) =>
        plan.lapSeconds +
        (plan.pitLaps?.includes(index + 1) ? (plan.pitLossSeconds ?? 0) : 0)
    ).slice(-10);
  }
  return {
    lapTimes: lapTimeHistory.map((history) => history.at(-1) ?? 0),
    lapTimeHistory,
    sessionNum: RACE_SESSION_NUM,
    version: 1,
  };
})();

const estimatedLapsStory = (
  timing: SessionTimingSnapshot
): Omit<Story, 'name'> => ({
  argTypes: {
    estimatedLaps: {
      control: { type: 'boolean' },
      name: 'Show estimated laps',
    },
    lapsToAverage: {
      control: { type: 'number', min: 3, max: 10 },
      name: 'Laps to average',
    },
  },
  args: {
    estimatedLaps: true,
    lapsToAverage: 5,
  },
  render: () => <Standings />,
  decorators: [
    ChannelSnapshotDecorator({
      'lap-times.snapshot': EST_LAPS_LAP_TIMES,
      'standings.snapshot': standingsStorySnapshot,
      'track-state.snapshot': trackStateStorySnapshot,
      'session-bar.snapshot': sessionBarStorySnapshot,
      'session-timing.snapshot': timing,
    }),
    (Story, context) => {
      const { estimatedLaps, lapsToAverage } = context.args as {
        estimatedLaps: boolean;
        lapsToAverage: number;
      };
      return TelemetryDecoratorWithConfig(undefined, {
        standings: {
          classHeaderStyle: {
            estimatedLaps: { enabled: estimatedLaps, numLaps: lapsToAverage },
          },
        },
      })(Story, context);
    },
  ],
});

/** Timed race: each class projects its own total from the leader's pace. */
export const EstimatedLaps: Story = {
  name: 'Estimated Laps (timed race)',
  ...estimatedLapsStory(timedRaceTimingSnapshot),
};

/** Fixed-lap race: every class shows the scheduled distance, not a projection. */
export const EstimatedLapsFixedRace: Story = {
  name: 'Estimated Laps (fixed-lap race)',
  ...estimatedLapsStory(fixedLapRaceTimingSnapshot),
};

// ─── Push to Pass story ───────────────────────────────────────────────────────

const P2P_STANDINGS_DISPLAY_ORDER = [
  'position',
  'carNumber',
  'driverName',
  'pushToPass',
];

const p2pStandingsConfig: StandingsWidgetSettings['config'] = {
  ...getWidgetDefaultConfig('standings'),
  pushToPass: { enabled: true },
  displayOrder: P2P_STANDINGS_DISPLAY_ORDER,
};

interface P2PDriver {
  carNum: string;
  name: string;
  position: number;
  isPlayer: boolean;
  state: P2PDisplayState | undefined;
}

const p2pStandingsDrivers: P2PDriver[] = [
  {
    carNum: '9',
    name: 'Scott Dixon',
    position: 1,
    isPlayer: true,
    state: { status: 'inactive', count: 200 },
  },
  {
    carNum: '2',
    name: 'Josef Newgarden',
    position: 2,
    isPlayer: false,
    state: { status: 'active', count: 150 },
  },
  {
    carNum: '5',
    name: "Pato O'Ward",
    position: 3,
    isPlayer: false,
    state: { status: 'cooldown', count: 100 },
  },
  {
    carNum: '10',
    name: 'Alex Palou',
    position: 4,
    isPlayer: false,
    state: { status: 'inactive', count: 50 },
  },
  {
    carNum: '8',
    name: 'Marcus Ericsson',
    position: 5,
    isPlayer: false,
    state: { status: 'inactive', count: 20 },
  },
  {
    carNum: '22',
    name: 'Simon Pagenaud',
    position: 6,
    isPlayer: false,
    state: { status: 'exhausted', count: 0 },
  },
  {
    carNum: '77',
    name: 'Callum Ilott',
    position: 7,
    isPlayer: false,
    // undefined = car does not support Push to Pass
    state: undefined,
  },
];

const StandingsPushToPassComponent = () => (
  <div className="w-full bg-slate-800/80 rounded-sm p-2 text-white">
    <table className="w-full table-auto text-sm border-separate border-spacing-y-0.5">
      <tbody>
        {p2pStandingsDrivers.map((driver, i) => (
          <DriverInfoRow
            hasDriverRatings
            isAI={false}
            key={i}
            carIdx={i}
            classColor={0xffc906}
            carNumber={driver.carNum}
            name={driver.name}
            position={driver.position}
            isPlayer={driver.isPlayer}
            hasFastestTime={false}
            isMultiClass={false}
            displayOrder={P2P_STANDINGS_DISPLAY_ORDER}
            config={p2pStandingsConfig}
            p2pDisplayState={driver.state}
            onTrack={true}
            dnf={false}
            repair={false}
            penalty={false}
            slowdown={false}
          />
        ))}
      </tbody>
    </table>
  </div>
);

export const PushToPass: Story = {
  decorators: [TelemetryDecorator()],
  render: () => <StandingsPushToPassComponent />,
  parameters: {
    layout: 'padded',
  },
};

const RecordedIL15P2PStandings = () => {
  usePushToPassStoreUpdater(true);

  const sessionDrivers = useSessionDrivers();

  if (!sessionDrivers?.length) {
    return (
      <div className="p-4 text-sm text-white">Loading recorded telemetry…</div>
    );
  }

  return <Standings />;
};

export const RecordedIL15P2P: Story = {
  name: 'Recorded IL-15 P2P telemetry',
  decorators: [
    TelemetryDecoratorWithConfig('/test-data/1783998516193', {
      standings: {
        pushToPass: { enabled: true },
        displayOrder: P2P_STANDINGS_DISPLAY_ORDER,
      },
    }),
  ],
  render: () => <RecordedIL15P2PStandings />,
  parameters: {
    layout: 'padded',
  },
};

export const ColumnHeaders: Story = {
  argTypes: {
    columnHeaders: {
      control: { type: 'boolean' },
      name: 'Show column headers',
    },
    manufacturerStats: {
      control: { type: 'boolean' },
      name: 'Show manufacturer counts',
    },
    driverTag: { control: { type: 'boolean' }, name: 'Column: driver tag' },
    countryFlags: {
      control: { type: 'boolean' },
      name: 'Column: country flag',
    },
    teamName: { control: { type: 'boolean' }, name: 'Column: team name' },
    pitStatus: { control: { type: 'boolean' }, name: 'Column: pit status' },
    carManufacturer: {
      control: { type: 'boolean' },
      name: 'Column: car manufacturer',
    },
    badge: { control: { type: 'boolean' }, name: 'Column: license/irating' },
    iratingChange: {
      control: { type: 'boolean' },
      name: 'Column: irating change',
    },
    positionChange: {
      control: { type: 'boolean' },
      name: 'Column: position change',
    },
    gap: { control: { type: 'boolean' }, name: 'Column: gap' },
    interval: { control: { type: 'boolean' }, name: 'Column: interval' },
    fastestTime: { control: { type: 'boolean' }, name: 'Column: best' },
    lastTime: { control: { type: 'boolean' }, name: 'Column: last' },
    compound: { control: { type: 'boolean' }, name: 'Column: tire' },
    lapTimeDeltas: {
      control: { type: 'boolean' },
      name: 'Column: lap time deltas',
    },
    avgLapTime: { control: { type: 'boolean' }, name: 'Column: avg lap time' },
    lapCount: { control: { type: 'boolean' }, name: 'Column: lap count' },
    pushToPass: { control: { type: 'boolean' }, name: 'Column: push to pass' },
  },
  args: {
    columnHeaders: true,
    manufacturerStats: true,
    driverTag: true,
    countryFlags: true,
    teamName: true,
    pitStatus: true,
    carManufacturer: true,
    badge: true,
    iratingChange: true,
    positionChange: true,
    gap: true,
    interval: true,
    fastestTime: true,
    lastTime: true,
    compound: true,
    lapTimeDeltas: true,
    avgLapTime: true,
    lapCount: true,
    pushToPass: true,
  },
  decorators: [
    (Story, context) => {
      const {
        columnHeaders,
        manufacturerStats,
        driverTag,
        countryFlags,
        teamName,
        pitStatus,
        carManufacturer,
        badge,
        iratingChange,
        positionChange,
        gap,
        interval,
        fastestTime,
        lastTime,
        compound,
        lapTimeDeltas,
        avgLapTime,
        lapCount,
        pushToPass,
      } = context.args as Record<string, boolean>;
      return (
        <div
          style={{
            resize: 'both',
            overflow: 'auto',
            width: '700px',
            height: '400px',
            border: '1px dashed gray',
          }}
        >
          {TelemetryDecoratorWithConfig('/test-data/1732355190142', {
            standings: {
              driverTag: { enabled: driverTag },
              countryFlags: { enabled: countryFlags },
              teamName: { enabled: teamName },
              pitStatus: {
                enabled: pitStatus,
                pitLapDisplayMode: 'lastPitLap',
              },
              carManufacturer: { enabled: carManufacturer },
              badge: {
                enabled: badge,
                badgeFormat: 'license-color-fullrating-combo',
              },
              iratingChange: { enabled: iratingChange },
              positionChange: { enabled: positionChange },
              gap: { enabled: gap },
              interval: { enabled: interval },
              fastestTime: { enabled: fastestTime, timeFormat: 'full' },
              lastTime: { enabled: lastTime, timeFormat: 'full' },
              compound: { enabled: compound },
              lapTimeDeltas: {
                enabled: lapTimeDeltas,
                numLaps: 3,
                decimalPlaces: 1,
              },
              avgLapTime: {
                enabled: avgLapTime,
                numLaps: 5,
                timeFormat: 'full',
              },
              lapCount: { enabled: lapCount },
              pushToPass: { enabled: pushToPass },
              stylingOptions: {
                columnHeaders: { enabled: columnHeaders },
              },
              classHeaderStyle: {
                manufacturerStats: {
                  enabled: manufacturerStats,
                  cap: 5,
                  showPlayerManufacturer: true,
                },
              },
            },
          })(Story, context)}
        </div>
      );
    },
  ],
};
