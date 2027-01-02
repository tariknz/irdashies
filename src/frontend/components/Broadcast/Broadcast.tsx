import { useGrid } from '@irdashies/domain/broadcast/useGrid';
import { useWidgetOfType } from '@irdashies/domain/widgetInstance';
import { ManufacturerLogoContext } from '../shared/CarManufacturer/ManufacturerLogoContext';
import { useMemo } from 'react';
import {
  sessionBarSelectors,
  useDriverTires,
  useFocusCarIdx,
  useSessionBarSelector,
  useSessionTimeTiming,
  useSessionVisibility,
  useTrackDisplayName,
} from '@irdashies/context';
import { useDriverStandings } from '@irdashies/domain/standings/useDriverStandings';
import type { Standings } from '@irdashies/domain';
import type {
  BroadcastConfig,
  StandingsWidgetSettings,
} from '@irdashies/types';
import { useT } from '@irdashies/i18n';
import { clampSetting } from '@irdashies/utils/clampSetting';
import { useBroadcastConfig } from '@irdashies/domain/broadcast/useBroadcastConfig';
import { useBroadcastExcludedCarIdxs } from '@irdashies/domain/broadcast/useBroadcastExcludedCarIdxs';
import { usePageRotation } from './hooks/usePageRotation';
import { usePositionChanges } from './hooks/usePositionChanges';
import {
  buildBroadcastRows,
  findBattle,
  racePhase,
} from '@irdashies/domain/broadcast/broadcastRows';
import { GridCard } from './components/PhaseScreens';
import { THEMES, TowerHeader } from './components/TowerHeader';
import { ClassHeader, DriverRow, PositionArrow } from './components/TowerRows';
import {
  BroadcastEnter,
  CheckerOverlay,
} from '../shared/Broadcast/BroadcastEnter';
import { BattleCard, FocusCard } from './components/TowerCards';
import { CATERHAM_420R_CAR_ID } from '../shared/Compound/Compound';
import {
  ROW_HEIGHT,
  buildPages,
  rowAnimation,
} from '@irdashies/domain/broadcast/towerPages';

const BATTLE_GAP_SECONDS = 1;

// Gap and interval are what a viewer needs; everything else stays off.
const STANDINGS_OPTIONS = {
  gap: { enabled: true },
  interval: { enabled: true },
} as StandingsWidgetSettings['config'];

const ORDINAL_KEYS = ['ordinal.th', 'ordinal.st', 'ordinal.nd', 'ordinal.rd'];

/** The English ending; a language without endings has one text for them all. */
const ordinalKey = (n: number) =>
  ORDINAL_KEYS[n % 100 > 10 && n % 100 < 14 ? 0 : n % 10] ?? ORDINAL_KEYS[0];

export const Broadcast = () => {
  const widget = useWidgetOfType('startinggrid');
  const settings = useBroadcastConfig('startinggrid');
  return widget?.enabled && settings?.hideTower ? (
    <GuardedTower />
  ) : (
    <BroadcastTower />
  );
};
function GuardedTower() {
  return useGrid().frame ? null : <BroadcastTower />;
}
const BroadcastTower = () => {
  const settings = useBroadcastConfig('broadcast');
  const isSessionVisible = useSessionVisibility(settings?.sessionVisibility);
  const trackName = useTrackDisplayName();
  const excludedCarIdxs = useBroadcastExcludedCarIdxs();
  const groups = useDriverStandings(STANDINGS_OPTIONS, {
    showAll: true,
    livePositions: true,
    excludedCarIdxs,
  });
  const standings = useMemo(() => groups.flatMap(([, d]) => d), [groups]);
  const sessionNum = useSessionBarSelector(sessionBarSelectors.sessionNum);
  const changes = usePositionChanges(standings, sessionNum);
  const focusCarIdx = useFocusCarIdx();
  const hasTyreChoice =
    (useDriverTires()?.length ?? 0) > 1 ||
    standings.some(({ carId }) => carId === CATERHAM_420R_CAR_ID);
  const { sessionType, state: sessionState } = useSessionTimeTiming();
  // The podium after the flag is its own module, Broadcast Podium.
  const showGrid =
    settings?.phaseScreens !== false &&
    racePhase(sessionType, sessionState) === 'grid';

  if (!isSessionVisible) return null;

  const content = (
    <TowerView
      settings={settings}
      groups={groups}
      title={settings?.title || trackName || ''}
      focusCarIdx={focusCarIdx}
      changes={changes}
      hasTyreChoice={hasTyreChoice}
      showGrid={showGrid}
    />
  );
  return (
    <ManufacturerLogoContext
      value={settings?.manufacturerLogoStyle ?? 'colour'}
    >
      {content}
    </ManufacturerLogoContext>
  );
};

/**
 * The tower drawn from data it is handed, so the settings preview can show
 * it with made-up cars.
 */
