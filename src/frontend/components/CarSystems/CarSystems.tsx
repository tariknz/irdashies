import { memo, useMemo } from 'react';
import { ArrowDownIcon, ArrowUpIcon } from '@phosphor-icons/react';
import {
  useCarSystemsSnapshot,
  useDrivingState,
  useSessionVisibility,
  useSessionStore,
  useGeneralSettings,
} from '@irdashies/context';
import {
  CAR_SYSTEM_ADJUSTMENTS,
  resolveCarSystemDefinition,
  type CarSystemAdjustment,
} from '@irdashies/types';
import { useAdjustmentFeedback } from './hooks/useAdjustmentFeedback';
import { useCarSystemsSettings } from './hooks/useCarSystemsSettings';
import { usePlayerCarPath } from './hooks/usePlayerCarPath';

/** Shown for a column the current car does not have. */
const BLANK = '--';

const formatValue = (adjustment: CarSystemAdjustment): string => {
  const value = adjustment.value.toFixed(adjustment.precision);
  return adjustment.unit ? `${value}${adjustment.unit}` : value;
};

interface SystemColumnProps {
  label: string;
  chip: string;
  value: string;
  subdued: boolean;
  isCompact: boolean;
  layout: 'strip' | 'bias' | 'assist';
  direction?: 'up' | 'down';
  changeVersion?: number;
}

const SystemColumn = memo(
  ({
    label,
    chip,
    value,
    subdued,
    isCompact,
    layout,
    direction,
    changeVersion,
  }: SystemColumnProps) => {
    const strip = layout === 'strip';
    const lead = layout === 'bias';
    const DirectionIcon = direction === 'down' ? ArrowDownIcon : ArrowUpIcon;
    const tone =
      direction === 'up'
        ? 'text-green-300'
        : direction === 'down'
          ? 'text-red-300'
          : subdued
            ? 'text-white/40'
            : 'text-white';
    const size = lead
      ? isCompact
        ? 'text-xl'
        : 'text-[1.75rem]'
      : isCompact
        ? 'text-sm'
        : 'text-base';

    return (
      <div
        className={
          strip
            ? 'flex min-w-0 flex-auto flex-col items-center gap-0.5'
            : lead
              ? 'flex min-w-0 flex-col items-start gap-1'
              : 'flex min-w-0 items-baseline justify-between gap-1'
        }
      >
        <div
          className={
            strip
              ? `w-full truncate rounded px-1 py-1 text-center text-xs font-bold ${subdued ? 'bg-slate-600/60 text-white/60' : chip}`
              : `truncate text-xs font-semibold leading-none ${subdued ? 'text-white/40' : 'text-white/75'}`
          }
          title={label}
        >
          {label}
        </div>
        <div
          className={`inline-flex shrink-0 items-baseline gap-0.5 whitespace-nowrap font-bold leading-none tabular-nums ${strip ? (isCompact ? 'text-base' : 'py-0.5 text-[1.35em]') : size} ${tone}`}
        >
          {value}
          <span className="relative inline-flex w-2.5 self-center">
            {direction && (
              <DirectionIcon
                key={changeVersion}
                aria-hidden
                size={10}
                weight="bold"
                className={`motion-safe:transition-[opacity,translate] motion-safe:duration-200 motion-safe:starting:opacity-0 ${direction === 'up' ? 'motion-safe:starting:translate-y-1' : 'motion-safe:starting:-translate-y-1'}`}
              />
            )}
          </span>
          {direction && (
            <span className="sr-only">
              {direction === 'up' ? 'Increased' : 'Decreased'}
            </span>
          )}
        </div>
      </div>
    );
  }
);
SystemColumn.displayName = 'SystemColumn';

