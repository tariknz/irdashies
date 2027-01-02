import { ManufacturerLogoContext } from '../shared/CarManufacturer/ManufacturerLogoContext';
import { Fragment, useMemo } from 'react';
import { shallow } from 'zustand/shallow';
import { DriverClassHeader } from './components/DriverClassHeader/DriverClassHeader';
import { DriverInfoRow } from './components/DriverInfoRow/DriverInfoRow';
import { SessionBar } from './components/SessionBar/SessionBar';

import { TitleBar } from './components/TitleBar/TitleBar';
import { useReactiveColumns } from './reactiveColumns';
import { fitContentTableClass } from './fitContent';
import { rowSeparatorsClass } from './rowSeparators';
import { carClassLabel } from './hooks/getCarClassDisplayName';
import {
  useCarClassStats,
  useDriverStandings,
  useStandingsSettings,
  useHighlightColor,
  useDriverTagMap,
  useManufacturerCounts,
  useClassLapEstimates,
} from './hooks';
import {
  useGeneralSettings,
  useLapTimesStoreUpdater,
  useP2PDisplayStates,
  useDrivingState,
  useWeekendInfoNumCarClasses,
  useWeekendInfoTeamRacing,
  useSessionVisibility,
  useCarIdxRollingAvgLapTime,
  usePitStopDuration,
  usePitLaneStore,
  standingsSelectors,
  useStandingsSelector,
  useActiveSimulator,
} from '@irdashies/context';
import {
  useHeld,
  useSessionHold,
} from '@irdashies/domain/sessionHold/useSessionHold';
import {
  hiddenRatingColumns,
  simulatorHasDriverRatings,
} from '@irdashies/types';
import { useT, type Translate } from '@irdashies/i18n';
import { getTailwindStyle } from '@irdashies/utils/colors';
import { useIsSingleMake } from './hooks/useIsSingleMake';
import { useTrackLimitsMax } from './hooks/useTrackLimitsMax';
import { computeStintLap } from './components/DriverInfoRow/cells/lapCountUtils';

/** The header text of each column; empty for a column without one. */
export const COLUMN_LABEL_KEYS: Record<string, string> = {
  position: '',
  carNumber: '',
  driverTag: 'header.driverTag.short',
  countryFlags: '',
  driverName: '',
  teamName: '',
  pitStatus: 'header.pitStatus.short',
  carManufacturer: '',
  lmuBadge: '',
  badge: '',
  iratingChange: '',
  positionChange: '',
  delta: 'header.delta.short',
  gap: 'header.gap.short',
  interval: 'header.interval.short',
  fastestTime: 'header.fastestTime.short',
  lastTime: 'header.lastTime.short',
  compound: 'header.compound.short',
  lapTimeDeltas: 'header.lapTimeDeltas.short',
  avgLapTime: 'header.averageLapTime.short',
  lapCount: 'header.lapCount.short',
  trackLimits: 'header.trackLimits.short',
  lmuVirtualEnergy: 'header.virtualEnergy.short',
  pushToPass: 'header.pushToPass.short',
};

const COLUMN_ORDER = Object.keys(COLUMN_LABEL_KEYS);

export interface OrderedColumn {
  id: string;
  label: string;
  colSpan: number;
  kind: 'identity' | 'data';
}

