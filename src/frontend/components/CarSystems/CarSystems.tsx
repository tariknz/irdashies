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
  carHasFixedBrakeBias,
  resolveCarSystemDefinition,
  type CarSystemAdjustment,
} from '@irdashies/types';
import { useT } from '@irdashies/i18n';
import { useAdjustmentFeedback } from './hooks/useAdjustmentFeedback';
import { useCarSystemsSettings } from './hooks/useCarSystemsSettings';
import { usePlayerCarPath } from './hooks/usePlayerCarPath';

/** Shown for a column the current car does not have. */
const BLANK = '--';

const formatValue = (adjustment: CarSystemAdjustment): string => {
  const value = adjustment.value.toFixed(adjustment.precision);
  return adjustment.unit ? `${value}${adjustment.unit}` : value;
};

const assistTextSize = (count: number, dense: boolean, compact: boolean) => {
  if (dense) return 'text-[11px]';
  if (count <= 4) return compact ? 'text-sm' : 'text-base';
  // Three rows share 46px (54px compact) after padding and gaps in the
  // default 70px frame. Labels are capped at 1em to fit the same budget.
  return compact
    ? 'text-[min(var(--text-sm),18px)]'
    : 'text-[min(var(--text-base),15px)]';
};

interface SystemColumnProps {
  label: string;
  chip: string;
  outline?: string;
  value: string;
  subdued: boolean;
  isCompact: boolean;
  wide: boolean;
  dense: boolean;
  layout: 'strip' | 'bias' | 'assist';
  direction?: 'up' | 'down';
  /** Says the direction to a screen reader. */
  directionText?: string;
  changeVersion?: number;
}