export const CarSystems = () => {
  const settings = useCarSystemsSettings();
  const generalSettings = useGeneralSettings();
  const snapshot = useCarSystemsSnapshot();
  const carPath = usePlayerCarPath();
  const { isDriving } = useDrivingState();
  const isSessionVisible = useSessionVisibility(settings?.sessionVisibility);
  const eventId = useSessionStore(
    (state) => state.session?.WeekendInfo?.SubSessionID
  );
  const isVisible =
    isSessionVisible && (!settings?.showOnlyWhenOnTrack || isDriving);
  const feedback = useAdjustmentFeedback(
    isVisible ? snapshot : undefined,
    carPath,
    eventId
  );

  const isCompact =
    generalSettings?.compactMode === 'compact' ||
    generalSettings?.compactMode === 'ultra';

  // One column per telemetry key. No key folds into another: dcPeakBrakeBias
  // used to be folded into brake bias on the theory that the two never
  // coexisted, and the W13 publishes both - a live 52% bias and a migration
  // dial reading 3 - so the fold overwrote the real bias with the migration
  // setting and showed it as a percentage.
  const byColumn = useMemo(() => {
    const map = new Map<string, CarSystemAdjustment>();
    for (const adjustment of snapshot?.adjustments ?? []) {
      map.set(adjustment.key, adjustment);
    }
    return map;
  }, [snapshot?.adjustments]);

  const columns = useMemo(() => {
    const configured = settings?.rows ?? [];
    return (
      configured
        .map((key) => {
          const catalogue = CAR_SYSTEM_ADJUSTMENTS.find((d) => d.key === key);
          if (!catalogue) return undefined;
          // Renamed per car where the car wires that channel to a different
          // control. The key is unchanged, so the saved row selection and the
          // snapshot both still match on it.
          const definition = resolveCarSystemDefinition(catalogue, carPath);
          return {
            key,
            short: definition.short,
            label: definition.label,
            chip: definition.chip,
            adjustment: byColumn.get(key),
          };
        })
        .filter(
          (column): column is NonNullable<typeof column> => column !== undefined
        )
        .filter(
          (column) =>
            settings?.showUnsupportedRows || column.adjustment !== undefined
        )
        // A system the driver switched off is hidden separately from one the car
        // never had: the GR86 shows a blank TC2 because it has no second traction
        // control at all, while a GT3 car shows a greyed 0 because the driver
        // turned its traction control off. Someone who wants a strip of live
        // readings only wants both gone, but they are different facts.
        .filter(
          (column) => settings?.showOffRows || column.adjustment?.isOff !== true
        )
    );
  }, [
    settings?.rows,
    settings?.showUnsupportedRows,
    settings?.showOffRows,
    byColumn,
    carPath,
  ]);

  if (!isVisible || columns.length === 0) return null;

  const [first, ...otherColumns] = columns;
  const biasFirst =
    first.key === 'dcBrakeBias' &&
    first.adjustment &&
    columns.length >= 2 &&
    columns.length <= 5;
  const renderColumn = (
    column: (typeof columns)[number],
    layout: SystemColumnProps['layout']
  ) => {
    const change = feedback.get(column.key);
    return (
      <SystemColumn
        key={column.key}
        label={layout === 'bias' ? column.label : column.short}
        chip={column.chip}
        value={column.adjustment ? formatValue(column.adjustment) : BLANK}
        subdued={!column.adjustment || column.adjustment.isOff}
        isCompact={isCompact}
        layout={layout}
        direction={change?.direction}
        changeVersion={change?.version}
      />
    );
  };

  return (
    <div
      className={`w-full rounded bg-slate-800/(--bg-opacity) text-white ${isCompact ? 'p-1' : 'p-2'}`}
      style={{
        ['--bg-opacity' as string]: `${settings?.background?.opacity ?? 80}%`,
      }}
    >
      {biasFirst ? (
        <div className="grid grid-cols-[minmax(min-content,2fr)_minmax(0,3fr)] items-center gap-2">
          {renderColumn(first, 'bias')}
          <div className="grid min-w-0 grid-cols-2 gap-x-2 gap-y-1">
            {otherColumns.map((column) => renderColumn(column, 'assist'))}
          </div>
        </div>
      ) : (
        <div className={`flex w-full ${isCompact ? 'gap-1' : 'gap-2'}`}>
          {columns.map((column) => renderColumn(column, 'strip'))}
        </div>
      )}
    </div>
  );
};
