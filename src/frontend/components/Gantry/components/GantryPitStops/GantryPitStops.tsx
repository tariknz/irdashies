import { memo, useMemo } from 'react';
import {
  useReplayContextSnapshot,
  useTrackStateSelector,
} from '@irdashies/context';
import { getTailwindStyle } from '@irdashies/utils/colors';
import type { PitStopRow } from '@irdashies/domain';
import type { TrackStateSnapshot } from '@irdashies/types';
import { useT } from '@irdashies/i18n';
import { GantryPanel } from '../GantryPanel/GantryPanel';
import { Tooltip } from '../Tooltip/Tooltip';
import { LiveSeconds, PitTimersPaused } from './LiveSeconds';
import { PitStopLog, type PitStopReplay } from './PitStopLog';
import { PitTeamTable } from './PitTeamTable';
import { usePitStopData, type PitStopData } from './usePitStopData';

export type PitStopsMode = 'stops' | 'teams';
/** A class id, or every class. */
export type PitStopsClassFilter = string | 'all';

export const ALL_CLASSES = 'all';

interface ViewState {
  followedCarIdx: number | null;
  /** null means the player's class. */
  classFilter: PitStopsClassFilter | null;
  onClassFilterChange: (filter: PitStopsClassFilter) => void;
  mode: PitStopsMode;
  onModeChange: (mode: PitStopsMode) => void;
  /** null lists every team. */
  teamFilter: number | null;
  onTeamFilterChange: (carIdx: number | null) => void;
}

const toggleClass = (active: boolean) =>
  [
    'flex min-h-9 items-center gap-1.5 rounded-md border px-3 py-1.5 text-sm font-semibold transition-colors',
    active
      ? 'border-accent-500 bg-accent-500 text-on-accent'
      : 'border-settings-boundary bg-transparent text-slate-300 hover:border-slate-400',
  ].join(' ');
const LABEL = 'text-sm text-slate-400';

/** Translation keys. */
const PANEL_TITLES: Record<PitStopsMode, string> = {
  stops: 'pitStops.log.title',
  teams: 'pitStops.teamTable.title',
};

const MODE_TOOLTIPS: Record<PitStopsMode, string> = {
  stops: 'pitStops.log.description',
  teams: 'pitStops.teamTable.description',
};

const MODE_LABELS: Record<PitStopsMode, string> = {
  stops: 'pitStops.view.stops',
  teams: 'pitStops.view.teams',
};

const selectIsReplayPlaying = (snapshot: TrackStateSnapshot) =>
  snapshot.isReplayPlaying;

const PitLaneNow = memo(
  ({ rows, receivedAt }: { rows: PitStopRow[]; receivedAt: number }) => {
    const t = useT('widgets/gantry');
    if (rows.length === 0) return null;
    return (
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-slate-700 bg-yellow-500/10 px-4 py-2">
        <span className={LABEL}>{t('pitStops.metric.inPitLane')}</span>
        {rows.map((row) => (
          <span
            key={row.stop.id}
            className={[
              'flex items-center gap-2 rounded-md border border-settings-boundary bg-settings-control px-2 py-0.5 text-sm tabular-nums',
              row.car?.isPlayer ? 'text-amber-300' : 'text-slate-200',
            ].join(' ')}
          >
            <span className="font-semibold">
              #{row.car?.carNumber ?? row.stop.carIdx}
            </span>
            <span className="text-slate-400">{t('pitStops.metric.lane')}</span>
            <LiveSeconds
              seconds={row.pitLaneSeconds}
              running
              since={receivedAt}
            />
            <span className="text-slate-400">
              {t('pitStops.metric.stopped')}
            </span>
            <LiveSeconds
              seconds={row.stop.stallTime === null ? null : row.stallSeconds}
              running={row.stop.stallEnteredAt !== null}
              since={receivedAt}
            />
          </span>
        ))}
      </div>
    );
  }
);
PitLaneNow.displayName = 'PitLaneNow';

