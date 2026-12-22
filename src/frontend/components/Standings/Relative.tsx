import { useMemo } from 'react';
import { DriverInfoRow } from './components/DriverInfoRow/DriverInfoRow';
import {
  useDrivingState,
  useWeekendInfoNumCarClasses,
  useWeekendInfoTeamRacing,
  useSessionVisibility,
  useGeneralSettings,
  useLapTimesStoreUpdater,
  useLapTimeHistory,
  useCarIdxRollingAvgLapTime,
  useFocusCarIdx,
  useTrackStateSelector,
  trackStateSelectors,
  useP2PDisplayStates,
  usePitStopDuration,
  usePitLaneStore,
  useActiveSimulator,
} from '@irdashies/context';
import {
  hiddenRatingColumns,
  simulatorHasDriverRatings,
} from '@irdashies/types';
import {
  useRelativeSettings,
  useDriverRelatives,
  useHighlightColor,
  useDriverTagMap,
} from './hooks';
import { SessionBar } from './components/SessionBar/SessionBar';
import { TitleBar } from './components/TitleBar/TitleBar';
import { useReactiveColumns } from './reactiveColumns';
import { fitContentTableClass } from './fitContent';
import { rowSeparatorsClass } from './rowSeparators';
import { useIsSingleMake } from './hooks/useIsSingleMake';
import { useTrackLimitsMax } from './hooks/useTrackLimitsMax';
import { calculateLapDeltas } from './hooks';
import { FlagContour } from '@irdashies/utils/FlagContour';
import { getFlag } from '@irdashies/utils/getFlag';
import { getFlagContourStyle } from '@irdashies/utils/getFlagContourStyle';

