import { useMemo, type ReactNode } from 'react';
import { TrophyIcon } from '@phosphor-icons/react';
import type { LapTraceConfig, LapTraceSource } from '@irdashies/types';
import {
  DEFAULT_AUDIO_OUTPUT_DEVICE_ID,
  DEFAULT_LAP_TRACE_COLORS,
  DEFAULT_LAP_TRACE_SOUND,
} from '@irdashies/types';
import {
  trackStateSelectors,
  useDrivingState,
  useLapTraceInvalidReason,
  useLapTraceRecordingPercent,
  useLapTraceStore,
  useLeagueDriverName,
  useTrackStateSelector,
} from '@irdashies/context';
import { useWidgetVisibility } from '@irdashies/domain/widgetPresentation/useWidgetVisibility';
import { useT } from '@irdashies/i18n';
import { formatTime } from '@irdashies/utils/time';
import { resolveSpeedUnit, speedFromMs } from '@irdashies/utils/units';
import {
  BRAKE_CUE_MIN_PEAK_DEFAULT,
  selectBrakeCuePoints,
} from '../../domain/lapTrace/brakeCuePoints';
import garage61Logo from '../../assets/img/garage61-logo.png';
import { LapTracePlot } from './LapTracePlot';
import { useReferenceLap } from './hooks/useReferenceLap';
import { BrakeCue } from './components/BrakeCue';
import { isBrakeCueHorizontal } from './components/BrakeCueBars';
import { LapTraceLayout } from './components/LapTraceLayout';
import {
  LastCornerPanel,
  LAST_CORNER_DEFAULT_FONT_SIZE,
} from './components/LastCornerPanel';
import { CornerSpeedsPanel } from './components/CornerSpeedsPanel';
import { useCornerSpeeds } from './hooks/useCornerSpeeds';
import { invalidLapMessageKey } from './invalidLapMessage';
import { useTrackHasCorners } from '@irdashies/domain/lapTrace/useTrackHasCorners';
import { useLapTraceSettings } from './hooks/useLapTraceSettings';
import {
  lapTraceBarSide,
  lapTraceElementSide,
  resolveLapTraceLayoutTree,
} from './layoutTree';
import {
  layoutTreeHas,
  withoutRepeatedElements,
} from '@irdashies/domain/layoutTree';
import {
  useLastCornerComparison,
  useLastCornerLabels,
} from './hooks/useLastCornerComparison';

export type LapTraceProps = Partial<LapTraceConfig> & {
  /** Story/testing hook: pin the car to a fixed distance along the lap. */
  carDistanceMOverride?: number;
};

/**
 * Laps recorded here carry an English label in their file, so it is worded by
 * kind. An imported lap is labelled with names and shows them as they are.
 */
const SOURCE_LABEL_KEYS: Partial<Record<LapTraceSource, string>> = {
  best: 'reference.personalBest',
  optimal: 'reference.optimalLap',
  session: 'reference.sessionBest',
};

/** Stable identity so the countdown's effects do not restart every render. */
const EMPTY_CUE_POINTS = new Float32Array(0);

/**
 * The bar towards a first reference. Its own component so that only it
 * re-renders as the lap is driven, and only while it is on screen: the lap
 * store publishes the lap in progress every few metres for the whole session,
 * reference or not.
 */
const RecordingProgress = () => {
  const t = useT('widgets/laptrace');
  const percent = useLapTraceRecordingPercent();
  return (
    <>
      <div className="w-2/3 h-1 bg-slate-700/60 rounded-full overflow-hidden">
        <div
          className="h-full bg-amber-400 rounded-full"
          style={{ width: `${percent}%` }}
        />
      </div>
      <span className="text-slate-500 text-[10px] tabular-nums">
        {t('trace.recordingPercent', { percent })}
      </span>
    </>
  );
};

const SessionBestNoticeBanner = () => {
  const t = useT('widgets/laptrace');
  const notice = useLapTraceStore((s) => s.sessionBestNotice);
  if (!notice) return null;
  const text = t('trace.newSessionBestByDriver', { driver: notice.driverName });
  return (
    <span
      className="ml-auto flex min-w-0 items-center gap-1 text-[10px] text-emerald-300"
      title={text}
    >
      <TrophyIcon size={10} weight="fill" className="flex-none" />
      <span className="truncate">{text}</span>
    </span>
  );
};

