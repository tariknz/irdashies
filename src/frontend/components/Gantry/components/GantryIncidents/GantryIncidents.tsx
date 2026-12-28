import { memo, useId, useMemo } from 'react';
import { Check } from '@phosphor-icons/react';
import {
  IncidentType,
  resolveSessionFilter,
  type IncidentSessionFilter,
} from '@irdashies/types';
import {
  useRaceControlStore,
  useReplayContextSnapshot,
  useTrackStateSelector,
} from '@irdashies/context';
import {
  buildDriverFilterOptions,
  buildIncidentFeedRows,
  buildSessionFilterOptions,
  type IncidentSessionInfo,
} from '@irdashies/domain';
import type { TrackStateSnapshot } from '@irdashies/types';
import { useT } from '@irdashies/i18n';
import { IncidentRow } from './IncidentRow';
import { SessionSeparatorRow } from './SessionSeparatorRow';
import { GantryPanel } from '../GantryPanel/GantryPanel';
import { Tooltip } from '../Tooltip/Tooltip';
import { useGantrySessionData } from '../../hooks/useGantrySessionData';
import { useIncidentFeed } from './useIncidentFeed';

const NO_SESSIONS: readonly IncidentSessionInfo[] = [];

const selectIsReplayPlaying = (snapshot: TrackStateSnapshot) =>
  snapshot.isReplayPlaying;

const parseSessionFilter = (value: string): IncidentSessionFilter =>
  value === 'all' || value === 'current' ? value : Number(value);

/** `label` and `description` are translation keys. */
const CHIP_STYLES: Record<
  IncidentType,
  { label: string; dotOn: string; dotOff: string; description: string }
> = {
  [IncidentType.Crash]: {
    label: 'incidents.type.crash.label',
    dotOn: 'border-red-400 bg-red-400',
    dotOff: 'border-red-400',
    description: 'incidents.type.crash.description',
  },
  [IncidentType.OffTrack]: {
    label: 'incidents.type.offTrack.label',
    dotOn: 'border-yellow-400 bg-yellow-400',
    dotOff: 'border-yellow-400',
    description: 'incidents.type.offTrack.description',
  },
  [IncidentType.Slowdown]: {
    label: 'incidents.type.slowdown.label',
    dotOn: 'border-orange-400 bg-orange-400',
    dotOff: 'border-orange-400',
    description: 'incidents.type.slowdown.description',
  },
  [IncidentType.PitEntry]: {
    label: 'incidents.type.pitEntry.label',
    dotOn: 'border-blue-400 bg-blue-400',
    dotOff: 'border-blue-400',
    description: 'incidents.type.pitEntry.description',
  },
  [IncidentType.BlackFlag]: {
    label: 'incidents.type.blackFlag.label',
    dotOn: 'border-slate-300 bg-slate-300',
    dotOff: 'border-slate-300',
    description: 'incidents.type.blackFlag.description',
  },
};

const CHIP_ORDER: IncidentType[] = [
  IncidentType.Crash,
  IncidentType.OffTrack,
  IncidentType.Slowdown,
  IncidentType.PitEntry,
  IncidentType.BlackFlag,
];

