import { memo } from 'react';
import { useChannelSelector } from '@irdashies/context';
import { useT } from '@irdashies/i18n';
import {
  needsTyreHistory,
  type CompoundConfig,
  type TyreSet,
  type CarTyreHistory,
} from '@irdashies/types';
import { compoundShows } from '../../../../shared/Compound/compoundShows';
import { Compound } from '../../../../shared/Compound/Compound';

interface CompoundCellProps {
  tireCompound?: number;
  wheelCompounds?: number[];
  carId?: number;
  carIdx?: number;
  config?: CompoundConfig;
  compactMode?: string;
}

const NO_OBSERVED_STOPS: CarTyreHistory = { count: 0, all: [], changes: [] };

type DisplayedTyreHistory = Omit<CarTyreHistory, 'count'> & { count?: number };
type TyreDisplayProps = CompoundCellProps & { history?: DisplayedTyreHistory };

export const TyreDisplay = ({
  tireCompound,
  wheelCompounds,
  carId,
  config,
  history,
}: TyreDisplayProps) => {
  const t = useT('widgets/standings');
  const mode = config?.displayMode ?? 'stack';
  const marker =
    config?.iconStyle === 'original' ? undefined : config?.iconStyle;
  const pastMarker =
    mode === 'dots' ? 'dot' : mode === 'stack' && marker ? 'stack' : marker;
  const spacing =
    mode !== 'stack' ? 'mr-[0.18em]' : marker ? '-mr-[0.42em]' : '-mr-[0.62em]';
  const historyMode = config?.history;
  const showHistory = historyMode === 'all' || historyMode === 'changes';
  const prior = showHistory ? history?.[historyMode] : undefined;
  const count = history?.count;
  return (
    <div
      className={`flex items-center ${showHistory || config?.showPitCount ? 'justify-end' : 'justify-center'}`}
    >
      {prior && prior.length > 3 && (
        <span className="mr-[0.18em] text-[0.75em]">&hellip;</span>
      )}
      {prior?.slice(-3).map((set, i) => (
        <div
          key={i}
          className={`flex shrink-0 items-center text-[0.82em] ${spacing}`}
        >
          {typeof set === 'number' && set < 0 ? (
            <span title={t('common:compound.unknown')}>?</span>
          ) : (
            <Compound
              carId={carId}
              tireCompound={typeof set === 'number' ? set : set[0]}
              wheelCompounds={typeof set === 'number' ? undefined : set}
              marker={pastMarker}
              t={t}
            />
          )}
        </div>
      ))}
      {tireCompound !== undefined &&
      carId !== undefined &&
      compoundShows(tireCompound, wheelCompounds) ? (
        <Compound
          tireCompound={tireCompound}
          carId={carId}
          wheelCompounds={wheelCompounds}
          marker={marker}
          t={t}
        />
      ) : prior?.length ? (
        <span title={t('compound.currentUnknown')}>?</span>
      ) : null}
      {config?.showPitCount && (
        <span
          className="ml-[0.45em] min-w-[1.4em] rounded-[0.2em] bg-slate-600 px-[0.2em] text-center text-[0.75em] font-bold leading-[1.35] text-white tabular-nums"
          aria-label={
            count === undefined
              ? t('pitCount.unavailable')
              : t('pitCount.observed', { count })
          }
          title={
            count === undefined
              ? t('pitCount.unavailable')
              : t('pitCount.description')
          }
        >
          {count ?? '\u2014'}
        </span>
      )}
    </div>
  );
};

function sameSets(a: readonly TyreSet[], b: readonly TyreSet[]) {
  return (
    a.length === b.length &&
    a.every((set, index) => {
      const other = b[index];
      return (
        set === other ||
        (typeof set !== 'number' &&
          typeof other !== 'number' &&
          set.every((v, i) => v === other[i]))
      );
    })
  );
}

export const CompoundCell = memo(
  ({ carIdx, compactMode, ...props }: CompoundCellProps) => {
    const history = useChannelSelector(
      'tyre-history.snapshot',
      (snapshot): DisplayedTyreHistory | undefined => {
        if (!snapshot || carIdx === undefined) return;
        const history = snapshot.cars[carIdx] ?? NO_OBSERVED_STOPS;
        return snapshot.countsAvailable
          ? history
          : { ...history, count: undefined };
      },
      {
        enabled: carIdx !== undefined && needsTyreHistory(props.config),
        equality: (a, b) =>
          a === b ||
          (!!a &&
            !!b &&
            a.count === b.count &&
            sameSets(a.all, b.all) &&
            sameSets(a.changes, b.changes)),
      }
    );
    const pxClass =
      compactMode === 'ultra'
        ? ''
        : compactMode === 'compact'
          ? 'px-1'
          : 'px-2';
    return (
      <td
        data-column="compound"
        className={`w-auto whitespace-nowrap text-center ${pxClass}`}
      >
        <TyreDisplay {...props} history={history} />
      </td>
    );
  }
);

CompoundCell.displayName = 'CompoundCell';
