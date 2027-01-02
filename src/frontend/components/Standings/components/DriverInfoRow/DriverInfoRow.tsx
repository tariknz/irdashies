import { memo, useEffect, useMemo, useRef } from 'react';
import { shallow } from 'zustand/shallow';
import { getTailwindStyle } from '@irdashies/utils/colors';
import { formatTime, type TimeFormat } from '@irdashies/utils/time';
import { useDashboard, type P2PDisplayState } from '@irdashies/context';
import { useT } from '@irdashies/i18n';
import type { ResolvedDriverTag } from '../../hooks';
import { useStandingsInteraction } from '@irdashies/domain';
import type { Gap, LastTimeState } from '@irdashies/domain';
import type {
  LmuDriverRating,
  LmuFinishState,
  LmuPenaltyKind,
  RelativeWidgetSettings,
  StandingsWidgetSettings,
} from '@irdashies/types';
import { AvgLapTimeCell } from './cells/AvgLapTimeCell';
import { LapCountCell } from './cells/LapCountCell';
import { BadgeCell } from './cells/BadgeCell';
import { LmuBadgeCell } from './cells/LmuBadgeCell';
import { CarManufacturerCell } from './cells/CarManufacturerCell';
import { CarNumberCell } from './cells/CarNumberCell';
import { CompoundCell } from './cells/CompoundCell';
import { TrackLimitsCell } from './cells/TrackLimitsCell';
import { VirtualEnergyCell } from './cells/VirtualEnergyCell';
import { CountryFlagsCell } from './cells/CountryFlagsCell';
import { DeltaCell, formatDeltaValue } from './cells/DeltaCell';
import { DriverNameCell } from './cells/DriverNameCell';
import { DriverTagCell } from './cells/DriverTagCell';
import { FastestTimeCell } from './cells/FastestTimeCell';
import { IratingChangeCell } from './cells/IratingChangeCell';
import { LapTimeDeltasCell } from './cells/LapTimeDeltasCell';
import { PositionChangeCell } from './cells/PositionChangeCell';
import { LastTimeCell } from './cells/LastTimeCell';
import { PitStatusCell } from './cells/PitStatusCell';
import { pitColumnShowsDnf } from './cells/pitStatus';
import { PushToPassCell } from './cells/PushToPassCell';
import { PositionCell } from './cells/PositionCell';
import { TeamNameCell } from './cells/TeamNameCell';

interface DriverRowInfoProps {
  carIdx: number;
  classColor: number;
  carNumber?: string;
  name: string;
  teamName?: string;
  isPlayer: boolean;
  hasFastestTime: boolean;
  delta?: number;
  gap?: Gap;
  interval?: number | Gap;
  position?: number;
  lap?: number;
  license?: string;
  rating?: number;
  iratingChangeValue?: number;
  /** '%' for LMU's estimated DR change; empty for iRacing iRating. */
  ratingChangeSuffix?: string;
  positionChange?: number;
  lastTime?: number;
  fastestTime?: number;
  lastTimeState?: LastTimeState;
  onPitRoad?: boolean;
  onTrack?: boolean;
  radioActive?: boolean;
  isLapped?: boolean;
  isLappingAhead?: boolean;
  hidden?: boolean;
  flairId?: number;
  /** LMU rank, badge and country. Absent on every other sim. */
  lmuRating?: LmuDriverRating;
  tireCompound?: number;
  /** LMU's four wheels, FL, FR, RL, RR. Undefined where the sim has one. */
  wheelCompounds?: number[];
  /** LMU's penalty kind: DT for a drive-through, SG for a stop-go. */
  penaltyKind?: LmuPenaltyKind;
  penaltySeconds?: number;
  /** LMU's finish status, drawn where the penalty badge is. */
  finishState?: LmuFinishState;
  /** LMU's track-limits penalty points. Undefined where unknown. */
  trackLimitsPoints?: number;
  /** Points at which a drive-through is served. */
  trackLimitsMax?: number;
  /** LMU's virtual energy, or fuel for a car without it. 0..1. */
  lmuVirtualEnergy?: number;
  carId?: number;
  lapTimeDeltas?: number[];
  numLapDeltasToShow?: number;
  avgLapTime?: number;
  isMultiClass: boolean;
  displayOrder?: string[];
  /**
   * Columns the running simulator has no data for, resolved by the parent.
   *
   * Passed in rather than read from context here so this row stays driven by
   * its props, and so the header -- which builds its own column list -- is
   * guaranteed to be filtering from the very same set.
   */
  hiddenColumns?: ReadonlySet<string>;
  /** Whether the running sim has an iRacing-style licence and rating. */
  hasDriverRatings: boolean;
  /** Whether the sim drives this entry rather than a person. */
  isAI: boolean | undefined;
  config?: RelativeWidgetSettings['config'] | StandingsWidgetSettings['config'];
  lastPitLap?: number;
  lastLap?: number;
  prevCarTrackSurface?: number;
  carTrackSurface?: number;
  currentSessionType?: string;
  pitStopDuration?: number | null;
  pitExitAfterSF?: boolean;
  highlightColor?: number;
  dnf: boolean;
  pitRequested?: boolean;
  repair: boolean;
  penalty: boolean;
  slowdown: boolean;
  deltaDecimalPlaces?: number;
  hideCarManufacturer?: boolean;
  resolvedTag?: ResolvedDriverTag;
  hasAnyDriverTag?: boolean;
  hasAnyCountryFlag?: boolean;
  compactMode?: string;
  p2pDisplayState?: P2PDisplayState;
  currentLap?: number;
  lapCountUnknown?: boolean;
  hideLeaderGapIntervalLabels?: boolean;
}

