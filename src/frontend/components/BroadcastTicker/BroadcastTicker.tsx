import { ManufacturerLogoContext } from '../shared/CarManufacturer/ManufacturerLogoContext';
import { useMemo, useState } from 'react';
import {
  useSessionVisibility,
  useWeekendInfoTeamRacing,
} from '@irdashies/context';
import { useDriverStandings } from '@irdashies/domain/standings/useDriverStandings';
import type { Standings } from '@irdashies/domain';
import type { BroadcastTickerConfig } from '@irdashies/types';
import { useT } from '@irdashies/i18n';
import { getTailwindStyle } from '@irdashies/utils/colors';
import { formatTime } from '@irdashies/utils/time';
import { clampSetting } from '@irdashies/utils/clampSetting';
import {
  DriverName as formatDriverName,
  extractDriverName,
} from '../shared/DriverName/DriverName';
import { CarManufacturer } from '../shared/CarManufacturer/CarManufacturer';
import { BroadcastEnter } from '../shared/Broadcast/BroadcastEnter';
import { useBroadcastConfig } from '@irdashies/domain/broadcast/useBroadcastConfig';
import { useBroadcastExcludedCarIdxs } from '@irdashies/domain/broadcast/useBroadcastExcludedCarIdxs';
import { TICKER_MODES, tickerEntries, type TickerMode } from './tickerEntries';

const MODE_LABEL_KEYS: Record<TickerMode, string> = {
  overall: 'page.standings',
  fastest: 'page.fastestLap',
  manufacturers: 'page.manufacturers',
};

const Entry = ({
  standing,
  mode,
  teamRacing,
}: {
  standing: Standings;
  mode: TickerMode;
  teamRacing: boolean;
}) => (
  <span className="flex shrink-0 items-center gap-2 pr-16 font-bold uppercase">
    <span className="text-lg">{standing.position}</span>
    <span
      className={`rounded-xs px-1.5 italic text-slate-900 ${getTailwindStyle(standing.carClass.color, undefined, true).classHeader}`}
    >
      {standing.driver.carNum}
    </span>
    <span>
      {teamRacing && standing.driver.teamName
        ? standing.driver.teamName
        : formatDriverName(
            extractDriverName(standing.driver.name),
            'name-surname'
          )}
    </span>
    {standing.carId !== undefined && (
      <span className="flex items-center text-xl">
        <CarManufacturer carId={standing.carId} />
      </span>
    )}
    {mode === 'fastest' && standing.fastestTime > 0 && (
      <span className="tabular-nums">
        {formatTime(standing.fastestTime, 'full')}
      </span>
    )}
  </span>
);

export const BroadcastTicker = () => {
  const settings = useBroadcastConfig('broadcastticker');
  const isSessionVisible = useSessionVisibility(settings?.sessionVisibility);
  const teamRacing = !!useWeekendInfoTeamRacing();
  const excludedCarIdxs = useBroadcastExcludedCarIdxs();
  const groups = useDriverStandings(undefined, {
    showAll: true,
    livePositions: true,
    excludedCarIdxs,
  });
  if (!isSessionVisible) return null;
  const content = (
    <TickerView settings={settings} groups={groups} teamRacing={teamRacing} />
  );
  return (
    <ManufacturerLogoContext
      value={settings?.manufacturerLogoStyle ?? 'colour'}
    >
      {content}
    </ManufacturerLogoContext>
  );
};

/** The ticker drawn from data it is handed, for the settings preview too. */
export const TickerView = ({
  settings,
  groups,
  teamRacing,
}: {
  settings: Partial<BroadcastTickerConfig> | undefined;
  groups: [string, Standings[]][];
  teamRacing: boolean;
}) => {
  const t = useT('widgets/broadcastticker');
  const [modeIndex, setModeIndex] = useState(0);
  const mode = TICKER_MODES[modeIndex % TICKER_MODES.length];
  const entries = useMemo(
    () =>
      tickerEntries(
        groups.flatMap(([, d]) => d),
        mode
      ),
    [groups, mode]
  );

  // Before anyone sets a lap time the fastest view is empty. Move past it,
  // or nothing would scroll to end the loop and the ticker would stay hidden.
  if (mode === 'fastest' && entries.length === 0 && groups.length > 0) {
    setModeIndex(modeIndex + 1);
  }

  // Fixed when a loop starts: a car joining or leaving mid-scroll would
  // otherwise change the animation length and make the ticker jump.
  const [loop, setLoop] = useState<{ index: number; seconds: number }>();
  if (entries.length > 0 && loop?.index !== modeIndex) {
    setLoop({
      index: modeIndex,
      seconds:
        entries.length * clampSetting(settings?.secondsPerEntry, 1, 10, 3),
    });
  }

  if (entries.length === 0 || !loop) return null;

  const loopSeconds = loop.seconds;
  const list = entries.map((s) => (
    <Entry key={s.carIdx} standing={s} mode={mode} teamRacing={teamRacing} />
  ));

  return (
    <div
      className="flex h-full w-full flex-col justify-end text-white"
      style={{
        ['--bg-opacity' as string]: `${settings?.background?.opacity ?? 85}%`,
        opacity: settings?.translucent?.enabled
          ? settings.translucent.opacity / 100
          : undefined,
      }}
    >
      <BroadcastEnter id={mode}>
        <div className="flex gap-1 pl-6 text-sm font-bold uppercase">
          <span className="rounded-t-md bg-slate-900/(--bg-opacity) px-6 py-0.5">
            {t(MODE_LABEL_KEYS[mode])}
          </span>
        </div>
        <div className="flex h-10 items-center overflow-hidden bg-slate-900/(--bg-opacity)">
          {/* The list is rendered twice and slid by half its width, so the loop
            is seamless. Each finished loop moves on to the next mode. */}
          <div
            key={mode}
            className="flex w-max"
            style={{ animation: `broadcast-marquee ${loopSeconds}s linear` }}
            onAnimationEnd={() => setModeIndex((i) => i + 1)}
          >
            {list}
            {list}
          </div>
        </div>
      </BroadcastEnter>
    </div>
  );
};