// Ordered list of every enabled data column, matching the exact column
// structure (id order + colSpan) that DriverInfoRow renders as <td>s, so
// a header row built from this list lines up with the data cells below.
export const getOrderedColumns = (
  config: NonNullable<ReturnType<typeof useStandingsSettings>>,
  hasAnyDriverTag: boolean,
  hasAnyCountryFlag: boolean,
  isTeamRacing: boolean,
  hideCarManufacturer: boolean,
  hiddenColumns: ReadonlySet<string>,
  t: Translate
): OrderedColumn[] => {
  const isEnabled = (value: unknown): boolean =>
    typeof value === 'object' &&
    value !== null &&
    'enabled' in value &&
    value.enabled === true;
  const enabledColumns = new Set(
    COLUMN_ORDER.filter((id) => {
      // Dropped before anything else: the row builder filters the same ids
      // from the same set, so the header stays aligned with the cells.
      if (hiddenColumns.has(id)) return false;
      const column = config?.[id as keyof typeof config];
      if (id === 'driverTag') return isEnabled(column) && hasAnyDriverTag;
      if (id === 'countryFlags') {
        return isEnabled(column) && hasAnyCountryFlag;
      }
      if (id === 'teamName') return isEnabled(column) && isTeamRacing;
      if (id === 'carManufacturer') {
        return isEnabled(column) && !hideCarManufacturer;
      }
      if (id === 'delta') return isEnabled(column) && !('gap' in config);
      return isEnabled(column);
    })
  );
  const orderedColumns = [
    ...(config.displayOrder ?? []),
    ...COLUMN_ORDER,
  ].filter(
    (id, index, order) => enabledColumns.has(id) && order.indexOf(id) === index
  );

  return orderedColumns.map((id) => {
    const labelKey = COLUMN_LABEL_KEYS[id];
    return {
      id,
      label: labelKey && t(labelKey),
      colSpan:
        id === 'lapTimeDeltas'
          ? Math.max(1, config.lapTimeDeltas?.numLaps ?? 1)
          : 1,
      // Columns without a label (position, driver name, ...) are merged
      // into the class header's info bar; columns with a label get their
      // own header cell so it lines up with the matching data column.
      kind: labelKey ? 'data' : 'identity',
    };
  });
};

const isEmptyList = (value: readonly unknown[]) => value.length === 0;
const EMPTY_OBSERVED_LAPS: readonly (number | undefined)[] = [];
const isEmptyRecord = (value: object | undefined) =>
  !value || Object.keys(value).length === 0;
const isEmptyMap = (value: ReadonlyMap<unknown, unknown>) => value.size === 0;
const isUnset = (value: unknown) => value == null;
const isFalse = (value: boolean | undefined) => !value;

