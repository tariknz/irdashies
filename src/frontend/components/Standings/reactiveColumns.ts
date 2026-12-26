import { useMemo } from 'react';
import { useChannelSelector } from '@irdashies/context';
import type { Gap } from '@irdashies/domain';
import {
  normalizeReactiveColumns,
  type CompoundConfig,
  type LmuFinishState,
} from '@irdashies/types';
import { formatDeltaValue } from './components/DriverInfoRow/cells/DeltaCell';
import { compoundShows } from '../shared/Compound/compoundShows';
import {
  hasPitStatus,
  pitColumnShowsDnf,
} from './components/DriverInfoRow/cells/pitStatus';

/**
 * Reactive columns for Standings and Relative. A reactive column keeps its
 * place in the display order but stays hidden until at least one driver has
 * something to show in it. While any column is reactive the widget sizes to
 * its content, so a column that appears widens the widget instead of
 * squeezing the driver names.
 */

/** The row fields the checks read; Standings and Relative rows have them. */
export interface ReactiveRow {
  carIdx: number;
  onPitRoad?: boolean;
  carTrackSurface?: number;
  prevCarTrackSurface?: number;
  lastPitLap?: number;
  lastLap?: number;
  currentSessionType?: string;
  dnf?: boolean;
  finishState?: LmuFinishState;
  pitRequested?: boolean;
  positionChange?: number;
  iratingChange?: number;
  delta?: number | Gap;
  gap?: number | Gap;
  interval?: number | Gap;
  fastestTime?: number;
  lastTime?: number;
  tireCompound?: number;
  wheelCompounds?: readonly number[];
  lapTimeDeltas?: readonly number[];
}

export interface ReactiveConfig {
  /** Column ids that are reactive. None unless the user turns some on. */
  reactiveColumns?: readonly string[];
  compound?: CompoundConfig;
  displayOrder?: string[];
  driverName?: { enabled?: boolean; showStatusBadges?: boolean };
  lapTimeDeltas?: { enabled: boolean; numLaps: number };
}

export interface ReactiveContext {
  config: ReactiveConfig;
  pitExitAfterSF?: boolean;
  tyreHistoryVisible?: boolean;
  /** A row's lap deltas, where they are not on the row itself (Relative). */
  lapTimeDeltas?: (row: ReactiveRow) => readonly number[] | undefined;
}

type Check = (row: ReactiveRow, context: ReactiveContext) => boolean;

const hasTime = (value: number | undefined) =>
  value !== undefined && Number.isFinite(value) && value > 0;

/** Number of lap deltas a row has, counted from the first. */
const lapDeltaCount = (row: ReactiveRow, context: ReactiveContext) => {
  const deltas = context.lapTimeDeltas?.(row) ?? row.lapTimeDeltas ?? [];
  let count = 0;
  while (count < deltas.length && Number.isFinite(deltas[count])) count++;
  return count;
};

/**
 * Columns that can be reactive, and how to tell a row shows something there.
 * Each check matches what its cell draws, so a column never hides a value.
 */
export const REACTIVE_COLUMNS: Record<string, Check> = {
  pitStatus: (row, { config, pitExitAfterSF }) =>
    hasPitStatus({
      ...row,
      dnf: pitColumnShowsDnf({
        dnf: row.dnf,
        finishState: row.finishState,
        displayOrder: config.displayOrder,
        driverName: config.driverName,
      }),
      pitExitAfterSF,
    }),
  positionChange: (row) =>
    row.positionChange !== undefined && row.positionChange !== 0,
  iratingChange: (row) => row.iratingChange !== undefined,
  delta: (row) => formatDeltaValue(row.delta, 3) !== undefined,
  gap: (row) => formatDeltaValue(row.gap, 3) !== undefined,
  interval: (row) => formatDeltaValue(row.interval, 3) !== undefined,
  fastestTime: (row) => hasTime(row.fastestTime),
  lastTime: (row) => hasTime(row.lastTime),
  compound: (row, { config, tyreHistoryVisible }) =>
    !!config.compound?.showPitCount ||
    !!tyreHistoryVisible ||
    compoundShows(row.tireCompound, row.wheelCompounds),
  lapTimeDeltas: (row, context) => lapDeltaCount(row, context) > 0,
};