// Helper function to provide dummy data for hidden rows
const getDummyData = () => ({
  position: 1,
  carNumber: '333',
  name: 'Driver Name',
  teamName: 'Team Name',
  delta: 0,
  fastestTime: 60000, // 1:00.000
  lastTime: 60000, // 1:00.000
  tireCompound: 0,
  license: 'A 4.99',
  rating: 4999,
  iratingChangeValue: 0,
  lapTimeDeltas: [0, 0, 0], // dummy array for lap time deltas
  gap: undefined,
  interval: undefined,
  lastTimeState: undefined,
  lastPitLap: undefined,
  lastLap: undefined,
  prevCarTrackSurface: undefined,
  carTrackSurface: 1,
  flairId: 2, // iRacing flag
  carId: 122, // Default car ID
});

// Helper function to transform props for hidden rows
const getDisplayProps = (props: DriverRowInfoProps) => {
  if (!props.hidden) return props;

  const dummyData = getDummyData();

  return {
    ...props,
    // Override with dummy data for hidden rows
    position: dummyData.position,
    carNumber: dummyData.carNumber,
    name: dummyData.name,
    teamName: dummyData.teamName,
    delta: dummyData.delta,
    fastestTime: dummyData.fastestTime,
    lastTime: dummyData.lastTime,
    tireCompound: dummyData.tireCompound,
    license: dummyData.license,
    rating: dummyData.rating,
    iratingChangeValue: dummyData.iratingChangeValue,
    positionChange: 0,
    lapTimeDeltas: dummyData.lapTimeDeltas,
    gap: dummyData.gap,
    interval: dummyData.interval,
    lastTimeState: dummyData.lastTimeState,
    lastPitLap: dummyData.lastPitLap,
    lastLap: dummyData.lastLap,
    prevCarTrackSurface: dummyData.prevCarTrackSurface,
    carTrackSurface: dummyData.carTrackSurface,
    flairId: dummyData.flairId,
    carId: dummyData.carId,
  };
};

const arraysEqual = (a: unknown[] | undefined, b: unknown[] | undefined) => {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
};

const propsAreEqual = (
  prev: DriverRowInfoProps,
  next: DriverRowInfoProps
): boolean => {
  if (prev.config !== next.config) return false;
  const config = prev.config;
  const keys = Object.keys(prev) as (keyof DriverRowInfoProps)[];
  if (keys.length !== Object.keys(next).length) return false;
  for (const key of keys) {
    if (!Object.hasOwn(next, key)) return false;
    const p = prev[key];
    const n = next[key];
    if (p === n) continue;
    // Standings replaces the legacy delta column with gap and interval.
    // Relative still shows the raw delta column.
    if (config && 'gap' in config) {
      if (key === 'delta') continue;
      if (key === 'gap' || key === 'interval') {
        const places = config[key]?.decimalPlaces ?? 1;
        const signed = key === 'gap' && config.gap.reference === 'player';
        if (
          formatDeltaValue(prev[key], places, signed) !==
          formatDeltaValue(next[key], places, signed)
        ) {
          return false;
        }
        continue;
      }
    }
    if (
      (key === 'lapTimeDeltas' || key === 'displayOrder') &&
      Array.isArray(p) &&
      Array.isArray(n)
    ) {
      if (!arraysEqual(p as unknown[], n as unknown[])) return false;
      continue;
    }
    // A new object on every LMU session publish, and a flat record.
    if (key === 'lmuRating' && shallow(p, n)) continue;
    return false;
  }
  return true;
};