export const TowerView = ({
  settings,
  groups,
  title,
  focusCarIdx,
  changes,
  hasTyreChoice,
  showGrid,
}: {
  settings: Partial<BroadcastConfig> | undefined;
  groups: [string, Standings[]][];
  title: string;
  focusCarIdx?: number;
  changes: ReadonlyMap<number, { delta: number; seq: number }>;
  hasTyreChoice: boolean;
  showGrid: boolean;
}) => {
  const t = useT('widgets/broadcast');
  const perClass = clampSetting(settings?.driversPerClass, 1, 30, 5);
  const standings = useMemo(() => groups.flatMap(([, d]) => d), [groups]);
  const rows = useMemo(
    () => buildBroadcastRows(groups, perClass, focusCarIdx),
    [groups, perClass, focusCarIdx]
  );
  // Rebuilt only when the set of classes or available pages changes, not on
  // every standings update, so the page rotation keeps its place.
  const classList = JSON.stringify(
    groups.map(([classId, drivers]) => [
      classId,
      drivers[0]?.carClass.name ?? '',
    ])
  );
  // Positions gained only exist in a race, against the qualifying grid.
  const hasLastLap = standings.some((s) => s.lastTime > 0);
  const hasBestLap = standings.some((s) => s.fastestTime > 0);
  const hasGained = standings.some((s) => s.positionChange !== undefined);
  const hasPits = standings.some((s) => s.lastPitLap);
  const pageMode = settings?.pageMode;
  const staticPage = settings?.staticPage;
  const pageSet = settings?.pages;
  const pages = useMemo(
    () =>
      buildPages(
        {
          pageMode,
          staticPage,
          pages: pageSet,
        },
        {
          classes: JSON.parse(classList) as [string, string][],
          hasLastLap,
          hasBestLap,
          hasGained,
          hasPits,
          hasTyreChoice,
        }
      ),
    [
      pageMode,
      staticPage,
      pageSet,
      classList,
      hasLastLap,
      hasBestLap,
      hasGained,
      hasPits,
      hasTyreChoice,
    ]
  );
  const { page, tick, effect } = usePageRotation(
    pages,
    clampSetting(settings?.pageSeconds, 3, 30, 8),
    settings?.pageTransition
  );
  const battle =
    page.kind === 'gaps' && page.classId
      ? findBattle(
          groups.find(([id]) => id === page.classId)?.[1] ?? [],
          perClass,
          BATTLE_GAP_SECONDS
        )
      : undefined;
  const battlePosition = battle?.[0].classPosition ?? 0;
  const focus = standings.find((s) => s.carIdx === focusCarIdx);
  const nameFormat = settings?.driverNameFormat ?? 'surname';
  // Imported or hand-edited dashboards can carry an unknown theme name.
  const theme =
    settings?.theme && Object.hasOwn(THEMES, settings.theme)
      ? settings.theme
      : 'imsa';
  const look = THEMES[theme];

  const rowsByKey = rows
    .map((row, index) => [row, index] as const)
    .sort(([a], [b]) => (a.key < b.key ? -1 : 1));

  if (rows.length === 0) return null;

  return (
    <div
      className="flex w-full flex-col gap-2 text-sm"
      style={{
        ['--bg-opacity' as string]: `${settings?.background?.opacity ?? 85}%`,
        opacity: settings?.translucent?.enabled
          ? settings.translucent.opacity / 100
          : undefined,
      }}
    >
      <div className={`overflow-hidden rounded-sm shadow-lg ${look.panel}`}>
        <TowerHeader
          title={title}
          logo={settings?.logo}
          theme={theme}
          clock={settings?.headerClock}
        />
        {/* Rows are absolutely placed so a position swap slides instead of jumping. */}
        <div
          className="relative"
          style={{ height: rows.length * ROW_HEIGHT + 4 }}
        >
          {/* Rendered in key order, not rank order: React moves a reordered
              element in the DOM, which cancels its slide and makes it jump
              on top of the row that is still sliding. */}
          {rowsByKey.map(([row, index]) => {
            const change =
              row.kind === 'driver'
                ? changes.get(row.standing.carIdx)
                : undefined;
            return (
              <div
                key={row.key}
                className="absolute inset-x-0 transition-transform duration-700 ease-in-out"
                style={{
                  height: ROW_HEIGHT,
                  transform: `translateY(${index * ROW_HEIGHT}px)`,
                }}
              >
                <div
                  key={`page-${tick}`}
                  className="relative h-full"
                  style={rowAnimation(effect, index)}
                >
                  {row.kind === 'class' ? (
                    <ClassHeader row={row} page={page} />
                  ) : (
                    <DriverRow
                      standing={row.standing}
                      page={page}
                      nameFormat={nameFormat}
                      positionStyle={look.position}
                      focused={row.standing.carIdx === focusCarIdx}
                    />
                  )}
                </div>
                {change && (
                  <PositionArrow
                    key={`arrow-${change.seq}`}
                    delta={change.delta}
                  />
                )}
              </div>
            );
          })}
          {effect === 'checker' && (
            <CheckerOverlay key={tick} rows={rows.length} />
          )}
        </div>
        {battle && page.kind === 'gaps' && (
          <BroadcastEnter
            id={`${tick}-${battle[0].carIdx}-${battle[1].carIdx}`}
          >
            <div className="border-t-2 border-white/10 px-2 py-0.5 font-bold italic text-white uppercase">
              {t('tower.battle', {
                class: page.className,
                position: t(ordinalKey(battlePosition), {
                  number: battlePosition,
                }),
              })}
            </div>
            <BattleCard standing={battle[0]} showGap={false} />
            <BattleCard standing={battle[1]} showGap />
          </BroadcastEnter>
        )}
      </div>
      {showGrid && (
        <BroadcastEnter id="grid">
          <GridCard groups={groups} perClass={perClass} />
        </BroadcastEnter>
      )}
      {settings?.showFocusCard !== false && focus && (
        <BroadcastEnter id={focus.carIdx}>
          <FocusCard
            standing={focus}
            showLastLap={settings?.showLastLap !== false}
            showBestLap={settings?.showBestLap !== false}
          />
        </BroadcastEnter>
      )}
    </div>
  );
};
