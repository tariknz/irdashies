import { Fragment, memo, type ReactNode } from 'react';
import {
  useWeekendInfoNumCarClasses,
  useGeneralSettings,
  useDrivingState,
  useActiveSimulator,
} from '@irdashies/context';
import { useWidgetVisibility } from '@irdashies/domain/widgetPresentation/useWidgetVisibility';
import {
  simulatorHasDriverRatings,
  type GeneralSettingsType,
  type LmuDriverRating,
} from '@irdashies/types';
import { useCarBehind } from './hooks/useCarBehind';
import { useFasterCarsSettings } from './hooks/useFasterCarsSettings';
import { getTailwindStyle } from '@irdashies/utils/colors';
import {
  RatingBadgeView,
  type RatingBadgeProps,
} from '../shared/DriverRatingBadge/RatingBadge';
import { useT } from '@irdashies/i18n';
import { formatClassLabel } from './formatClassLabel';
import {
  normalizeFasterCarsDisplayOrder,
  type FasterCarsDisplayItem,
} from './displayOrder';

export interface FasterCarsFromBehindProps {
  carIdx?: number;
  name?: string;
  license?: string;
  rating?: number;
  lmuRating?: LmuDriverRating;
  isAI?: boolean;
  hasDriverRatings?: boolean;
  distance?: number;
  percent?: number;
  classColor?: number;
  className?: string;
  classPosition?: number;
  isMultiClass?: boolean;
  isClosest?: boolean;
}

const CARD_DENSITY = {
  off: {
    spacing: 'gap-1',
    row: 'h-[33px] gap-2.5 text-base',
    padStart: 'pl-2.5',
    padEnd: 'pr-2.5',
    classBlock: 'w-[38px] gap-px leading-3',
    countdown: 'text-[19px]',
    bar: 'h-[3px]',
  },
  compact: {
    spacing: 'gap-[3px]',
    row: 'h-7 gap-2 text-md',
    padStart: 'pl-2',
    padEnd: 'pr-2',
    classBlock: 'w-9 gap-0 leading-3',
    countdown: 'text-[17px]',
    bar: 'h-0.5',
  },
  ultra: {
    spacing: 'gap-0.5',
    row: 'h-6 gap-1.5 text-sm',
    padStart: 'pl-1.5',
    padEnd: 'pr-1.5',
    classBlock: 'w-[34px] gap-0 leading-[11px]',
    countdown: 'text-base',
    bar: 'h-0.5',
  },
} satisfies Record<NonNullable<GeneralSettingsType['compactMode']>, unknown>;

export const FasterCarsFromBehind = () => {
  const t = useT('widgets/fastercarsfrombehind');
  const numCarClasses = useWeekendInfoNumCarClasses();
  const isMultiClass = (numCarClasses ?? 0) > 1;
  const settings = useFasterCarsSettings();
  const density = CARD_DENSITY[useGeneralSettings()?.compactMode ?? 'off'];
  const carsBehind = useCarBehind({
    distanceThreshold: settings?.distanceThreshold,
  });
  const { isDriving } = useDrivingState();
  const simulator = useActiveSimulator();
  const hasDriverRatings = simulatorHasDriverRatings(simulator);
  const visible = useWidgetVisibility(
    settings?.sessionVisibility,
    !settings?.showOnlyWhenOnTrack || isDriving
  );

  if (!visible) return <></>;

  if (carsBehind.length === 0) return null;

  // Apply alignment based on alignDriverBoxes setting
  const containerAlignment =
    settings.alignDriverBoxes === 'Bottom' ? 'justify-end' : 'justify-start';

  // Apply ordering based on closestDriverBox setting
  const orderedCars =
    settings.closestDriverBox === 'Reverse'
      ? [...carsBehind].reverse()
      : carsBehind;

  return (
    <div
      role="list"
      aria-label={t('ariaLabel')}
      className={`flex h-full flex-col ${density.spacing} ${containerAlignment}`}
    >
      {orderedCars.map((car) => (
        <FasterCarsFromBehindDisplay
          key={car.carIdx}
          {...car}
          hasDriverRatings={hasDriverRatings}
          isMultiClass={isMultiClass}
          isClosest={car.carIdx === carsBehind[0]?.carIdx}
        />
      ))}
    </div>
  );
};