const SystemColumn = memo(
  ({
    label,
    chip,
    outline,
    value,
    subdued,
    isCompact,
    wide,
    dense,
    layout,
    direction,
    directionText,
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
    const reading = (
      <div
        className={`relative inline-flex shrink-0 items-center whitespace-nowrap font-bold leading-none tabular-nums ${tone} ${layout === 'assist' ? 'text-[min(1em,24cqw)]' : ''}`}
      >
        {value}
        {direction && (
          <>
            <DirectionIcon
              key={changeVersion}
              aria-hidden
              size={dense ? 8 : 10}
              weight="bold"
              className={`absolute left-full motion-safe:transition-[opacity,translate] motion-safe:duration-200 motion-safe:starting:opacity-0 ${direction === 'up' ? 'motion-safe:starting:translate-y-1' : 'motion-safe:starting:-translate-y-1'}`}
            />
            <span className="sr-only">{directionText}</span>
          </>
        )}
      </div>
    );

    if (strip) {
      // Size type against each cell, not the overlay window. The arrow is
      // outside the centred number, so it never nudges the reading sideways.
      const size = dense
        ? 'text-[min(14px,43cqw)]'
        : isCompact
          ? 'text-[min(var(--text-base),43cqw)]'
          : 'text-[min(1.35em,43cqw)]';
      const header = dense
        ? 'rounded-sm text-[min(10px,26cqw)] leading-[13px]'
        : 'rounded py-1 text-[min(var(--text-xs),15px,26cqw)] leading-[1.3]';
      // Inset rings keep the label and number at the same coordinates.
      const color = outline
        ? `${dense ? 'inset-ring-1' : 'inset-ring-2'} ${subdued ? 'inset-ring-slate-500/60 text-white/60' : outline}`
        : subdued
          ? 'bg-slate-600/60 text-white/60'
          : `${chip} saturate-85 brightness-95`;
      return (
        <div
          className={`@container flex min-w-0 flex-col items-center ${wide ? 'col-span-2 flex-[1_1_3rem]' : 'flex-1'} ${dense ? 'gap-px' : 'gap-1'}`}
        >
          <div
            className={`w-full truncate text-center font-bold ${header} ${color}`}
            title={label}
          >
            {label}
          </div>
          <div className={`flex justify-center ${size}`}>{reading}</div>
        </div>
      );
    }

    // Bias scales against the widget. Each assist scales against its own
    // track, excluding the space reserved for its direction arrow.
    const biasSize =
      isCompact || dense
        ? 'text-[min(var(--text-xl),9cqw)]'
        : 'text-[min(1.75rem,9cqw)]';
    const position = lead
      ? `shrink-0 flex-col items-start gap-1 pr-3 ${biasSize}`
      : `@container min-w-0 items-baseline justify-center overflow-hidden ${dense ? 'gap-0.5 pr-2' : 'gap-1 pr-2.5'}`;
    const labelSize = lead
      ? 'text-[min(var(--text-xs),1em,5cqw)]'
      : dense
        ? 'text-[min(10px,16cqw)]'
        : 'text-[min(var(--text-xs),1em,14cqw)]';
    return (
      <div className={`flex ${position}`}>
        <div
          className={`truncate font-semibold leading-none ${labelSize} ${subdued ? 'text-white/40' : 'text-white/75'}`}
          title={label}
        >
          {label}
        </div>
        {reading}
      </div>
    );
  }
);
SystemColumn.displayName = 'SystemColumn';

export const CarSystems = () => {
  const t = useT('widgets/carsystems');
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
    const fixedBrakeBias = carHasFixedBrakeBias(carPath);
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
            short: t(definition.shortKey),
            label: t(definition.labelKey),
            chip: definition.chip,
            outline: definition.outline,
            adjustment: byColumn.get(key),
          };
        })
        .filter(
          (column): column is NonNullable<typeof column> => column !== undefined
        )
        .filter(
          (column) =>
            settings?.showUnsupportedRows ||
            (column.adjustment !== undefined &&
              !(fixedBrakeBias && column.key === 'dcBrakeBias'))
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
    t,
  ]);

  if (!isVisible || columns.length === 0) return null;

  const focus = settings.layout === 'brakeBias';
  const bias = columns.find((column) => column.key === 'dcBrakeBias');
  const assists =
    focus && bias ? columns.filter((column) => column !== bias) : columns;
  // The default 70px window fits two short rows. Reserve two cells for
  // the percentage even when it's blank so a car change doesn't shift it.
  const dense = columns.length > 6;
  const assistTracks =
    assists.length <= 1 ? 1 : Math.max(2, Math.ceil(assists.length / 5));
  const half = Math.ceil((columns.length + (bias ? 1 : 0)) / 2);
  // A custom order can put the double-width bias across the row break.
  const tracks = columns[half - 1] === bias ? half + 1 : half;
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
        outline={settings.labelStyle === 'outline' ? column.outline : undefined}
        value={column.adjustment ? formatValue(column.adjustment) : BLANK}
        subdued={!column.adjustment || column.adjustment.isOff}
        isCompact={isCompact}
        dense={dense}
        wide={column === bias}
        layout={layout}
        direction={change?.direction}
        directionText={
          change &&
          t(change.direction === 'up' ? 'change.increased' : 'change.decreased')
        }
        changeVersion={change?.version}
      />
    );
  };

  return (
    <div
      className={`w-full rounded bg-slate-800/(--bg-opacity) text-white ${isCompact || dense ? 'p-1' : 'p-2'}`}
      style={{
        ['--bg-opacity' as string]: `${settings?.background?.opacity ?? 80}%`,
      }}
    >
      {focus ? (
        <div className="@container flex items-center gap-2">
          {bias && renderColumn(bias, 'bias')}
          <div
            className={`grid min-w-0 flex-1 ${assistTextSize(assists.length, dense, isCompact)} ${dense ? 'gap-x-1 gap-y-px' : 'gap-x-3 gap-y-1'}`}
            style={{
              gridTemplateColumns: `repeat(${assistTracks}, minmax(0, 1fr))`,
            }}
          >
            {assists.map((column) => renderColumn(column, 'assist'))}
          </div>
        </div>
      ) : (
        <div
          className={
            dense
              ? 'grid gap-0.5'
              : `flex w-full ${isCompact ? 'gap-1' : 'gap-2'}`
          }
          style={
            dense
              ? { gridTemplateColumns: `repeat(${tracks}, minmax(0, 1fr))` }
              : undefined
          }
        >
          {columns.map((column) => renderColumn(column, 'strip'))}
        </div>
      )}
    </div>
  );
};