const columnOf = (config: object, id: string) =>
  (config as Record<string, { enabled?: boolean } | undefined>)[id];

/**
 * The reactive columns that are switched on. A column left in the reactive
 * list but switched off has no say, so it cannot keep the widget sized to its
 * content.
 */
export const activeReactiveColumns = (
  config: ReactiveConfig | undefined
): string[] =>
  config
    ? normalizeReactiveColumns(config.reactiveColumns).filter(
        (id) =>
          Object.hasOwn(REACTIVE_COLUMNS, id) && !!columnOf(config, id)?.enabled
      )
    : [];

/**
 * Which active reactive columns are hidden, and how many lap deltas show, as
 * a string: it changes only when a column appears or hides, so it can key a
 * memo and the rows do not re-render on every telemetry update.
 */
export const reactiveVisibilityKey = (
  active: readonly string[],
  rows: readonly ReactiveRow[],
  context: ReactiveContext
): string => {
  const hidden = active.filter(
    (id) =>
      id !== 'lapTimeDeltas' &&
      !rows.some((row) => REACTIVE_COLUMNS[id](row, context))
  );
  const laps = active.includes('lapTimeDeltas')
    ? Math.min(
        context.config.lapTimeDeltas?.numLaps ?? 0,
        rows.reduce((max, row) => Math.max(max, lapDeltaCount(row, context)), 0)
      )
    : '';
  return `${hidden.join(',')}|${laps}`;
};

/** The config with hidden columns switched off, from a visibility key. */
export const applyReactiveVisibility = <T extends ReactiveConfig>(
  config: T,
  key: string
): T => {
  const [hiddenList, laps] = key.split('|');
  const next = { ...config } as Record<string, unknown>;
  for (const id of hiddenList ? hiddenList.split(',') : []) {
    next[id] = { ...columnOf(config, id), enabled: false };
  }
  if (laps !== '' && config.lapTimeDeltas) {
    const shown = Number(laps);
    next.lapTimeDeltas = {
      ...config.lapTimeDeltas,
      enabled: shown > 0,
      numLaps: Math.max(1, shown),
    };
  }
  return next as T;
};

/**
 * The settings to draw a Standings or Relative widget with. With no active
 * reactive column it returns `config` itself and never reads the rows, so a
 * widget without reactive columns does no extra work.
 *
 * `fitContent` is true while a reactive column is active: the widget then
 * sizes to its content.
 */
export const useReactiveColumns = <T extends ReactiveConfig>(
  config: T | undefined,
  rows: () => readonly ReactiveRow[],
  context: Omit<ReactiveContext, 'config'>
): { settings: T | undefined; fitContent: boolean } => {
  const active = useMemo(() => activeReactiveColumns(config), [config]);
  const mode = config?.compound?.history;
  const hasHistoryMode = mode === 'all' || mode === 'changes';
  // Select only whether a displayed car can fill a currently reactive column.
  const tyreHistoryVisible = useChannelSelector(
    'tyre-history.snapshot',
    (history) =>
      !!history &&
      hasHistoryMode &&
      rows().some(
        ({ carIdx }) => (history.cars[carIdx]?.[mode].length ?? 0) > 0
      ),
    { enabled: hasHistoryMode && active.includes('compound'), rateHz: 2 }
  );
  const key =
    config && active.length > 0
      ? reactiveVisibilityKey(active, rows(), {
          ...context,
          config,
          tyreHistoryVisible,
        })
      : '';
  const settings = useMemo(
    () => (config && key ? applyReactiveVisibility(config, key) : config),
    [config, key]
  );
  return { settings, fitContent: active.length > 0 };
};