export const FasterCarsFromBehindDisplay = memo(
  ({
    name,
    license,
    rating,
    lmuRating,
    isAI,
    hasDriverRatings,
    distance,
    percent,
    classColor,
    className,
    classPosition,
    isMultiClass = false,
    isClosest = false,
  }: FasterCarsFromBehindProps) => {
    const t = useT('widgets/fastercarsfrombehind');
    const settings = useFasterCarsSettings();
    const density = CARD_DENSITY[useGeneralSettings()?.compactMode ?? 'off'];

    if (!name) {
      return null;
    }

    const validDistance =
      typeof distance === 'number' && Number.isFinite(distance);
    const urgent = validDistance && Math.abs(distance) < 0.5;
    const proximity = Number.isFinite(percent)
      ? Math.max(0, Math.min(100, percent ?? 0))
      : 0;
    const classStyle = getTailwindStyle(classColor, undefined, isMultiClass);
    const classLabel = className?.trim() || '—';
    const position =
      typeof classPosition === 'number' &&
      Number.isInteger(classPosition) &&
      classPosition > 0
        ? classPosition
        : undefined;
    const fullRowBar = settings?.progressBarPosition === 'fullRow';
    const barFill = (
      <div
        className={`h-full w-full origin-left transition-[transform,background-color] duration-200 ease-linear motion-reduce:transition-none ${
          fullRowBar
            ? urgent
              ? 'bg-red-300/30'
              : 'bg-[#edbf68]/25'
            : urgent
              ? 'bg-red-300'
              : 'bg-[#edbf68]'
        }`}
        style={{ transform: `scaleX(${proximity / 100})` }}
      />
    );
    const classText = classLabel === '—' ? t('class.unavailable') : classLabel;
    const positionText =
      position === undefined
        ? t('row.classPositionUnavailable')
        : t('row.classPosition', { position });
    const classDescription = settings?.showClassPosition
      ? `${classText}, ${positionText}`
      : classText;

    name = settings?.removeNumbersFromName ? name.replace(/\d/g, '') : name;

    const order = normalizeFasterCarsDisplayOrder(settings?.displayOrder);
    const shownColumns: Record<FasterCarsDisplayItem, boolean> = {
      class: !!settings?.showClass,
      driverName: true,
      badge: true,
      distance: !!settings?.showDistance,
      position: !!settings?.showPosition,
    };
    const shown = order.filter((item) => shownColumns[item]);
    const visible = shown.filter(
      (item) =>
        (item !== 'driverName' || settings?.showName) &&
        (item !== 'badge' || settings?.showBadge)
    );

    const nameItem = settings?.showName && (
      <div
        key="driverName"
        className="min-w-0 flex-1 truncate font-medium"
        title={name}
      >
        {name}
      </div>
    );

    const badgeItem = settings?.showBadge && (
      <div key="badge" className="flex shrink-0 items-center empty:hidden">
        <RatingBadgeView
          t={t}
          license={license}
          rating={rating}
          lmuRating={lmuRating}
          badgeFormat={settings.badgeFormat as RatingBadgeProps['badgeFormat']}
          hasDriverRatings={hasDriverRatings}
          isAI={isAI}
        />
      </div>
    );

    const distanceItem = (
      <span
        key="distance"
        aria-label={
          validDistance
            ? t('gap.ariaLabel', { seconds: Math.abs(distance).toFixed(1) })
            : t('gap.unavailable.ariaLabel')
        }
        className={`min-w-[5ch] shrink-0 text-right leading-none font-semibold tabular-nums ${density.countdown} ${urgent ? 'text-red-300' : ''}`}
      >
        {validDistance ? `−${Math.abs(distance).toFixed(1)}` : '—'}
        <span className="ml-1 text-[11px] font-normal text-[#a5afbd]">
          {t('common:unit.second')}
        </span>
      </span>
    );

    const classItem = (
      <span
        key="class"
        role="group"
        aria-label={classDescription}
        title={classDescription}
        className={`relative isolate flex shrink-0 self-stretch flex-col items-center justify-center overflow-hidden text-[11px] font-semibold ${density.classBlock}`}
        style={{ color: classStyle.canvasFill }}
      >
        <span
          aria-hidden="true"
          className={`absolute inset-0 -z-10 opacity-15 ${classStyle.classHeader}`}
        />
        <span className="block max-w-full px-0.5 font-mono">
          {formatClassLabel(className)}
        </span>
        {settings?.showClassPosition && (
          <span className="max-w-full truncate px-1 text-[#edf0f4] tabular-nums">
            {position === undefined
              ? '—'
              : t('common:position.short', { position })}
          </span>
        )}
      </span>
    );

    const positionItem = (
      <span
        key="position"
        aria-label={
          position === undefined
            ? t('position.unavailable.ariaLabel')
            : t('position.ariaLabel', { position })
        }
        className="min-w-[3ch] shrink-0 text-right font-semibold tabular-nums"
      >
        {position === undefined
          ? '—'
          : t('common:position.short', { position })}
      </span>
    );

    const labels = (items: FasterCarsDisplayItem[]) =>
      items.includes('driverName') ? (
        <div className="flex min-w-0 flex-1 items-center gap-1">
          {items.map((item) =>
            item === 'driverName'
              ? nameItem
              : item === 'badge'
                ? badgeItem
                : null
          )}
        </div>
      ) : items.includes('badge') ? (
        badgeItem
      ) : null;

    const columns: Partial<Record<FasterCarsDisplayItem, ReactNode>> = {
      class: classItem,
      distance: distanceItem,
      position: positionItem,
    };
    const segments: ReactNode[] = [];
    let run: FasterCarsDisplayItem[] = [];
    const flushRun = (trailing = false) => {
      const rendersNothing = !run.some((item) => visible.includes(item));
      if (run.length > 0 && !(trailing && rendersNothing)) {
        segments.push(
          <Fragment key={`labels-${segments.length}`}>{labels(run)}</Fragment>
        );
      }
      run = [];
    };
    for (const item of shown) {
      const column = columns[item];
      if (column === undefined) {
        run.push(item);
      } else {
        flushRun();
        segments.push(column);
      }
    }
    flushRun(true);

    return (
      <div
        role="listitem"
        className={`relative isolate w-full min-w-0 overflow-hidden rounded-sm text-[#edf0f4] ${isClosest ? 'bg-settings-control' : 'bg-[#1b222b]'}`}
      >
        {fullRowBar && (
          <div aria-hidden="true" className="absolute inset-0 -z-10">
            {barFill}
          </div>
        )}
        <div
          className={`flex min-w-0 items-center ${density.row} ${visible[0] === 'class' ? '' : density.padStart} ${visible.at(-1) === 'class' ? '' : density.padEnd}`}
        >
          {segments}
        </div>

        {!fullRowBar && (
          <div aria-hidden="true" className={`bg-[#3a414b] ${density.bar}`}>
            {barFill}
          </div>
        )}
      </div>
    );
  }
);
FasterCarsFromBehindDisplay.displayName = 'FasterCarsFromBehindDisplay';