export const GantryIncidents = memo(() => {
  const t = useT('widgets/gantry');
  const activeTypeFilters = useRaceControlStore((s) => s.activeTypeFilters);
  const toggleTypeFilter = useRaceControlStore((s) => s.toggleTypeFilter);
  const driverFilter = useRaceControlStore((s) => s.driverFilter);
  const setDriverFilter = useRaceControlStore((s) => s.setDriverFilter);
  const sessionFilter = useRaceControlStore((s) => s.sessionFilter);
  const setSessionFilter = useRaceControlStore((s) => s.setSessionFilter);
  const isReplayPlaying = Boolean(useTrackStateSelector(selectIsReplayPlaying));
  const showEmptySessions = useReplayContextSnapshot().mode === 'replayFile';
  const sessions = useGantrySessionData().sessions ?? NO_SESSIONS;
  const { allIncidents, currentSessionNum, incidents } = useIncidentFeed();

  const selectedSessionNum = resolveSessionFilter(
    sessionFilter,
    currentSessionNum
  );

  const rows = useMemo(
    () =>
      buildIncidentFeedRows(
        incidents,
        sessions,
        // A past session picked on its own has no live group to show.
        selectedSessionNum === null || selectedSessionNum === currentSessionNum
          ? currentSessionNum
          : null,
        t,
        showEmptySessions && selectedSessionNum === null
      ),
    [
      incidents,
      sessions,
      selectedSessionNum,
      currentSessionNum,
      t,
      showEmptySessions,
    ]
  );

  const pickedSessionNum =
    typeof sessionFilter === 'number' ? sessionFilter : null;
  const sessionOptions = useMemo(
    () =>
      buildSessionFilterOptions(
        allIncidents,
        sessions,
        pickedSessionNum,
        t,
        showEmptySessions
      ),
    [allIncidents, sessions, pickedSessionNum, t, showEmptySessions]
  );

  const driverOptions = useMemo(
    () =>
      buildDriverFilterOptions(allIncidents, selectedSessionNum, driverFilter),
    [allIncidents, selectedSessionNum, driverFilter]
  );
  const sessionId = useId();
  const driverId = useId();

  return (
    <GantryPanel
      title={t('incidents.title')}
      aside={
        <span className="text-sm text-slate-400 tabular-nums">
          {t('incidents.shownCount', { shown: incidents.length })}
        </span>
      }
    >
      <div
        role="group"
        aria-label={t('incidents.types.ariaLabel')}
        className="flex flex-shrink-0 flex-wrap gap-1.5 px-4 pb-2"
      >
        {CHIP_ORDER.map((type) => {
          const style = CHIP_STYLES[type];
          const isActive = activeTypeFilters.has(type);
          return (
            <Tooltip
              key={type}
              placement="bottom"
              content={t(
                isActive
                  ? 'incidents.type.hide.tooltip'
                  : 'incidents.type.show.tooltip',
                { description: t(style.description) }
              )}
            >
              <button
                type="button"
                aria-pressed={isActive}
                onClick={() => toggleTypeFilter(type)}
                className={[
                  'inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-sm transition-colors',
                  isActive
                    ? 'border-settings-boundary bg-settings-control text-slate-200'
                    : 'border-settings-hover bg-transparent text-slate-400 hover:bg-settings-hover',
                ].join(' ')}
              >
                <span
                  aria-hidden="true"
                  className={[
                    'size-2 rounded-full border-[1.5px]',
                    isActive ? style.dotOn : style.dotOff,
                  ].join(' ')}
                />
                {t(style.label)}
                {isActive && (
                  <Check
                    aria-hidden="true"
                    size={12}
                    className="text-slate-300"
                  />
                )}
              </button>
            </Tooltip>
          );
        })}
      </div>

      <div className="grid flex-shrink-0 grid-cols-[auto_minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 border-b border-slate-700 px-4 pb-3">
        <label htmlFor={sessionId} className="text-sm text-slate-400">
          {t('incidents.sessionFilter.label')}
        </label>
        <Tooltip
          placement="bottom"
          content={t('incidents.sessionFilter.tooltip')}
        >
          <select
            id={sessionId}
            aria-label={t('incidents.sessionFilter.ariaLabel')}
            value={String(sessionFilter)}
            onChange={(e) =>
              setSessionFilter(parseSessionFilter(e.target.value))
            }
            className="settings-field"
          >
            <option value="all">{t('incidents.sessionFilter.all')}</option>
            <option value="current">
              {t('incidents.sessionFilter.current')}
            </option>
            {sessionOptions.map(({ sessionNum, label, count }) => (
              <option key={sessionNum} value={sessionNum}>
                {label} ({count})
              </option>
            ))}
          </select>
        </Tooltip>
        <label htmlFor={driverId} className="text-sm text-slate-400">
          {t('incidents.driverFilter.label')}
        </label>
        <Tooltip
          placement="bottom"
          content={t('incidents.driverFilter.tooltip')}
        >
          <select
            id={driverId}
            aria-label={t('incidents.driverFilter.ariaLabel')}
            value={driverFilter ?? ''}
            onChange={(e) =>
              setDriverFilter(
                e.target.value === '' ? null : Number(e.target.value)
              )
            }
            className="settings-field"
          >
            <option value="">{t('incidents.driverFilter.all')}</option>
            {driverOptions.map(({ carIdx, driverName }) => (
              <option key={carIdx} value={carIdx}>
                {driverName}
              </option>
            ))}
          </select>
        </Tooltip>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {rows.length === 0 ? (
          <div className="flex h-full items-center justify-center text-sm text-slate-400">
            {t('incidents.empty')}
          </div>
        ) : (
          rows.map((row) =>
            row.kind === 'session' ? (
              <SessionSeparatorRow
                key={`session-${row.sessionNum}`}
                label={row.label}
                count={row.count}
                isCurrent={row.isCurrent}
                isReplay={isReplayPlaying}
              />
            ) : (
              <IncidentRow
                key={row.incident.id}
                incident={row.incident}
                isReplayPlaying={isReplayPlaying}
              />
            )
          )
        )}
      </div>
    </GantryPanel>
  );
});
GantryIncidents.displayName = 'GantryIncidents';
