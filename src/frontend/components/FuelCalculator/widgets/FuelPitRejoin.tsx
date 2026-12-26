import { memo } from 'react';
import { Trans } from 'react-i18next';
import { useT } from '@irdashies/i18n';
import type { FuelConfig } from '@irdashies/types';
import { usePitRejoin, type RejoinData } from './usePitRejoin';

const positionStyle = { 1: <span className="text-slate-300" /> };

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
  const t = useT('widgets/fuel');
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
        ? t('pitRejoin.hold.short')
        : change > 0
          ? t('pitRejoin.gain.short', { change })
          : t('pitRejoin.lose.short', { change: Math.abs(change) });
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
          <Trans
            t={t}
            i18nKey="pitRejoin.position"
            values={{ before, after }}
            components={positionStyle}
          />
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
  const row = (idx: number | null, gap: number | null, side: string) => {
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
          {t('common:measure.seconds.short', { value: gap.toFixed(1) })}
        </span>
      </div>
    );
  };
  const { inStop, state, leaveNow } = prediction;
  const option = (p: NonNullable<typeof leaveNow>, label: string) => {
    // The car ahead of the ghost is the car the player rejoins BEHIND.
    const front = row(p.ahead, p.aheadGap, t('pitRejoin.behind.short'));
    const rear = row(p.behind, p.behindGap, t('pitRejoin.aheadOf.short'));
    const warning =
      state === 'unreliable'
        ? t('pitRejoin.caution.short')
        : p.uncertain
          ? t('pitRejoin.closeCall.short')
          : state === 'calibrating' && p.loss !== null
            ? t('pitRejoin.estimate.short')
            : null;
    return (
      <section
        aria-label={leaveNow ? label : t('pitRejoin.ariaLabel')}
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
              {inStop
                ? t('pitRejoin.remaining.short', { loss: Math.ceil(p.loss) })
                : t('pitRejoin.loss.short', { loss: p.loss.toFixed(1) })}
            </span>
          )}
        </div>
        {p.position &&
          (rejoinPosition === 'class' || rejoinPosition === 'both') &&
          positionRow(
            t('pitRejoin.class.short'),
            p.position.classBefore,
            p.position.classAfter
          )}
        {p.position &&
          (rejoinPosition === 'overall' || rejoinPosition === 'both') &&
          positionRow(
            t('pitRejoin.overall.short'),
            p.position.overallBefore,
            p.position.overallAfter
          )}
        {front}
        {rear}
        {!front && !rear && (
          <div className="text-slate-400" style={{ fontSize: valueSize }}>
            {p.loss === null
              ? t('pitRejoin.learning')
              : rejoinTraffic === 'class'
                ? t('pitRejoin.noClassRivals')
                : t('pitRejoin.noTraffic')}
          </div>
        )}
      </section>
    );
  };
  if (inStop && leaveNow)
    return (
      <>
        {option(leaveNow, t('pitRejoin.leaveNow.short'))}
        {option(prediction, t('pitRejoin.finishRepairs.short'))}
      </>
    );
  return option(
    prediction,
    inStop ? t('pitRejoin.rejoining.short') : t('pitRejoin.pitNow.short')
  );
}