export const DriverInfoRow = memo((props: DriverRowInfoProps) => {
  // The row's one read of the language; its cells get `t`.
  const t = useT('widgets/standings');
  // Transform props for hidden rows
  const displayProps = getDisplayProps(props);

  const {
    carIdx,
    carNumber,
    classColor,
    name,
    teamName,
    isPlayer,
    hasFastestTime,
    delta,
    gap,
    interval,
    position,
    lap,
    license,
    rating,
    iratingChangeValue,
    ratingChangeSuffix,
    positionChange,
    lastTime,
    fastestTime,
    lastTimeState,
    onPitRoad,
    onTrack,
    radioActive,
    isLapped,
    isLappingAhead,
    hidden,
    flairId,
    lmuRating,
    tireCompound,
    wheelCompounds,
    penaltyKind,
    penaltySeconds,
    finishState,
    trackLimitsPoints,
    trackLimitsMax,
    lmuVirtualEnergy,
    carId,
    lapTimeDeltas,
    numLapDeltasToShow,
    avgLapTime,
    isMultiClass,
    displayOrder,
    hiddenColumns,
    hasDriverRatings,
    isAI,
    config,
    lastPitLap,
    lastLap,
    prevCarTrackSurface,
    carTrackSurface,
    currentSessionType,
    highlightColor = 960745,
    dnf,
    pitRequested,
    repair,
    penalty,
    slowdown,
    deltaDecimalPlaces,
    pitStopDuration,
    pitExitAfterSF,
    hideCarManufacturer,
    resolvedTag,
    hasAnyDriverTag,
    hasAnyCountryFlag,
    compactMode,
    p2pDisplayState,
    currentLap,
    lapCountUnknown,
    hideLeaderGapIntervalLabels,
  } = displayProps;

  const { currentDashboard } = useDashboard();
  const { onSelectCar, highlightedCarIdx } = useStandingsInteraction();
  const isHighlighted =
    highlightedCarIdx != null && highlightedCarIdx === carIdx;
  const rowRef = useRef<HTMLTableRowElement>(null);
  useEffect(() => {
    if (isHighlighted) {
      rowRef.current?.scrollIntoView?.({
        block: 'nearest',
        behavior: 'smooth',
      });
    }
  }, [isHighlighted]);
  const tagSettings = currentDashboard?.generalSettings?.driverTagSettings;

  const lastTimeString = useMemo(() => {
    const format = config?.lastTime?.timeFormat ?? 'full';
    return formatTime(lastTime, format as TimeFormat);
  }, [lastTime, config?.lastTime?.timeFormat]);

  const fastestTimeString = useMemo(() => {
    const format = config?.fastestTime?.timeFormat ?? 'full';
    return formatTime(fastestTime, format as TimeFormat);
  }, [fastestTime, config?.fastestTime?.timeFormat]);

  const offTrack = carTrackSurface === 0;

  const tailwindStyles = useMemo(() => {
    return getTailwindStyle(classColor, highlightColor, isMultiClass);
  }, [classColor, highlightColor, isMultiClass]);

  const badgeMinimal = config?.stylingOptions?.badge ?? false;
  const statusBadgesMinimal = config?.stylingOptions?.statusBadges ?? false;
  const pitStatusDnf = pitColumnShowsDnf({
    dnf,
    finishState,
    displayOrder,
    driverName: config?.driverName,
  });
  const positionBackground =
    config?.stylingOptions?.driverPosition?.background ?? true;
  const numberBackground =
    config?.stylingOptions?.driverNumber?.background ?? true;
  const numberBorder = config?.stylingOptions?.driverNumber?.border ?? true;

  const emptyLapDeltaPlaceholders = useMemo(() => {
    if (!numLapDeltasToShow) return null;
    return Array.from({ length: numLapDeltasToShow }, (_, index) => index);
  }, [numLapDeltasToShow]);

  const columnDefinitions = useMemo(() => {
    const standingsConfig = config && 'gap' in config ? config : undefined;
    const columns = [
      {
        id: 'position',
        shouldRender:
          (displayOrder ? displayOrder.includes('position') : true) &&
          (config?.position?.enabled ?? true),
        component: (
          <PositionCell
            key="position"
            position={position}
            isPlayer={isPlayer}
            offTrack={offTrack}
            tailwindStyles={tailwindStyles}
            showBackground={positionBackground}
            compactMode={compactMode}
          />
        ),
      },
      {
        id: 'carNumber',
        shouldRender:
          (displayOrder ? displayOrder.includes('carNumber') : true) &&
          (config?.carNumber?.enabled ?? true),
        component: (
          <CarNumberCell
            key="carNumber"
            carNumber={carNumber}
            tailwindStyles={tailwindStyles}
            showBackground={numberBackground}
            showBorder={numberBorder}
            compactMode={compactMode}
          />
        ),
      },
      {
        id: 'driverTag',
        shouldRender:
          (displayOrder ? displayOrder.includes('driverTag') : true) &&
          (hasAnyDriverTag ?? false),
        component: (
          <td
            key="driverTag"
            data-column="driverTag"
            style={
              tagSettings?.display?.displayStyle === 'tag'
                ? undefined
                : { minWidth: '1.5em' }
            }
            className="whitespace-nowrap align-middle"
          >
            <div
              style={{ padding: '0 0.1em' }}
              className="flex items-center justify-center"
            >
              {hidden ? null : (
                <DriverTagCell
                  t={t}
                  tag={resolvedTag}
                  widthPx={
                    tagSettings?.display?.widthPx ?? config?.driverTag?.widthPx
                  }
                  displayStyle={tagSettings?.display?.displayStyle ?? 'badge'}
                  iconWeight={tagSettings?.display?.iconWeight}
                />
              )}
            </div>
          </td>
        ),
      },
      {
        id: 'countryFlags',
        shouldRender:
          (displayOrder ? displayOrder.includes('countryFlags') : true) &&
          (config?.countryFlags?.enabled ?? true) &&
          (hasAnyCountryFlag ?? true),
        component: (
          <CountryFlagsCell
            key="countryFlags"
            flairId={flairId}
            countryCode={lmuRating?.countryCode}
            compactMode={compactMode}
          />
        ),
      },
      {
        id: 'driverName',
        shouldRender:
          (displayOrder ? displayOrder.includes('driverName') : true) &&
          (config?.driverName?.enabled ?? true),
        component: (
          <DriverNameCell
            key="driverName"
            t={t}
            radioActive={radioActive}
            repair={repair}
            penaltyKind={penaltyKind}
            penaltySeconds={penaltySeconds}
            finishState={finishState}
            penalty={penalty}
            slowdown={slowdown}
            showStatusBadges={config?.driverName?.showStatusBadges ?? true}
            isMinimalStatusBadges={statusBadgesMinimal}
            removeNumbersFromName={
              config?.driverName?.removeNumbersFromName ?? false
            }
            fullName={name}
            teamName={
              standingsConfig?.driverName?.subtext === 'teamName'
                ? teamName
                : undefined
            }
            nameFormat={config?.driverName?.nameFormat}
            label={resolvedTag?.label}
            nameDisplay={tagSettings?.display?.nameDisplay}
            alternateFrequency={tagSettings?.display?.alternateFrequency}
            compactMode={compactMode}
          />
        ),
      },
      {
        id: 'teamName',
        shouldRender:
          teamName !== undefined &&
          (displayOrder ? displayOrder.includes('teamName') : false) &&
          (config?.teamName?.enabled ?? false),
        component: (
          <TeamNameCell
            key="teamName"
            teamName={teamName}
            fillAvailableWidth={
              !(config?.driverName?.enabled ?? true) ||
              (displayOrder !== undefined &&
                !displayOrder.includes('driverName'))
            }
            driverName={
              standingsConfig?.teamName?.subtext === 'driverName'
                ? name
                : undefined
            }
            nameFormat={config?.driverName?.nameFormat}
            removeNumbersFromName={
              config?.driverName?.removeNumbersFromName ?? false
            }
            compactMode={compactMode}
          />
        ),
      },
      {
        id: 'pitStatus',
        shouldRender:
          (displayOrder ? displayOrder.includes('pitStatus') : true) &&
          (config?.pitStatus?.enabled ?? true),
        component: (
          <PitStatusCell
            key="pitStatus"
            t={t}
            onPitRoad={onPitRoad}
            carTrackSurface={carTrackSurface}
            prevCarTrackSurface={prevCarTrackSurface}
            lap={lap}
            lastPitLap={lastPitLap}
            lastLap={lastLap}
            currentSessionType={currentSessionType}
            dnf={pitStatusDnf}
            pitRequested={pitRequested}
            pitStopDuration={pitStopDuration}
            showPitTime={config?.pitStatus?.showPitTime ?? false}
            pitLapDisplayMode={config?.pitStatus?.pitLapDisplayMode}
            pitExitAfterSF={pitExitAfterSF}
            isMinimal={statusBadgesMinimal}
            compactMode={compactMode}
          />
        ),
      },
      {
        id: 'carManufacturer',
        shouldRender:
          (displayOrder ? displayOrder.includes('carManufacturer') : true) &&
          (config?.carManufacturer?.enabled ?? true) &&
          !hideCarManufacturer,
        component: (
          <CarManufacturerCell
            key="carManufacturer"
            carId={carId}
            compactMode={compactMode}
          />
        ),
      },
      {
        id: 'lmuBadge',
        shouldRender:
          (displayOrder ? displayOrder.includes('lmuBadge') : true) &&
          (config?.lmuBadge?.enabled ?? true),
        component: (
          <LmuBadgeCell
            key="lmuBadge"
            badge={lmuRating?.badge}
            compactMode={compactMode}
          />
        ),
      },
      {
        id: 'badge',
        shouldRender:
          (displayOrder ? displayOrder.includes('badge') : true) &&
          (config?.badge?.enabled ?? true),
        component: (
          <BadgeCell
            key="badge"
            t={t}
            license={license}
            rating={rating}
            lmuRating={lmuRating}
            badgeFormat={config?.badge?.badgeFormat}
            lmuFormat={config?.badge?.lmuFormat}
            hasDriverRatings={hasDriverRatings}
            isAI={isAI}
            isMinimal={badgeMinimal}
            compactMode={compactMode}
          />
        ),
      },
      {
        id: 'iratingChange',
        shouldRender:
          (displayOrder ? displayOrder.includes('iratingChange') : true) &&
          (config?.iratingChange?.enabled ?? false),
        component: (
          <IratingChangeCell
            key="iratingChange"
            iratingChangeValue={iratingChangeValue}
            compactMode={compactMode}
            suffix={ratingChangeSuffix}
          />
        ),
      },
      {
        id: 'positionChange',
        shouldRender:
          (displayOrder ? displayOrder.includes('positionChange') : true) &&
          (config && 'positionChange' in config
            ? (config.positionChange?.enabled ?? false)
            : false),
        component: (
          <PositionChangeCell
            key="positionChange"
            positionChange={positionChange}
            compactMode={compactMode}
          />
        ),
      },
      {
        id: 'delta',
        shouldRender:
          (displayOrder ? displayOrder.includes('delta') : true) &&
          (config?.delta?.enabled ?? true) &&
          !(config && 'gap' in config),
        component: (
          <DeltaCell
            key="delta"
            t={t}
            delta={delta}
            decimalPlaces={deltaDecimalPlaces}
            compactMode={compactMode}
          />
        ),
      },
      {
        id: 'gap',
        shouldRender:
          (displayOrder ? displayOrder.includes('gap') : true) &&
          (config && 'gap' in config ? config.gap.enabled : false),
        component: (
          <DeltaCell
            key="gap"
            t={t}
            delta={gap}
            showSign={
              config && 'gap' in config && config.gap.reference === 'player'
            }
            showForUndefined={
              position === 1 &&
              !hideLeaderGapIntervalLabels &&
              !(config && 'gap' in config && config.gap.reference === 'player')
                ? t('leaderGap.short')
                : undefined
            }
            decimalPlaces={
              config && 'gap' in config
                ? (config.gap.decimalPlaces ?? 1)
                : deltaDecimalPlaces
            }
            compactMode={compactMode}
          />
        ),
      },
      {
        id: 'interval',
        shouldRender:
          (displayOrder ? displayOrder.includes('interval') : true) &&
          (config && 'interval' in config ? config.interval.enabled : false),
        component: (
          <DeltaCell
            key="interval"
            t={t}
            delta={interval}
            showForUndefined={
              position === 1 && !hideLeaderGapIntervalLabels
                ? t('leaderInterval.short')
                : undefined
            }
            decimalPlaces={
              config && 'interval' in config
                ? (config.interval.decimalPlaces ?? 1)
                : deltaDecimalPlaces
            }
            compactMode={compactMode}
          />
        ),
      },
      {
        id: 'fastestTime',
        shouldRender:
          (displayOrder ? displayOrder.includes('fastestTime') : true) &&
          (config?.fastestTime?.enabled ?? false),
        component: (
          <FastestTimeCell
            key="fastestTime"
            fastestTimeString={fastestTimeString}
            hasFastestTime={hasFastestTime}
            compactMode={compactMode}
          />
        ),
      },
      {
        id: 'lastTime',
        shouldRender:
          (displayOrder ? displayOrder.includes('lastTime') : true) &&
          (config?.lastTime?.enabled ?? false),
        component: (
          <LastTimeCell
            key="lastTime"
            lastTimeString={lastTimeString}
            lastTimeState={lastTimeState}
            compactMode={compactMode}
          />
        ),
      },
      {
        id: 'compound',
        shouldRender:
          (displayOrder ? displayOrder.includes('compound') : true) &&
          (config?.compound?.enabled ?? false),
        component: (
          <CompoundCell
            key="compound"
            carIdx={carIdx}
            config={config?.compound}
            tireCompound={tireCompound}
            wheelCompounds={wheelCompounds}
            carId={carId}
            compactMode={compactMode}
          />
        ),
      },
      {
        id: 'lapTimeDeltas',
        shouldRender:
          (displayOrder ? displayOrder.includes('lapTimeDeltas') : false) &&
          (config && 'lapTimeDeltas' in config
            ? config.lapTimeDeltas.enabled
            : false),
        component: (
          <LapTimeDeltasCell
            key="lapTimeDeltas"
            lapTimeDeltas={lapTimeDeltas}
            emptyLapDeltaPlaceholders={emptyLapDeltaPlaceholders}
            compactMode={compactMode}
            decimalPlaces={
              config && 'lapTimeDeltas' in config
                ? (config.lapTimeDeltas.decimalPlaces ?? 1)
                : 1
            }
          />
        ),
      },
      {
        id: 'avgLapTime',
        shouldRender:
          (displayOrder ? displayOrder.includes('avgLapTime') : false) &&
          (config && 'avgLapTime' in config
            ? config.avgLapTime.enabled
            : false),
        component: (
          <AvgLapTimeCell
            key="avgLapTime"
            avgLapTime={avgLapTime}
            timeFormat={
              config && 'avgLapTime' in config
                ? config.avgLapTime.timeFormat
                : undefined
            }
            compactMode={compactMode}
          />
        ),
      },
      {
        id: 'lapCount',
        shouldRender:
          (displayOrder ? displayOrder.includes('lapCount') : false) &&
          (config && 'lapCount' in config ? config.lapCount.enabled : false),
        component: (
          <LapCountCell
            key="lapCount"
            t={t}
            lap={currentLap}
            unknown={lapCountUnknown}
            showBorder={!(config?.stylingOptions?.lapCount?.minimal ?? false)}
            compactMode={compactMode}
          />
        ),
      },
      {
        id: 'trackLimits',
        shouldRender:
          (displayOrder ? displayOrder.includes('trackLimits') : false) &&
          (config && 'trackLimits' in config
            ? config.trackLimits.enabled
            : false),
        component: (
          <TrackLimitsCell
            key="trackLimits"
            points={trackLimitsPoints}
            max={trackLimitsMax}
            compactMode={compactMode}
          />
        ),
      },
      {
        id: 'lmuVirtualEnergy',
        shouldRender:
          (displayOrder ? displayOrder.includes('lmuVirtualEnergy') : false) &&
          (config && 'lmuVirtualEnergy' in config
            ? config.lmuVirtualEnergy.enabled
            : false),
        component: (
          <VirtualEnergyCell
            key="lmuVirtualEnergy"
            remaining={lmuVirtualEnergy}
            compactMode={compactMode}
          />
        ),
      },
      {
        id: 'pushToPass',
        shouldRender:
          (displayOrder ? displayOrder.includes('pushToPass') : false) &&
          (config?.pushToPass?.enabled ?? false),
        component: (
          <PushToPassCell key="pushToPass" t={t} state={p2pDisplayState} />
        ),
      },
    ];

    // Applied once, ahead of the ordering logic, so a hidden column is gone
    // from every path below -- including an explicit displayOrder that names
    // it. The header row is filtered from the same set by the parent; if the
    // two disagreed the header would stop lining up with the cells.
    const renderable = hiddenColumns?.size
      ? columns.filter((col) => !hiddenColumns.has(col.id))
      : columns;

    if (displayOrder) {
      const orderedColumns = displayOrder
        .map((orderId) => renderable.find((col) => col.id === orderId))
        .filter(
          (col): col is NonNullable<typeof col> =>
            col !== undefined && col.shouldRender
        );

      const remainingColumns = renderable.filter(
        (col) => col.shouldRender && !displayOrder.includes(col.id)
      );

      return [...orderedColumns, ...remainingColumns];
    }

    return renderable.filter((col) => col.shouldRender);
  }, [
    t,
    displayOrder,
    hiddenColumns,
    hasDriverRatings,
    isAI,
    config,
    position,
    lap,
    isPlayer,
    offTrack,
    tailwindStyles,
    carNumber,
    flairId,
    lmuRating,
    name,
    hideLeaderGapIntervalLabels,
    teamName,
    radioActive,
    onPitRoad,
    carTrackSurface,
    prevCarTrackSurface,
    lastPitLap,
    lastLap,
    currentSessionType,
    pitStatusDnf,
    pitRequested,
    repair,
    penalty,
    slowdown,
    pitStopDuration,
    carIdx,
    carId,
    license,
    rating,
    iratingChangeValue,
    ratingChangeSuffix,
    positionChange,
    delta,
    deltaDecimalPlaces,
    gap,
    interval,
    fastestTimeString,
    hasFastestTime,
    lastTimeString,
    lastTimeState,
    tireCompound,
    wheelCompounds,
    penaltyKind,
    penaltySeconds,
    finishState,
    trackLimitsPoints,
    trackLimitsMax,
    lmuVirtualEnergy,
    lapTimeDeltas,
    emptyLapDeltaPlaceholders,
    avgLapTime,
    hideCarManufacturer,
    pitExitAfterSF,
    tagSettings,
    resolvedTag,
    hasAnyDriverTag,
    hasAnyCountryFlag,
    hidden,
    badgeMinimal,
    statusBadgesMinimal,
    positionBackground,
    numberBackground,
    numberBorder,
    compactMode,
    p2pDisplayState,
    currentLap,
    lapCountUnknown,
  ]);

  const rowOpacity =
    config && 'driverRow' in config ? (config.driverRow?.opacity ?? 70) : 70;

  return (
    <tr
      key={carIdx}
      ref={rowRef}
      {...(onSelectCar && {
        role: 'button',
        tabIndex: 0,
        onClick: () => onSelectCar(carIdx),
        onKeyDown: (e: React.KeyboardEvent) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSelectCar(carIdx);
          }
        },
      })}
      style={{
        ['--row-opacity' as string]: `${rowOpacity}%`,
        // Keep the player's existing 20% highlight at the default row opacity.
        ['--player-row-opacity' as string]: `${(rowOpacity * 20) / 70}%`,
        ...(isHighlighted && {
          outlineColor: `#${highlightColor.toString(16).padStart(6, '0')}`,
        }),
      }}
      className={[
        onSelectCar
          ? 'cursor-pointer hover:bg-sky-500/20 focus:outline-none focus-visible:ring-1 focus-visible:ring-sky-400'
          : '',
        isHighlighted ? 'outline outline-1 -outline-offset-1 relative' : '',
        highlightedCarIdx != null && !isHighlighted ? 'opacity-40' : '',
        !onTrack || onPitRoad ? 'text-white/60' : '',
        isPlayer ? 'text-amber-300' : '',
        isPlayer
          ? 'bg-yellow-500/(--player-row-opacity)'
          : 'odd:bg-slate-800/(--row-opacity) even:bg-slate-900/(--row-opacity) text-sm',
        !isPlayer && isLapped ? 'text-blue-400' : '',
        !isPlayer && isLappingAhead ? 'text-red-400' : '',
        hidden ? 'invisible' : '',
      ].join(' ')}
    >
      {columnDefinitions.map((column) => column.component)}
    </tr>
  );
}, propsAreEqual);

DriverInfoRow.displayName = 'DriverInfoRow';
