import { memo, useEffect, useRef, useMemo } from 'react';
import { getTailwindStyle } from '@irdashies/utils/colors';
import { formatTime } from '@irdashies/utils/time';
import { Compound } from '../../../shared/Compound/Compound';
import { DriverRatingBadge } from '../../../shared/DriverRatingBadge/DriverRatingBadge';
import {
  DriverName as formatDriverName,
  extractDriverName,
} from '../../../shared/DriverName/DriverName';
import { type Gap, useFocusDriver, useHighlightColor } from '@irdashies/domain';
import { useActiveSimulator } from '@irdashies/context';
import { simulatorHasDriverRatings } from '@irdashies/types';
import { Tooltip } from '../Tooltip/Tooltip';
import { GantryPanel } from '../GantryPanel/GantryPanel';
import { useGantrySettings } from '../../hooks/useGantrySettings';
import {
  useGantrySessionData,
  type GantrySessionData,
} from '../../hooks/useGantrySessionData';
import type { NameFormat } from '@irdashies/types';
import { useT, type Translate } from '@irdashies/i18n';

interface Props {
  followedCarIdx: number | null;
}

/** Translation keys, oldest lap first. */
const DELTA_COLUMNS = [
  {
    label: 'standings.header.delta3.short',
    tip: 'standings.header.delta3.tooltip',
  },
  {
    label: 'standings.header.delta2.short',
    tip: 'standings.header.delta2.tooltip',
  },
  {
    label: 'standings.header.delta1.short',
    tip: 'standings.header.delta1.tooltip',
  },
];

const HeaderCell = memo(
  ({
    label,
    tip,
    className,
  }: {
    label: string;
    tip: string;
    className: string;
  }) => (
    <Tooltip content={tip} placement="bottom">
      <span
        tabIndex={0}
        className={`${className} cursor-help focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent-400`}
      >
        {label}
      </span>
    </Tooltip>
  )
);
HeaderCell.displayName = 'HeaderCell';

/** Column widths shared by the header and the rows so they cannot drift. */
const COL = {
  position: 'w-7 shrink-0 text-center',
  carNumber: 'w-11 shrink-0 text-center border-l-2',
  name: 'flex-1 min-w-[120px] truncate pl-1.5',
  compound: 'w-6 shrink-0',
  rating: 'w-[52px] shrink-0',
  pit: 'w-8 shrink-0 text-center',
  gap: 'w-12 shrink-0',
  interval: 'w-11 shrink-0',
  best: 'w-16 shrink-0',
  last: 'w-16 shrink-0',
  delta: 'w-10 shrink-0',
} as const;

const StandingsHeader = memo(() => {
  const t = useT('widgets/gantry');
  return (
    <div className="sticky top-0 z-20 flex h-[26px] items-center border-y border-slate-700 bg-slate-900 px-2 text-xs text-slate-400">
      <HeaderCell
        label={t('standings.header.position.short')}
        tip={t('standings.header.position.tooltip')}
        className={COL.position}
      />
      <HeaderCell
        label="#"
        tip={t('standings.header.carNumber.tooltip')}
        className={`${COL.carNumber} border-transparent`}
      />
      <HeaderCell
        label={t('standings.header.driver.short')}
        tip={t('standings.header.driver.tooltip')}
        className={`${COL.name} text-left`}
      />
      <HeaderCell
        label={t('standings.header.tyre.short')}
        tip={t('standings.header.tyre.tooltip')}
        className={`${COL.compound} text-center`}
      />
      <HeaderCell
        label={t('standings.header.iRating.short')}
        tip={t('standings.header.iRating.tooltip')}
        className={`${COL.rating} text-right`}
      />
      <HeaderCell
        label={t('standings.header.pit.short')}
        tip={t('standings.header.pit.tooltip')}
        className={COL.pit}
      />
      <HeaderCell
        label={t('standings.header.gap.short')}
        tip={t('standings.header.gap.tooltip')}
        className={`${COL.gap} text-right`}
      />
      <HeaderCell
        label={t('standings.header.interval.short')}
        tip={t('standings.header.interval.tooltip')}
        className={`${COL.interval} text-right`}
      />
      <HeaderCell
        label={t('standings.header.best.short')}
        tip={t('standings.header.best.tooltip')}
        className={`${COL.best} text-right`}
      />
      <HeaderCell
        label={t('standings.header.last.short')}
        tip={t('standings.header.last.tooltip')}
        className={`${COL.last} text-right`}
      />
      {DELTA_COLUMNS.map(({ label, tip }) => (
        <HeaderCell
          key={label}
          label={t(label)}
          tip={t(tip)}
          className={`${COL.delta} text-right`}
        />
      ))}
    </div>
  );
});
StandingsHeader.displayName = 'StandingsHeader';

/** The words of every row, looked up once for the whole table. */
interface RowTexts {
  t: Translate;
  pit: string;
  dnf: string;
  leaderGap: string;
  leaderInterval: string;
}