/** The standings widget: the field in position order, by class. */
export const Standings = () => {
  const t = useT('widgets/standings');
  const savedSettings = useStandingsSettings();
  const { holding } = useSessionHold();
  const generalSettings = useGeneralSettings();
  const { isDriving } = useDrivingState();
  const isSessionVisible = useSessionVisibility(
    savedSettings?.sessionVisibility
  );

  const estimatedLapsEnabled =
    !!savedSettings?.classHeaderStyle?.estimatedLaps?.enabled;

  useLapTimesStoreUpdater(
    !!(
      savedSettings?.lapTimeDeltas?.enabled ||
      savedSettings?.avgLapTime?.enabled ||
      estimatedLapsEnabled
    )
  );

  const p2pDisplayStates = useHeld(useP2PDisplayStates(), isEmptyList);

  const standings = useHeld(
    useDriverStandings(savedSettings, {
      showAll: savedSettings?.driverStandings?.showAll,
    }),
    isEmptyList
  );
  // See the same gate in Relative.tsx: LMU has no flair id, and its country
  // comes through lmuRating.
  const hasAnyCountryFlag = useMemo(
    () =>
      standings.some(([, classStandings]) =>
        classStandings.some(
          (result) =>
            (result.driver?.flairId ?? 0) > 0 ||
            !!result.driver?.lmuRating?.countryCode
        )
      ),
    [standings]
  );
  const hasAnyLmuBadge = useMemo(
    () =>
      standings.some(([, classStandings]) =>
        classStandings.some((result) => !!result.driver?.lmuRating?.badge)
      ),
    [standings]
  );
  const manufacturerCountsByClass = useHeld(
    useManufacturerCounts(
      !!savedSettings?.classHeaderStyle?.manufacturerStats?.enabled
    ),
    isEmptyRecord
  );
  const classStats = useHeld(useCarClassStats(), isEmptyRecord);
  const liveTags = useDriverTagMap(savedSettings?.driverTag?.enabled);
  const tagMap = useHeld(liveTags.tagMap, isEmptyMap);
  const hasAnyTag = useHeld(liveTags.hasAnyTag, isFalse);
  const numCarClasses = useHeld(useWeekendInfoNumCarClasses(), isUnset);
  const isMultiClass = (numCarClasses ?? 0) > 1;
  const highlightColor = useHighlightColor();

  const avgLapTimes = useHeld(
    useCarIdxRollingAvgLapTime(
      savedSettings?.avgLapTime?.numLaps ?? 5,
      savedSettings?.avgLapTime?.excludePitLaps ?? false
    ),
    isEmptyList
  );

  const estimatedLapsByClass = useHeld(
    useClassLapEstimates(
      standings,
      estimatedLapsEnabled,
      savedSettings?.classHeaderStyle?.estimatedLaps?.numLaps
    ),
    isEmptyRecord
  );

  const pitStopDurations = useHeld(usePitStopDuration(), isEmptyList);
  const firstObservedLaps = useHeld(
    useStandingsSelector(standingsSelectors.firstObservedLap, {
      equality: shallow,
    }) ?? EMPTY_OBSERVED_LAPS,
    isEmptyList
  );
  const pitExitPct = useHeld(
    usePitLaneStore((s) => s.pitExitPct),
    isUnset
  );
  const pitExitAfterSF = pitExitPct !== null && pitExitPct > 0.85;
  // Reactive columns: `settings` below is what to draw, with any reactive
  // column that no driver has data for switched off.
  const { settings, fitContent } = useReactiveColumns(
    savedSettings,
    () => standings.flatMap(([, classStandings]) => classStandings),
    { pitExitAfterSF }
  );

  // Determine whether we should hide the car manufacturer column
  const isSingleMake = useHeld(
    useIsSingleMake(!!settings?.carManufacturer?.hideIfSingleMake),
    isFalse
  );
  const hideCarManufacturer = !!(
    settings?.carManufacturer?.hideIfSingleMake && isSingleMake
  );

  const topDriverDivider =
    settings?.driverStandings?.topDriverDivider ?? 'none';
  const numTopDrivers = settings?.driverStandings?.numTopDrivers ?? 0;

  const isTeamRacing = useHeld(useWeekendInfoTeamRacing(), isUnset);
  const trackLimitsMax = useTrackLimitsMax();

  // Resolved here so the header and the rows below filter from one set:
  // they build their column lists independently, and DriverClassHeader sums
  // colSpan across the header list.
  const simulator = useActiveSimulator();
  // Resolved once per widget and passed down, so the rows stay driven by
  // props. Decides whether a driver with no rating gets the iRacing badge's
  // "AI" placeholder -- which is right for iRacing and wrong for LMU, where
  // nobody has a licence or an iRating and a human's rank arrives late.
  const hasDriverRatings = simulatorHasDriverRatings(simulator);
  const hiddenColumns = useMemo<ReadonlySet<string>>(
    () =>
      // Per column: both sims fill `badge` -- an iRacing licence or an LMU
      // rank pair -- while iratingChange is iRacing's alone and lmuBadge is
      // LMU's. One flag per simulator could not say that, and hid LMU's ranks.
      hiddenRatingColumns(simulator, hasAnyLmuBadge),
    [simulator, hasAnyLmuBadge]
  );

  const orderedColumns = useMemo(
    () =>
      settings && settings.stylingOptions?.columnHeaders?.enabled
        ? getOrderedColumns(
            settings,
            hasAnyTag,
            !!hasAnyCountryFlag,
            !!isTeamRacing,
            hideCarManufacturer,
            hiddenColumns,
            t
          )
        : undefined,
    [
      settings,
      hasAnyTag,
      hasAnyCountryFlag,
      isTeamRacing,
      hideCarManufacturer,
      hiddenColumns,
      t,
    ]
  );

  const isCompact =
    generalSettings?.compactMode === 'compact' ||
    generalSettings?.compactMode === 'ultra';
  const tableBorderSpacing = isCompact
    ? 'border-spacing-y-0'
    : 'border-spacing-y-0.5';

  if (!isSessionVisible) return <></>;

  if (settings?.showOnlyWhenOnTrack && !isDriving) {
    return <></>;
  }

  const content = (
    <div className="w-full h-full overflow-hidden">
      <div
        className={`bg-slate-800/(--bg-opacity) rounded-sm text-white ${!isCompact ? 'p-2' : ''} ${fitContent ? 'w-fit' : ''}`}
        style={{
          ['--bg-opacity' as string]: `${settings?.background?.opacity ?? 0}%`,
        }}
      >
        {!holding && <TitleBar titleBarSettings={settings?.titleBar} />}
        {!holding &&
          settings?.headerBar &&
          (settings.headerBar.enabled ?? true) && (
            <SessionBar
              settings={settings.headerBar}
              opacity={settings?.foreground?.opacity}
              position="header"
            />
          )}
        <table
          className={`${fitContentTableClass('standings', fitContent, settings?.driverName?.reactiveStatusBadges ?? true)} table-auto text-sm border-separate ${tableBorderSpacing} ${rowSeparatorsClass(settings?.rowSeparators)}`}
        >
          <tbody>
            {standings.map(([classId, classStandings], index) => {
              const classColor = isMultiClass
                ? classStats?.[classId]?.color
                : highlightColor;
              // The highlight divider resolves through the same lookup, with the
              // same inputs, as this class's header, so the two always match.
              // Theme: slate-500 follows ThemeManager's CSS remapping to the
              // user's selected theme colour.
              const dividerColorClass =
                topDriverDivider === 'theme'
                  ? 'border-slate-500'
                  : topDriverDivider === 'highlight'
                    ? getTailwindStyle(classColor, highlightColor, isMultiClass)
                        .borderColor
                    : '';

              const manufacturerStats = manufacturerCountsByClass[classId];

              return classStandings.length > 0 ? (
                <Fragment key={classId}>
                  <DriverClassHeader
                    key={classId}
                    className={carClassLabel(classStats?.[classId], classId, t)}
                    classColor={classColor}
                    totalDrivers={classStats?.[classId]?.total}
                    sof={classStats?.[classId]?.sof}
                    estimatedLaps={estimatedLapsByClass[classId]}
                    highlightColor={highlightColor}
                    isMultiClass={isMultiClass}
                    colSpan={100}
                    classHeaderStyle={settings?.classHeaderStyle}
                    compactMode={generalSettings?.compactMode}
                    manufacturerCounts={manufacturerStats?.counts}
                    playerManufacturerEntry={manufacturerStats?.playerEntry}
                    orderedColumns={orderedColumns}
                  />
                  {classStandings.map((result, driverIndex) => {
                    const prev = classStandings[driverIndex - 1];
                    const showDivider =
                      topDriverDivider !== 'none' &&
                      numTopDrivers > 0 &&
                      driverIndex > 0 &&
                      prev?.classPosition !== undefined &&
                      result.classPosition !== undefined &&
                      prev.classPosition <= numTopDrivers &&
                      result.classPosition > numTopDrivers &&
                      result.classPosition > prev.classPosition + 1;

                    // Stint lap = laps since last observed pit. Blank/unknown when
                    // we lack the data to compute it reliably, and hidden entirely
                    // for cars not out on track (see computeStintLap).
                    const stintLap = computeStintLap({
                      lastLap: result.lastLap,
                      lastPitLap: result.lastPitLap,
                      firstObservedLap: firstObservedLaps[result.carIdx],
                      pitExitAfterSF,
                      onTrack: result.onTrack,
                    });

                    return (
                      <Fragment key={result.carIdx}>
                        {showDivider && (
                          <tr>
                            <td colSpan={100} className="px-2 py-0.5">
                              <hr
                                className={`border-2 border-t ${dividerColorClass}`}
                                style={{ opacity: 0.5 }}
                              />
                            </td>
                          </tr>
                        )}
                        <DriverInfoRow
                          key={result.carIdx}
                          carIdx={result.carIdx}
                          resolvedTag={tagMap.get(result.carIdx)}
                          hasAnyDriverTag={hasAnyTag}
                          hasAnyCountryFlag={hasAnyCountryFlag}
                          classColor={result.carClass.color}
                          carNumber={
                            (settings?.carNumber?.enabled ?? true)
                              ? result.driver?.carNum || ''
                              : undefined
                          }
                          name={result.driver?.name || ''}
                          teamName={
                            isTeamRacing &&
                            (settings?.teamName?.enabled ||
                              settings?.driverName?.subtext === 'teamName')
                              ? result.driver?.teamName || ''
                              : undefined
                          }
                          isPlayer={result.isPlayer}
                          hasFastestTime={result.hasFastestTime}
                          delta={
                            settings?.delta?.enabled ? result.delta : undefined
                          }
                          gap={settings?.gap?.enabled ? result.gap : undefined}
                          interval={
                            settings?.interval?.enabled
                              ? result.interval
                              : undefined
                          }
                          position={result.classPosition}
                          lap={result.lastLap}
                          iratingChangeValue={result.iratingChange}
                          ratingChangeSuffix={
                            simulator === 'lmu' ? '%' : undefined
                          }
                          positionChange={result.positionChange}
                          lastTime={
                            settings?.lastTime?.enabled
                              ? result.lastTime
                              : undefined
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
                          lmuRating={result.driver?.lmuRating}
                          tireCompound={
                            (settings?.compound?.enabled ?? true)
                              ? result.tireCompound
                              : undefined
                          }
                          wheelCompounds={
                            (settings?.compound?.enabled ?? true)
                              ? result.wheelCompounds
                              : undefined
                          }
                          penaltyKind={result.penaltyKind}
                          penaltySeconds={result.penaltySeconds}
                          finishState={result.finishState}
                          trackLimitsPoints={result.trackLimitsPoints}
                          trackLimitsMax={trackLimitsMax}
                          lmuVirtualEnergy={result.energyRemaining}
                          carId={result.carId}
                          lastPitLap={result.lastPitLap}
                          lastLap={result.lastLap}
                          carTrackSurface={result.carTrackSurface}
                          prevCarTrackSurface={result.prevCarTrackSurface}
                          license={result.driver?.license}
                          rating={result.driver?.rating}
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
                          avgLapTime={
                            settings?.avgLapTime?.enabled
                              ? avgLapTimes[result.carIdx]
                              : undefined
                          }
                          displayOrder={settings?.displayOrder}
                          hiddenColumns={hiddenColumns}
                          hasDriverRatings={hasDriverRatings}
                          isAI={result.driver?.isAI}
                          currentSessionType={result.currentSessionType}
                          config={settings}
                          highlightColor={highlightColor}
                          dnf={result.dnf}
                          pitRequested={result.pitRequested}
                          repair={result.repair}
                          penalty={result.penalty}
                          slowdown={result.slowdown}
                          pitStopDuration={pitStopDurations[result.carIdx]}
                          currentLap={stintLap.lap}
                          lapCountUnknown={stintLap.unknown}
                          pitExitAfterSF={pitExitAfterSF}
                          hideCarManufacturer={hideCarManufacturer}
                          hideLeaderGapIntervalLabels={
                            settings?.stylingOptions?.columnHeaders?.enabled ??
                            false
                          }
                          compactMode={generalSettings?.compactMode}
                          p2pDisplayState={p2pDisplayStates[result.carIdx]}
                        />
                      </Fragment>
                    );
                  })}
                  {standings
                    .slice(index + 1)
                    .some(([, content]) => content.length > 0) &&
                    !isCompact && (
                      <tr>
                        <td colSpan={100} className="h-2"></td>
                      </tr>
                    )}
                </Fragment>
              ) : null;
            })}
          </tbody>
        </table>
        {!holding &&
          settings?.footerBar &&
          (settings.footerBar.enabled ?? true) && (
            <SessionBar
              settings={settings.footerBar}
              opacity={settings?.foreground?.opacity}
              position="footer"
            />
          )}
      </div>
    </div>
  );
  return (
    <ManufacturerLogoContext
      value={savedSettings?.manufacturerLogoStyle ?? 'colour'}
    >
      {content}
    </ManufacturerLogoContext>
  );
};
