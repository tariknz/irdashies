import { useMemo } from 'react';
import {
  buildStrategyTimelineView,
  mismatchText,
  progressNotice,
} from '@irdashies/domain';
import type { StrategyTimelineConfig } from '@irdashies/types';
import { useStrategyTimelineData } from './hooks/useStrategyTimelineData';
import { StintRow } from './components/StintRow';
import { TimelineStrip } from './components/TimelineStrip';
import {
  StopsList,
  TimelineBanner,
  TimelineFrame,
  TimelineHeader,
  TimelineNotice,
} from './components/TimelineParts';

export type StrategyTimelineProps = Partial<StrategyTimelineConfig> & {
  embedded?: boolean;
};

export const StrategyTimeline = ({
  background,
  showElapsedTime = true,
  showStrip = true,
  showDoneStints = true,
  showStops = true,
}: StrategyTimelineProps) => {
  const { snapshot, planState, userId } = useStrategyTimelineData();

  const view = useMemo(
    () =>
      snapshot
        ? buildStrategyTimelineView(snapshot, planState, userId, {
            showElapsed: showElapsedTime,
            showDoneStints,
          })
        : null,
    [snapshot, planState, userId, showElapsedTime, showDoneStints]
  );

  const opacity = background?.opacity ?? 80;
  const notice = progressNotice(snapshot ?? undefined);
  if (notice || !snapshot || !view) {
    return (
      <TimelineFrame opacity={opacity}>
        <TimelineNotice
          title={notice?.title ?? 'Waiting for race plan data'}
          hint={notice?.hint ?? null}
        />
      </TimelineFrame>
    );
  }

  const mismatch = mismatchText(snapshot.mismatches);
  const title =
    snapshot.status === 'waiting'
      ? (view.header ?? 'Waiting for the green flag')
      : snapshot.status === 'finished'
        ? 'Race finished'
        : view.header;

  return (
    <TimelineFrame opacity={opacity}>
      {mismatch && <TimelineBanner text={mismatch} />}
      <TimelineHeader
        title={title}
        driftText={view.driftText}
        driftLevel={view.driftLevel}
      />
      {showStrip && (
        <TimelineStrip
          strip={view.strip}
          startLabel={view.stripStart}
          endLabel={view.stripEnd}
        />
      )}
      <div className="min-h-0 flex-1 overflow-y-auto">
        <table className="w-full border-collapse text-left text-xs">
          <thead className="sticky top-0 bg-slate-800 text-slate-400">
            <tr>
              <th className="px-1 text-right font-normal">#</th>
              <th className="px-1 font-normal">Driver</th>
              <th className="hidden px-1 font-normal @sm:table-cell">
                Planned
              </th>
              <th className="px-1 font-normal">Projected</th>
              <th className="hidden px-1 font-normal @2xs:table-cell">
                Status
              </th>
            </tr>
          </thead>
          <tbody>
            {view.rows.map((row) => (
              <StintRow
                key={row.number}
                number={row.number}
                driverName={row.driverName}
                mine={row.mine}
                status={row.status}
                plannedStart={row.plannedStart}
                projectedStart={row.projectedStart}
                rebuilt={row.rebuilt}
                clashLevel={row.clashLevel}
                clashText={row.clashText}
              />
            ))}
          </tbody>
        </table>
      </div>
      {showStops && <StopsList stops={view.stops} />}
    </TimelineFrame>
  );
};