/** The relative widget: the cars just ahead of and behind the focus car. */
export const Relative = () => {
  const savedSettings = useRelativeSettings();
  const generalSettings = useGeneralSettings();
  // Resolved here and passed down, so the rows stay driven by props rather
  // than reaching into context themselves.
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
      hiddenRatingColumns(simulator),
    [simulator]
  );
  const buffer = savedSettings?.buffer ?? 3;
  const { isDriving } = useDrivingState();
  const standings = useDriverRelatives({
    buffer,
    hideDriversInPitStall: savedSettings?.hideDriversInPitStall ?? false,
  });
  // LMU reports no iRacing flair id, so a grid of LMU drivers is all zeroes
  // here and the column would stay hidden however many flags are available.
  // Its country arrives on lmuRating instead.
  const hasAnyCountryFlag = useMemo(
    () =>
      standings.some(
        (result) =>
          (result.driver?.flairId ?? 0) > 0 ||
          !!result.driver?.lmuRating?.countryCode
      ),
    [standings]
  );
  const highlightColor = useHighlightColor();
  const { tagMap, hasAnyTag } = useDriverTagMap(
    savedSettings?.driverTag?.enabled
  );
  const numCarClasses = useWeekendInfoNumCarClasses();
  const isMultiClass = (numCarClasses ?? 0) > 1;
  const isSessionVisible = useSessionVisibility(
    savedSettings?.sessionVisibility
  );

  const sessionFlags =
    useTrackStateSelector(trackStateSelectors.sessionFlags) ?? 0;
  const flagContourSetting = savedSettings?.stylingOptions?.flagContour;
  const flagContourStyle = flagContourSetting?.enabled
    ? getFlagContourStyle(getFlag(sessionFlags).label)
    : undefined;
  const borderWidth = flagContourSetting?.borderWidth ?? 5;

  const p2pDisplayStates = useP2PDisplayStates();

  const lapTimeDeltasEnabled = savedSettings?.lapTimeDeltas?.enabled ?? false;
  useLapTimesStoreUpdater(
    lapTimeDeltasEnabled || !!savedSettings?.avgLapTime?.enabled
  );
  const avgLapTimes = useCarIdxRollingAvgLapTime(
    savedSettings?.avgLapTime?.numLaps ?? 5,
    savedSettings?.avgLapTime?.excludePitLaps ?? false
  );
  const numLapDeltas = savedSettings?.lapTimeDeltas?.numLaps ?? 3;
  const focusCarIdx = useFocusCarIdx();
  const lapTimeHistory = useLapTimeHistory();
  const lapDeltasByCarIdx = useMemo(
    () => calculateLapDeltas(lapTimeHistory, focusCarIdx, lapTimeDeltasEnabled),
    [lapTimeHistory, focusCarIdx, lapTimeDeltasEnabled]
  );

  const pitStopDurations = usePitStopDuration();
  const pitExitPct = usePitLaneStore((s) => s.pitExitPct);
  const pitExitAfterSF = pitExitPct !== null && pitExitPct > 0.85;
  // Reactive columns: `settings` below is what to draw, with any reactive
  // column that no driver has data for switched off.
  const { settings, fitContent } = useReactiveColumns(
    savedSettings,
    () => standings,
    {
      pitExitAfterSF,
      lapTimeDeltas: (row) =>
        lapDeltasByCarIdx?.[row.carIdx]?.slice(-numLapDeltas),
    }
  );
  const showLapDeltas = settings?.lapTimeDeltas?.enabled ?? false;
  const shownLapDeltas = settings?.lapTimeDeltas?.numLaps ?? numLapDeltas;

  const isSingleMake = useIsSingleMake(
    !!settings?.carManufacturer?.hideIfSingleMake
  );
  const hideCarManufacturer = !!(
    settings?.carManufacturer?.hideIfSingleMake && isSingleMake
  );

  const isTeamRacing = useWeekendInfoTeamRacing();
  const trackLimitsMax = useTrackLimitsMax();

  const isCompact =
    generalSettings?.compactMode === 'compact' ||
    generalSettings?.compactMode === 'ultra';
  const tableBorderSpacing = isCompact
    ? 'border-spacing-y-0'
    : 'border-spacing-y-0.5';

  // Always render 2 * buffer + 1 rows (buffer above + player + buffer below)
  const totalRows = 2 * buffer + 1;

  const playerIndex = useMemo(
    () => standings.findIndex((result) => result.isPlayer),
    [standings]
  );

  const rows = useMemo(() => {
    if (playerIndex === -1) {
      return Array.from({ length: totalRows }, (_, index) => (
        <DriverInfoRow
          key={`empty-${index}`}
          carIdx={0}
          classColor={0}
          name="Franz Hermann"
          teamName={
            settings?.teamName?.enabled && isTeamRacing ? '' : undefined
          }
          isPlayer={false}
          hasFastestTime={false}
          hidden={true}
          isMultiClass={false}
          displayOrder={settings?.displayOrder}
          hiddenColumns={hiddenColumns}
          hasDriverRatings={hasDriverRatings}
          isAI={false}
          config={settings}
          carNumber={(settings?.carNumber?.enabled ?? true) ? '' : undefined}
          flairId={(settings?.countryFlags?.enabled ?? true) ? 0 : undefined}
          carId={(settings?.carManufacturer?.enabled ?? true) ? 0 : undefined}
          license={undefined}
          rating={undefined}
          currentSessionType=""
          iratingChangeValue={undefined}
          delta={(settings?.delta?.enabled ?? true) ? 0 : undefined}
          fastestTime={settings?.fastestTime?.enabled ? undefined : undefined}
          lastTime={settings?.lastTime?.enabled ? undefined : undefined}
          lastTimeState={settings?.lastTime?.enabled ? undefined : undefined}
          position={settings?.position ? undefined : undefined}
          onPitRoad={false}
          onTrack={true}
          radioActive={false}
          tireCompound={settings?.compound?.enabled ? 0 : undefined}
          numLapDeltasToShow={showLapDeltas ? shownLapDeltas : undefined}
          highlightColor={highlightColor}
          dnf={false}
          repair={false}
          penalty={false}
          slowdown={false}
          pitExitAfterSF={pitExitAfterSF}
          hideCarManufacturer={hideCarManufacturer}
          hasAnyDriverTag={hasAnyTag}
          hasAnyCountryFlag={hasAnyCountryFlag}
          compactMode={generalSettings?.compactMode}
        />
      ));
    }

    return Array.from({ length: totalRows }, (_, index) => {
      // Center the player in the middle of the display
      const centerIndex = Math.floor(totalRows / 2); // buffer
      const actualIndex = index - centerIndex + playerIndex;
      const result = standings[actualIndex];

      if (!result) {
        return (
          <DriverInfoRow
            key={`placeholder-${index}`}
            carIdx={0}
            classColor={0}
            name="Franz Hermann"
            teamName={
              settings?.teamName?.enabled && isTeamRacing ? '' : undefined
            }
            isPlayer={false}
            hasFastestTime={false}
            hidden={true}
            isMultiClass={false}
            displayOrder={settings?.displayOrder}
            hiddenColumns={hiddenColumns}
            hasDriverRatings={hasDriverRatings}
            isAI={false}
            config={settings}
            carNumber={(settings?.carNumber?.enabled ?? true) ? '' : undefined}
            flairId={(settings?.countryFlags?.enabled ?? true) ? 0 : undefined}
            carId={(settings?.carManufacturer?.enabled ?? true) ? 0 : undefined}
            license={undefined}
            rating={undefined}
            currentSessionType=""
            iratingChangeValue={undefined}
            delta={(settings?.delta?.enabled ?? true) ? 0 : undefined}
            fastestTime={settings?.fastestTime?.enabled ? undefined : undefined}
            lastTime={settings?.lastTime?.enabled ? undefined : undefined}
            lastTimeState={settings?.lastTime?.enabled ? undefined : undefined}
            position={settings?.position ? undefined : undefined}
            onPitRoad={false}
            onTrack={true}
            radioActive={false}
            tireCompound={settings?.compound?.enabled ? 0 : undefined}
            lastLap={undefined}
            numLapDeltasToShow={showLapDeltas ? shownLapDeltas : undefined}
            highlightColor={highlightColor}
            dnf={false}
            repair={false}
            penalty={false}
            slowdown={false}
            pitExitAfterSF={pitExitAfterSF}
            deltaDecimalPlaces={settings?.delta?.precision}
            hideCarManufacturer={hideCarManufacturer}
            hasAnyDriverTag={hasAnyTag}
            hasAnyCountryFlag={hasAnyCountryFlag}
            compactMode={generalSettings?.compactMode}
          />
        );
      }

      return (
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
            settings?.teamName?.enabled && isTeamRacing
              ? result.driver?.teamName || ''
              : undefined
          }
          isPlayer={result.isPlayer}
          hasFastestTime={result.hasFastestTime}
          position={result.classPosition}
          lap={result.lap}
          onPitRoad={result.onPitRoad}
          onTrack={result.onTrack}
          radioActive={result.radioActive}
          isLapped={result.lappedState === 'behind'}
          isLappingAhead={result.lappedState === 'ahead'}
          flairId={
            (settings?.countryFlags?.enabled ?? true)
              ? result.driver?.flairId
              : undefined
          }
          lmuRating={result.driver?.lmuRating}
          lastTime={settings?.lastTime?.enabled ? result.lastTime : undefined}
          fastestTime={
            settings?.fastestTime?.enabled ? result.fastestTime : undefined
          }
          lastTimeState={
            settings?.lastTime?.enabled ? result.lastTimeState : undefined
          }
          tireCompound={
            settings?.compound?.enabled ? result.tireCompound : undefined
          }
          wheelCompounds={
            settings?.compound?.enabled ? result.wheelCompounds : undefined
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
          isMultiClass={isMultiClass}
          currentSessionType={result.currentSessionType}
          license={result.driver?.license}
          rating={result.driver?.rating}
          iratingChangeValue={result.iratingChange}
          positionChange={result.positionChange}
          delta={(settings?.delta?.enabled ?? true) ? result.delta : undefined}
          lapTimeDeltas={
            showLapDeltas
              ? (lapDeltasByCarIdx?.[result.carIdx]?.slice(-numLapDeltas) ?? [])
              : undefined
          }
          numLapDeltasToShow={showLapDeltas ? shownLapDeltas : undefined}
          displayOrder={settings?.displayOrder}
          avgLapTime={
            settings?.avgLapTime?.enabled
              ? avgLapTimes[result.carIdx]
              : undefined
          }
          hiddenColumns={hiddenColumns}
          hasDriverRatings={hasDriverRatings}
          isAI={result.driver?.isAI}
          config={settings}
          highlightColor={highlightColor}
          dnf={result.dnf}
          pitRequested={result.pitRequested}
          repair={result.repair}
          penalty={result.penalty}
          slowdown={result.slowdown}
          pitStopDuration={pitStopDurations[result.carIdx]}
          pitExitAfterSF={pitExitAfterSF}
          deltaDecimalPlaces={settings?.delta?.precision}
          hideCarManufacturer={hideCarManufacturer}
          compactMode={generalSettings?.compactMode}
          p2pDisplayState={p2pDisplayStates[result.carIdx]}
        />
      );
    });
  }, [
    standings,
    playerIndex,
    totalRows,
    settings,
    hiddenColumns,
    hasDriverRatings,
    isMultiClass,
    highlightColor,
    hideCarManufacturer,
    p2pDisplayStates,
    isTeamRacing,
    trackLimitsMax,
    tagMap,
    hasAnyTag,
    hasAnyCountryFlag,
    generalSettings?.compactMode,
    showLapDeltas,
    shownLapDeltas,
    numLapDeltas,
    lapDeltasByCarIdx,
    avgLapTimes,
    pitStopDurations,
    pitExitAfterSF,
  ]);

  if (!isSessionVisible) return <></>;

  if (settings?.showOnlyWhenOnTrack && !isDriving) {
    return <></>;
  }

  if (playerIndex === -1) {
    return (
      <FlagContour
        compactMode={isCompact}
        flags={{ enabled: flagContourStyle !== undefined }}
        {...flagContourStyle}
        backgroundOpacity={settings?.background?.opacity ?? 0}
        fit={fitContent ? 'right' : undefined}
        borderWidth={borderWidth}
      >
        <TitleBar titleBarSettings={settings?.titleBar} />
        {settings?.headerBar && (settings.headerBar.enabled ?? false) && (
          <SessionBar
            settings={settings.headerBar}
            opacity={settings?.foreground?.opacity}
            position="header"
          />
        )}
        <table
          className={`${fitContentTableClass('relative', fitContent, settings?.driverName?.reactiveStatusBadges ?? true)} table-auto text-sm border-separate ${tableBorderSpacing} ${rowSeparatorsClass(settings?.rowSeparators)}`}
        >
          <tbody>{rows}</tbody>
        </table>
        {settings?.footerBar && (settings.footerBar.enabled ?? true) && (
          <SessionBar
            settings={settings.footerBar}
            opacity={settings?.foreground?.opacity}
            position="footer"
          />
        )}
      </FlagContour>
    );
  }

  return (
    <FlagContour
      compactMode={isCompact}
      flags={{ enabled: flagContourStyle !== undefined }}
      {...flagContourStyle}
      backgroundOpacity={settings?.background?.opacity ?? 0}
      fit={fitContent ? 'right' : undefined}
      borderWidth={borderWidth}
    >
      <TitleBar titleBarSettings={settings?.titleBar} />
      {settings?.headerBar && (settings.headerBar.enabled ?? false) && (
        <SessionBar
          settings={settings.headerBar}
          opacity={settings?.foreground?.opacity}
          position="header"
        />
      )}
      <table
        className={`${fitContentTableClass('relative', fitContent, settings?.driverName?.reactiveStatusBadges ?? true)} table-auto text-sm border-separate ${tableBorderSpacing} ${rowSeparatorsClass(settings?.rowSeparators)}`}
      >
        <tbody>{rows}</tbody>
      </table>
      {settings?.footerBar && (settings.footerBar.enabled ?? true) && (
        <SessionBar
          settings={settings.footerBar}
          opacity={settings?.foreground?.opacity}
          position="footer"
        />
      )}
    </FlagContour>
  );
};