const formatGap = (
  gap: Gap | undefined,
  position: number | undefined,
  texts: RowTexts
): string => {
  if (position === 1) return texts.leaderGap;
  if (gap === undefined) return '-';
  if (gap.laps !== 0)
    return texts.t('common:lap.count.short', { laps: gap.laps });
  if (gap.value !== undefined) return gap.value.toFixed(1);
  return '-';
};

const formatInterval = (
  interval: number | Gap | undefined,
  position: number | undefined,
  texts: RowTexts
): string => {
  if (position === 1) return texts.leaderInterval;
  if (interval === undefined) return '-';
  if (typeof interval === 'object') return formatGap(interval, position, texts);
  return interval.toFixed(1);
};

export const GantryStandings = memo(({ followedCarIdx }: Props) => {
  const t = useT('widgets/gantry');
  const texts = useMemo<RowTexts>(
    () => ({
      t,
      pit: t('standings.badge.pit.short'),
      dnf: t('standings.badge.dnf.short'),
      leaderGap: t('standings.leaderGap.short'),
      leaderInterval: t('standings.leaderInterval.short'),
    }),
    [t]
  );
  // Resolved here and passed down, so the rows stay driven by props rather
  // than reaching into context themselves.
  const simulator = useActiveSimulator();
  const showRatings = simulatorHasDriverRatings(simulator);
  const nameFormat = useGantrySettings()?.driverNameFormat ?? 'surname';
  const { standingsByClass, excludedCars } = useGantrySessionData();
  const followedRef = useRef<HTMLDivElement | null>(null);

  // Clicking a row points the sim's camera at that car.
  const handleFocusDriver = useFocusDriver();
  const highlightColor = useHighlightColor();
  const highlightColorHex = `#${highlightColor.toString(16).padStart(6, '0')}`;

  useEffect(() => {
    followedRef.current?.scrollIntoView({
      block: 'nearest',
      behavior: 'smooth',
    });
  }, [followedCarIdx]);

  const isMultiClass = standingsByClass.length > 1;

  return (
    <GantryPanel title={t('standings.title')}>
      {/* One scroller for the header and the rows. A narrow window scrolls both
          together instead of shrinking the columns out of line. */}
      <div className="flex-1 min-h-0 overflow-auto scroll-pt-[26px]">
        <div className="min-w-min">
          <StandingsHeader />
          {standingsByClass.map(([classId, classDrivers]) => {
            const firstDriver = classDrivers[0];
            const carClass = firstDriver?.carClass;
            const classColorHex =
              carClass?.color !== undefined
                ? `#${carClass.color.toString(16).padStart(6, '0')}`
                : '#94a3b8';
            return (
              <div key={classId}>
                <div
                  className="flex h-[26px] items-center gap-2 border-b border-slate-700 bg-slate-900 px-2"
                  style={{
                    borderLeftColor: classColorHex,
                    borderLeftWidth: 2,
                  }}
                >
                  <Tooltip
                    content={t('standings.classGroup.tooltip')}
                    placement="bottom"
                  >
                    <span
                      tabIndex={0}
                      className="cursor-help text-xs font-semibold uppercase tracking-[0.06em] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent-400"
                      style={{ color: classColorHex }}
                    >
                      {carClass?.name}
                    </span>
                  </Tooltip>
                </div>
                {classDrivers.map((driver) => (
                  <GantryDriverRow
                    key={driver.carIdx}
                    driver={driver}
                    followedCarIdx={followedCarIdx}
                    followedRef={followedRef}
                    isMultiClass={isMultiClass}
                    highlightColorHex={highlightColorHex}
                    nameFormat={nameFormat}
                    onFocusDriver={handleFocusDriver}
                    showRatings={showRatings}
                    texts={texts}
                  />
                ))}
              </div>
            );
          })}
          {excludedCars.length > 0 && (
            <div>
              <div className="flex h-[26px] items-center border-b border-slate-700 bg-slate-900 px-2">
                <span className="text-xs font-semibold uppercase tracking-[0.06em] text-slate-400">
                  {t('standings.excludedCars')}
                </span>
              </div>
              {excludedCars.map((driver) => (
                <GantryDriverRow
                  key={driver.carIdx}
                  driver={driver}
                  followedCarIdx={followedCarIdx}
                  followedRef={followedRef}
                  isMultiClass={isMultiClass}
                  highlightColorHex={highlightColorHex}
                  nameFormat={nameFormat}
                  onFocusDriver={handleFocusDriver}
                  showRatings={showRatings}
                  texts={texts}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </GantryPanel>
  );
});
GantryStandings.displayName = 'GantryStandings';

interface GantryDriverRowProps {
  driver: GantrySessionData['standingsByClass'][number][1][number];
  followedCarIdx: number | null;
  followedRef: React.RefObject<HTMLDivElement | null>;
  isMultiClass: boolean;
  highlightColorHex: string;
  nameFormat: NameFormat;
  onFocusDriver: (carNumber: string) => void;
  /** False when the running simulator has no driver-rating system. */
  showRatings: boolean;
  texts: RowTexts;
}

const GantryDriverRow = memo(
  ({
    driver,
    followedCarIdx,
    followedRef,
    isMultiClass,
    highlightColorHex,
    nameFormat,
    onFocusDriver,
    showRatings,
    texts,
  }: GantryDriverRowProps) => {
    const isPlayer = driver.isPlayer;
    const isFollowed = driver.carIdx === followedCarIdx;

    const tailwindStyles = useMemo(
      () => getTailwindStyle(driver.carClass.color, undefined, isMultiClass),
      [driver.carClass.color, isMultiClass]
    );

    const displayName = formatDriverName(
      extractDriverName(driver.driver.name, false),
      nameFormat
    );

    const { t } = texts;
    const rowTitle = useMemo(
      () => t('standings.row.tooltip', { name: driver.driver.name }),
      [t, driver.driver.name]
    );

    const bestTimeStr = formatTime(driver.fastestTime);
    const lastTimeStr = formatTime(driver.lastTime);

    const lapDeltas = driver.lapTimeDeltas;
    // Show the last 3 deltas (most recent last) — map to L-3, L-2, L-1
    const numDeltas = 3;
    const deltaSlots = Array.from({ length: numDeltas }, (_, i) => {
      if (!lapDeltas || lapDeltas.length === 0) return undefined;
      const offset = lapDeltas.length - numDeltas + i;
      return offset >= 0 ? lapDeltas[offset] : undefined;
    });

    const pitLabel = driver.onPitRoad ? texts.pit : driver.dnf ? texts.dnf : '';

    return (
      <div
        ref={isFollowed ? followedRef : undefined}
        role="button"
        tabIndex={0}
        title={rowTitle}
        onClick={() => onFocusDriver(driver.driver.carNum)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onFocusDriver(driver.driver.carNum);
          }
        }}
        style={
          isFollowed
            ? ({ '--tw-ring-color': highlightColorHex } as React.CSSProperties)
            : undefined
        }
        className={[
          'flex h-6 items-center border-b border-slate-700/55 px-2 text-sm tabular-nums transition-opacity duration-150',
          'cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent-400',
          isPlayer
            ? 'bg-yellow-500/20 text-amber-300 hover:bg-yellow-500/30'
            : 'hover:bg-slate-800',
          isFollowed ? 'ring-1 relative z-10' : '',
          followedCarIdx !== null && !isFollowed ? 'opacity-40' : '',
          followedCarIdx === null && !driver.onTrack ? 'opacity-60' : '',
        ]
          .filter(Boolean)
          .join(' ')}
      >
        <span
          className={`${COL.position} font-semibold ${isPlayer ? 'text-amber-300' : 'text-white'}`}
        >
          {driver.classPosition ?? driver.position}
        </span>
        <span
          className={`${COL.carNumber} flex items-center justify-center self-stretch ${tailwindStyles.driverIcon} text-white`}
        >
          #{driver.driver.carNum}
        </span>
        <span className={COL.name}>{displayName}</span>
        <span className={`${COL.compound} flex items-center justify-center`}>
          {driver.tireCompound !== undefined && driver.carId !== undefined && (
            <Compound tireCompound={driver.tireCompound} carId={driver.carId} />
          )}
        </span>
        {/* iR -- empty under a sim with no rating system; the column keeps
            its width so the rows below stay aligned. */}
        <span
          className={`${COL.rating} flex items-center justify-end text-xs text-slate-300`}
        >
          {showRatings && (
            <DriverRatingBadge
              license={driver.driver.license}
              rating={driver.driver.rating}
              format="rating-bw-no-license"
            />
          )}
        </span>
        <span className={`${COL.pit} text-xs font-semibold`}>
          {pitLabel && (
            <span className={driver.dnf ? 'text-red-400' : 'text-yellow-400'}>
              {pitLabel}
            </span>
          )}
        </span>
        <span className={`${COL.gap} text-right`}>
          {formatGap(
            driver.gap,
            driver.classPosition ?? driver.position,
            texts
          )}
        </span>
        <span className={`${COL.interval} text-right`}>
          {formatInterval(
            driver.interval,
            driver.classPosition ?? driver.position,
            texts
          )}
        </span>
        <span
          className={`${COL.best} text-right tabular-nums ${driver.hasFastestTime ? 'text-purple-400' : ''}`}
        >
          {bestTimeStr}
        </span>
        <span
          className={`${COL.last} text-right tabular-nums ${
            driver.lastTimeState === 'session-fastest'
              ? 'text-purple-400'
              : driver.lastTimeState === 'personal-best'
                ? 'text-green-400'
                : ''
          }`}
        >
          {lastTimeStr}
        </span>
        {deltaSlots.map((delta, i) => (
          <span
            key={i}
            className={`${COL.delta} text-right tabular-nums ${
              delta !== undefined
                ? delta > 0
                  ? 'text-green-400'
                  : 'text-red-400'
                : ''
            }`}
          >
            {delta !== undefined
              ? Math.abs(delta).toFixed(1)
              : isPlayer
                ? '-'
                : ''}
          </span>
        ))}
      </div>
    );
  }
);
GantryDriverRow.displayName = 'GantryDriverRow';