export const PitStopsView = memo(
  ({
    data,
    followedCarIdx,
    classFilter,
    onClassFilterChange,
    mode,
    onModeChange,
    teamFilter,
    onTeamFilterChange,
    isReplayPlaying = false,
    timersPaused = false,
  }: ViewState & {
    data: PitStopData;
    isReplayPlaying?: boolean;
    /** Recording is paused, so stops in progress stop counting. */
    timersPaused?: boolean;
  }) => {
    const t = useT('widgets/gantry');
    const { rows, summaries, classes, receivedAt } = data;
    const replay: PitStopReplay = useMemo(
      () => ({ sessionNum: data.sessionNum, available: isReplayPlaying }),
      [data.sessionNum, isReplayPlaying]
    );
    const activeClass =
      classFilter === ALL_CLASSES ||
      (classFilter !== null && classes.some((c) => c.id === classFilter))
        ? classFilter
        : (data.defaultClassId ?? ALL_CLASSES);
    const isMultiClass = classes.length > 1;
    const classRows = useMemo(
      () =>
        activeClass === ALL_CLASSES
          ? rows
          : rows.filter((row) => String(row.car?.classId) === activeClass),
      [rows, activeClass]
    );
    const classSummaries = useMemo(
      () =>
        activeClass === ALL_CLASSES
          ? summaries
          : summaries.filter(
              (summary) => String(summary.car?.classId) === activeClass
            ),
      [summaries, activeClass]
    );
    const teamOptions = useMemo(
      () =>
        classSummaries
          .filter((summary) => summary.car)
          .sort((a, b) =>
            (a.car?.carNumber ?? '').localeCompare(
              b.car?.carNumber ?? '',
              undefined,
              { numeric: true }
            )
          ),
      [classSummaries]
    );
    const team = teamOptions.some((summary) => summary.carIdx === teamFilter)
      ? teamFilter
      : null;
    const logRows = useMemo(
      () =>
        team === null
          ? classRows
          : classRows.filter((row) => row.stop.carIdx === team),
      [classRows, team]
    );
    const inPitLane = useMemo(
      () => classRows.filter((row) => row.inProgress),
      [classRows]
    );
    const showClass = isMultiClass && activeClass === ALL_CLASSES;

    return (
      <PitTimersPaused value={timersPaused}>
        <GantryPanel label={t('pitStops.title')}>
          <div className="flex shrink-0 flex-wrap items-center gap-x-6 gap-y-2 border-b border-slate-700 px-4 py-2.5">
            <h2 className="mr-auto text-lg leading-snug font-semibold text-slate-200">
              {t(PANEL_TITLES[mode])}
            </h2>
            <div
              className="flex items-center gap-1.5"
              role="group"
              aria-label={t('pitStops.view.ariaLabel')}
            >
              {(['stops', 'teams'] as PitStopsMode[]).map((option) => (
                <Tooltip
                  key={option}
                  placement="bottom"
                  content={t(MODE_TOOLTIPS[option])}
                >
                  <button
                    type="button"
                    aria-pressed={mode === option}
                    onClick={() => onModeChange(option)}
                    className={toggleClass(mode === option)}
                  >
                    {t(MODE_LABELS[option])}
                  </button>
                </Tooltip>
              ))}
            </div>

            {isMultiClass && (
              <div className="flex items-center gap-2">
                <span className={LABEL}>{t('pitStops.classFilter.label')}</span>
                <div
                  className="flex items-center gap-1.5"
                  role="group"
                  aria-label={t('pitStops.classFilter.ariaLabel')}
                >
                  {classes.map((cls) => (
                    <button
                      key={cls.id}
                      type="button"
                      aria-pressed={cls.id === activeClass}
                      onClick={() => onClassFilterChange(cls.id)}
                      className={toggleClass(cls.id === activeClass)}
                    >
                      <span
                        className="size-2 shrink-0 rounded-full"
                        style={{
                          backgroundColor: getTailwindStyle(
                            cls.color,
                            undefined,
                            true
                          ).canvasFill,
                        }}
                      />
                      {cls.name}
                    </button>
                  ))}
                  <button
                    type="button"
                    aria-pressed={activeClass === ALL_CLASSES}
                    onClick={() => onClassFilterChange(ALL_CLASSES)}
                    className={toggleClass(activeClass === ALL_CLASSES)}
                  >
                    {t('pitStops.classFilter.all')}
                  </button>
                </div>
              </div>
            )}

            {mode === 'stops' && (
              <div className="flex items-center gap-2">
                <span className={LABEL}>{t('pitStops.teamFilter.label')}</span>
                <select
                  aria-label={t('pitStops.teamFilter.ariaLabel')}
                  value={team ?? ''}
                  onChange={(event) =>
                    onTeamFilterChange(
                      event.target.value ? Number(event.target.value) : null
                    )
                  }
                  className="settings-field max-w-60"
                >
                  <option value="">{t('pitStops.teamFilter.all')}</option>
                  {teamOptions.map((summary) => (
                    <option key={summary.carIdx} value={summary.carIdx}>
                      #{summary.car?.carNumber} {summary.car?.teamName}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <span className="text-sm text-slate-400 tabular-nums">
              {t('pitStops.stopCount', { count: logRows.length })}
            </span>
          </div>

          <PitLaneNow rows={inPitLane} receivedAt={receivedAt} />

          <div className="flex-1 min-h-0 overflow-auto">
            {mode === 'stops' ? (
              <PitStopLog
                rows={logRows}
                followedCarIdx={followedCarIdx}
                receivedAt={receivedAt}
                showClass={showClass}
                replay={replay}
              />
            ) : (
              <PitTeamTable
                summaries={classSummaries}
                rows={classRows}
                followedCarIdx={followedCarIdx}
                receivedAt={receivedAt}
                showClass={showClass}
                replay={replay}
              />
            )}
          </div>
        </GantryPanel>
      </PitTimersPaused>
    );
  }
);
PitStopsView.displayName = 'PitStopsView';

/** The Gantry's Pit Stops tab. View choices are owned by the Gantry. */
export const GantryPitStops = memo((props: ViewState) => {
  const data = usePitStopData();
  const isReplayPlaying = Boolean(useTrackStateSelector(selectIsReplayPlaying));
  // Matches when the main process stops recording stops, or the sim's clock
  // stops under them.
  const isReplayFile = useReplayContextSnapshot().mode === 'replayFile';
  const timersPaused = isReplayFile || data.clockStopped === true;
  return (
    <PitStopsView
      {...props}
      data={data}
      isReplayPlaying={isReplayPlaying}
      timersPaused={timersPaused}
    />
  );
});
GantryPitStops.displayName = 'GantryPitStops';
