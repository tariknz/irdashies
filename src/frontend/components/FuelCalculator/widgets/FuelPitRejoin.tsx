import { memo } from 'react';
import type { FuelConfig } from '@irdashies/types';
import { usePitRejoin, type RejoinData } from './usePitRejoin';
type Options = Pick<
  FuelConfig,
  | 'rejoinPosition'
  | 'rejoinTraffic'
  | 'rejoinIdentity'
  | 'rejoinShowLoss'
  | 'rejoinWhen'
> & {
  labelSize?: number;
  valueSize?: number;
  compact?: boolean;
};

export const FuelPitRejoin = memo(function FuelPitRejoin(options: Options) {
  const data = usePitRejoin(options.rejoinTraffic);
  return <PitRejoinView {...options} {...data} />;
});

export function PitRejoinView({
  prediction,
  drivers,
  rejoinPosition = 'class',
  rejoinTraffic = 'class',
  rejoinIdentity = 'both',
  rejoinShowLoss = true,
  rejoinWhen,
  labelSize = 10,
  valueSize = 14,
  compact,
}: Options & RejoinData) {
  if (
    !prediction ||
    prediction.state === 'hidden' ||
    (rejoinWhen === 'needed' && !prediction.needed && !prediction.inStop)
  )
    return null;
  const positionRow = (label: string, before: number, after: number) => {
    const change = before - after;
    const delta =
      change === 0
        ? 'Hold'
        : change > 0
          ? 'Gain ' + change
          : 'Lose ' + Math.abs(change);
    return (
      <div
        className="grid grid-cols-[5.8em_minmax(0,1fr)_auto] items-baseline gap-x-2 leading-snug"
        style={{ fontSize: labelSize }}
      >
        <span className="font-semibold uppercase tracking-wide text-slate-300">
          {label}
        </span>
        <span
          className="whitespace-nowrap font-bold tabular-nums"
          style={{ fontSize: valueSize }}
        >
          <span className="text-slate-300">P{before} &rarr; </span>P{after}
        </span>
        <span
          className={`font-bold tabular-nums ${change < 0 ? 'text-amber-300' : change > 0 ? 'text-emerald-400' : 'text-slate-300'}`}
          style={{ fontSize: valueSize }}
        >
          {delta}
        </span>
      </div>
    );
  };
  const row = (
    idx: number | null,
    gap: number | null,
    side: 'Ahead of' | 'Behind'
  ) => {
    if (idx === null || gap === null) return null;
    const driver = drivers?.find((d) => d.CarIdx === idx);
    if (!driver) return null;
    const showNumber = rejoinIdentity !== 'name' || !driver.UserName;
    return (
      <div
        className="grid grid-cols-[5.8em_minmax(0,1fr)_auto] items-baseline gap-x-2 leading-snug"
        style={{ fontSize: labelSize }}
      >
        <span className="uppercase tracking-wide font-semibold text-slate-300">
          {side}
        </span>
        <span
          className="truncate font-semibold"
          style={{ fontSize: valueSize }}
        >
          {showNumber && (
            <span className="text-sky-300 tabular-nums">
              #{driver.CarNumber}
            </span>
          )}
          {rejoinIdentity !== 'number' &&
            (showNumber ? ' ' : '') + driver.UserName}
        </span>
        <span
          className="tabular-nums font-bold"
          style={{ fontSize: valueSize }}
        >
          {gap.toFixed(1)}s
        </span>
      </div>
    );
  };
  const { inStop, state, leaveNow } = prediction;
  const option = (p: NonNullable<typeof leaveNow>, label: string) => {
    // The car ahead of the ghost is the car the player rejoins BEHIND.
    const front = row(p.ahead, p.aheadGap, 'Behind');
    const rear = row(p.behind, p.behindGap, 'Ahead of');
    const warning =
      state === 'unreliable'
        ? 'Caution'
        : p.uncertain
          ? 'Close call'
          : state === 'calibrating' && p.loss !== null
            ? 'Estimate'
            : null;
    return (
      <section
        aria-label={leaveNow ? label : 'Predicted pit rejoin'}
        className={`border-t border-slate-600/40 ${compact ? 'py-1' : 'p-2'}`}
      >
        <div
          className="flex items-baseline justify-between gap-1 font-bold uppercase tracking-wide text-slate-300"
          style={{ fontSize: labelSize }}
        >
          <span>{label}</span>
          {warning && <span className="text-amber-300">{warning}</span>}
          {rejoinShowLoss && p.loss !== null && (
            <span
              className="text-white tabular-nums normal-case"
              style={{ fontSize: valueSize }}
            >
              {inStop ? Math.ceil(p.loss) : p.loss.toFixed(1)}s{' '}
              {inStop ? 'left' : 'loss'}
            </span>
          )}
        </div>
        {p.position &&
          (rejoinPosition === 'class' || rejoinPosition === 'both') &&
          positionRow('Class', p.position.classBefore, p.position.classAfter)}
        {p.position &&
          (rejoinPosition === 'overall' || rejoinPosition === 'both') &&
          positionRow(
            'Overall',
            p.position.overallBefore,
            p.position.overallAfter
          )}
        {front}
        {rear}
        {!front && !rear && (
          <div className="text-slate-400" style={{ fontSize: valueSize }}>
            {p.loss === null
              ? 'Learning pit time'
              : rejoinTraffic === 'class'
                ? 'No class rivals projected'
                : 'No traffic projected'}
          </div>
        )}
      </section>
    );
  };
  if (inStop && leaveNow)
    return (
      <>
        {option(leaveNow, 'Leave now')}
        {option(prediction, 'Finish repairs')}
      </>
    );
  return option(prediction, inStop ? 'Rejoining' : 'Pit now');
}