const PendingSessionBest = () => {
  const t = useT('widgets/laptrace');
  const lapTimeSec = useLapTraceStore((s) =>
    s.pendingReference?.source.kind === 'session'
      ? s.pendingReference.lapTimeSec
      : null
  );
  if (lapTimeSec === null || !(lapTimeSec > 0)) return null;
  const text = t('trace.newSessionBestWaiting', {
    time: formatTime(lapTimeSec),
  });
  return (
    <span
      className="min-w-0 truncate text-[10px] text-sky-300 tabular-nums"
      title={text}
    >
      {text}
    </span>
  );
};

/**
 * Plots a saved reference lap's inputs against position on track, in a window
 * that slides with the car. The reference is drawn pastel, as a washed-out
 * background target; the lap currently being driven is overlaid as a bright
 * ghost so the two can be read against each other directly.
 */
export const LapTrace = (props: LapTraceProps) => {
  const t = useT('widgets/laptrace');
  const settings = useLapTraceSettings();
  const config = { ...settings, ...props };

  // Which elements show, and where, comes from the layout tree. Configs saved
  // before the layout editor got theirs from the dashboard-load migration.
  // An element held twice is drawn where it first appears only, so the sides
  // below are read from the same tree the layout draws.
  const tree = useMemo(
    () => withoutRepeatedElements(resolveLapTraceLayoutTree(config.layoutTree)),
    [config.layoutTree]
  );
  const showCorners = layoutTreeHas(tree, 'corners');
  const showCornerSpeeds = layoutTreeHas(tree, 'cornerSpeeds');
  const showBars = layoutTreeHas(tree, 'brakeCue');
  // Every element but the corner speeds is drawn against the reference lap.
  const needsReference =
    !showCornerSpeeds || showCorners || showBars || layoutTreeHas(tree, 'plot');
  // Beside the plot the panel and the strip run full height, above or below
  // it they run across. Without the trace, the panel runs full height and the
  // strip follows its place against the panel.
  const lastCornerPosition = lapTraceElementSide(tree, 'corners') ?? 'right';
  const barSide = lapTraceBarSide(tree, !!config.brakeCueForceLine);

  const { isDriving } = useDrivingState();
  const isSessionVisible = useWidgetVisibility(config.sessionVisibility);
  const visible = useWidgetVisibility(
    config.sessionVisibility,
    !config.showOnlyWhenOnTrack || isDriving
  );

  const referenceLap = useReferenceLap();
  const referenceDriver = useLeagueDriverName(
    referenceLap?.source.kind === 'session'
      ? referenceLap.source.driver
      : undefined
  );
  const sourceLabelKey =
    referenceLap && SOURCE_LABEL_KEYS[referenceLap.source.kind];
  const sourceLabel = sourceLabelKey
    ? t(sourceLabelKey)
    : referenceLap?.source.label;
  const referenceLabel =
    referenceLap?.source.kind === 'session' && referenceDriver
      ? `${sourceLabel} · ${referenceDriver}`
      : sourceLabel;

  const referenceError = useLapTraceStore((s) => s.referenceError);
  const trackLengthM = useLapTraceStore((s) => s.trackLengthM);
  const invalidReason = useLapTraceInvalidReason();

  // Changes essentially never, so this costs no per-frame renders.
  const displayUnits = useTrackStateSelector(trackStateSelectors.displayUnits);
  const speedUnit = resolveSpeedUnit(config.lastCornerSpeedUnit, displayUnits);
  const lastCornerLabelStyle = config.lastCornerLabelStyle ?? 'name';
  const lastCornerEnabled = showCorners && !!referenceLap && isSessionVisible;
  // Read once and handed to both consumers of the cue-point list. The countdown
  // and the brake-distance delta must filter the reference lap identically, or
  // one of them goes silent at a corner the other reports on.
  const brakeCueMinPeak = config.brakeCueMinPeak ?? BRAKE_CUE_MIN_PEAK_DEFAULT;
  const lastCorners = useLastCornerComparison(
    lastCornerEnabled,
    lastCornerLabelStyle,
    brakeCueMinPeak
  );
  // Every corner name this circuit can produce, so the panel's name column is
  // one fixed width for the session rather than resizing as history builds.
  const cornerLabels = useLastCornerLabels(
    lastCornerEnabled,
    lastCornerLabelStyle
  );
  // Tracked here rather than in the panel, which moves when a reference lap
  // arrives and would lose the previous lap's speeds.
  const cornerSpeeds = useCornerSpeeds(showCornerSpeeds && isSessionVisible);
  const trackHasCorners = useTrackHasCorners();
  // The optimal lap is built corner by corner; without the track's corners
  // the recorder shows the personal best instead, and says so here.
  const optimalUnavailable =
    config.referenceSource === 'optimal' && trackHasCorners === false;
  const lastCornerEntries = useMemo(
    () =>
      lastCorners.map((entry) => ({
        sectionId: entry.sectionId,
        label: entry.label,
        cornerTimeSec: entry.cornerTimeSec,
        timeDeltaSec: entry.timeDeltaSec,
        brakePointDeltaM: entry.brakePointDeltaM,
        apexSpeedDelta: speedFromMs(entry.apexSpeedDeltaMs, speedUnit),
        completedAt: entry.completedAt,
      })),
    [lastCorners, speedUnit]
  );

  // Filtered once per reference lap: the store swaps the whole object on
  // promotion, so its identity is a safe memo key.
  const brakeCuePointsM = useMemo(
    () =>
      referenceLap
        ? selectBrakeCuePoints(referenceLap, { minPeak: brakeCueMinPeak })
        : EMPTY_CUE_POINTS,
    [referenceLap, brakeCueMinPeak]
  );
  const brakeCueActive = !!referenceLap && (showBars || !!config.brakeCueAudio);

  const lastCornerPanel = showCorners ? (
    <LastCornerPanel
      entries={lastCornerEntries}
      count={config.lastCornerCount ?? 3}
      placement={lastCornerPosition}
      speedUnit={speedUnit}
      showTime={config.showLastCornerTime}
      showBrakeDelta={config.showLastCornerBrakeDelta}
      showApexSpeed={config.showLastCornerApexSpeed}
      showTotalTime={config.showLastCornerTotalTime ?? false}
      flashFaster={config.lastCornerFlashFaster ?? false}
      displayOrder={config.lastCornerDisplayOrder}
      cornerLabels={cornerLabels}
      fontSize={config.lastCornerFontSize ?? LAST_CORNER_DEFAULT_FONT_SIZE}
      latestScale={config.lastCornerLatestScale ?? 1.4}
      unavailable={trackHasCorners === false}
    />
  ) : null;

  const cornerSpeedsPanel = showCornerSpeeds ? (
    <CornerSpeedsPanel
      speeds={cornerSpeeds}
      unit={speedUnit}
      colorComparison={config.cornerSpeedsColorComparison}
    />
  ) : null;

  // Mounted for the audio cues too, with no strip in the layout: then it
  // renders nothing and sits outside the layout.
  const brakeCue = brakeCueActive ? (
    <BrakeCue
      cuePointsM={brakeCuePointsM}
      showBars={showBars}
      barSide={barSide}
      lastBar={config.brakeCueLastBar ?? 'top'}
      playAudio={!!config.brakeCueAudio}
      volume={config.brakeCueVolume ?? 0.6}
      audioCueLeadSec={config.brakeCueLeadSec ?? 0}
      audioDeviceId={
        config.brakeCueOutputDeviceId ?? DEFAULT_AUDIO_OUTPUT_DEVICE_ID
      }
      cues={config.sound ?? DEFAULT_LAP_TRACE_SOUND}
      colors={config.colors ?? DEFAULT_LAP_TRACE_COLORS}
      carDistanceMOverride={props.carDistanceMOverride}
    />
  ) : null;

  const plot = (
    <div className="min-h-0 min-w-0 flex-1">
      <LapTracePlot
        metersBehind={config.metersBehind}
        metersAhead={config.metersAhead}
        showThrottle={config.showThrottle}
        showBrake={config.showBrake}
        showSpeed={config.showSpeed}
        showGhost={config.showGhost}
        showGearLabels={config.showGearLabels}
        showBrakePointMarkers={config.showBrakePointMarkers}
        showThrottlePointMarkers={config.showThrottlePointMarkers}
        showAbs={config.showAbs ?? true}
        absStyle={config.absStyle ?? 'bar'}
        showAbsBar={config.showAbsBar ?? false}
        ghostOpacity={config.ghostOpacity ?? 1}
        driverOpacity={config.driverOpacity ?? 1}
        referenceFilled={config.referenceFilled}
        strokeWidth={config.strokeWidth}
        carLineColor={config.carLineColor ?? '#ffffff'}
        colors={config.colors ?? DEFAULT_LAP_TRACE_COLORS}
        carDistanceMOverride={props.carDistanceMOverride}
      />
    </div>
  );

  const renderElement = (id: string): ReactNode => {
    switch (id) {
      case 'plot':
        return plot;
      case 'corners':
        return lastCornerPanel;
      case 'cornerSpeeds':
        return cornerSpeedsPanel;
      case 'brakeCue':
        return brakeCue;
      default:
        return null;
    }
  };

  if (!visible) return null;

  return (
    <div
      // overflow-hidden keeps everything inside the layout rectangle: the
      // header and the panels are fixed-height, so a widget resized shorter
      // than their total would otherwise spill the trace outside its box.
      className="flex h-full flex-col overflow-hidden rounded-sm p-1.5 text-white"
      style={{
        backgroundColor: `rgba(15, 23, 42, ${config.background.opacity})`,
      }}
    >
      <div className="flex-none flex items-baseline gap-2 text-[11px] leading-none mb-1">
        {/* An imported lap (Garage 61 or .ibt) is labelled with its driver - car - track
            info, which can be longer than the widget. Use a smaller font size and cap
            width so lap time stays readable. */}
        <span
          className="text-slate-400 uppercase tracking-wide max-w-[65%] truncate text-[9px]"
          title={referenceLabel ?? undefined}
        >
          {referenceLabel ?? t('trace.lapTrace')}
        </span>
        {referenceLap && referenceLap.lapTimeSec > 0 && (
          <span className="text-amber-300 font-semibold tabular-nums">
            {formatTime(referenceLap.lapTimeSec)}
          </span>
        )}
        {referenceLap?.source.kind === 'garage61' && (
          <img
            src={garage61Logo}
            // A product name, the same in every language.
            // eslint-disable-next-line architecture/translated-ui-text
            alt="Garage 61"
            title={t('trace.garage61ReferenceLap')}
            data-testid="garage61-logo"
            className="h-3 w-3 flex-none self-center"
          />
        )}
        {optimalUnavailable && (
          <span
            data-testid="optimal-unavailable"
            className="min-w-0 truncate text-[9px] text-slate-500"
            title={t('trace.noCornerDataShowingBest')}
          >
            {t('trace.noCornerDataShowingBest')}
          </span>
        )}
        <PendingSessionBest />
        <SessionBestNoticeBanner />
      </div>

      {referenceLap || !needsReference ? (
        <>
          <LapTraceLayout
            tree={tree}
            barsVertical={!isBrakeCueHorizontal(barSide)}
            renderElement={renderElement}
          />
          {!showBars && brakeCue}
        </>
      ) : (
        <div className="flex min-h-0 flex-1 gap-1.5">
          <div className="flex-1 min-h-0 min-w-0 flex flex-col items-center justify-center gap-1 text-center">
            <span className="text-slate-400 text-xs">
              {t(referenceError ?? 'trace.driveCleanLapRecordReference')}
            </span>
            {/* A reference that failed to load is the more serious problem and
              keeps the line above to itself; below it goes either the live
              recording progress or, once the lap in progress has been written
              off, why it can no longer be recorded. Showing a bar fill towards
              a reference that will never be saved is the thing to avoid. */}
            {!referenceError &&
              trackLengthM > 0 &&
              (invalidReason ? (
                <span className="text-slate-500 text-[10px]">
                  {t(invalidLapMessageKey(invalidReason))}
                </span>
              ) : (
                <RecordingProgress />
              ))}
          </div>
          {/* Needs no reference, so it shows while the first is recorded. */}
          {cornerSpeedsPanel && (
            <div className="flex w-16 flex-none">{cornerSpeedsPanel}</div>
          )}
        </div>
      )}
    </div>
  );
};
