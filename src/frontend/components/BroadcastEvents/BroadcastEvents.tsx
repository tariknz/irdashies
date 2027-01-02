import { ManufacturerLogoContext } from '../shared/CarManufacturer/ManufacturerLogoContext';
import { useEffect, useMemo, useRef } from 'react';
import {
  FlagCheckeredIcon,
  FlagIcon,
  ProhibitIcon,
  TimerIcon,
  WarningIcon,
  WrenchIcon,
  type Icon,
} from '@phosphor-icons/react';
import {
  leagueIncidents,
  trackStateSelectors,
  useLeagueView,
  useTrackStateSelector,
} from '@irdashies/context';
import { useWidgetVisibility } from '@irdashies/domain/widgetPresentation/useWidgetVisibility';
import { useDriverStandings } from '@irdashies/domain/standings/useDriverStandings';
import type { Standings } from '@irdashies/domain';
import { useT } from '@irdashies/i18n';
import { getTailwindStyle } from '@irdashies/utils/colors';
import { clampSetting } from '@irdashies/utils/clampSetting';
import {
  DriverName as formatDriverName,
  extractDriverName,
} from '../shared/DriverName/DriverName';
import { CarManufacturer } from '../shared/CarManufacturer/CarManufacturer';
import { BroadcastEnter } from '../shared/Broadcast/BroadcastEnter';
import { useBroadcastConfig } from '@irdashies/domain/broadcast/useBroadcastConfig';
import { useBroadcastExcludedCarIdxs } from '@irdashies/domain/broadcast/useBroadcastExcludedCarIdxs';
import { useEventQueue } from './hooks/useEventQueue';
import {
  carEvents,
  emptyCarTracker,
  withClassBestOf,
  eventFromIncident,
  flagKind,
  type BroadcastEvent,
  type EventKind,
} from './eventDetection';

/** A flag that follows an incident this soon is shown with that car. */
const FLAG_LINK_MS = 15_000;

interface KindStyle {
  titleKey: string;
  bar: string;
  icon: Icon;
  /** Colour of a waving flag; other icons pulse instead. */
  flag?: string;
}

const KIND_STYLE: Record<EventKind, KindStyle> = {
  crash: {
    titleKey: 'event.incident',
    bar: 'bg-red-600 text-white',
    icon: WarningIcon,
  },
  offTrack: {
    titleKey: 'event.offTrack',
    bar: 'bg-amber-500 text-slate-900',
    icon: WarningIcon,
  },
  slowdown: {
    titleKey: 'event.slowCar',
    bar: 'bg-orange-500 text-slate-900',
    icon: WarningIcon,
  },
  blackFlag: {
    titleKey: 'event.blackFlag',
    bar: 'bg-black text-white',
    icon: FlagIcon,
    flag: 'text-white',
  },
  yellow: {
    titleKey: 'event.yellowFlag',
    bar: 'bg-yellow-400 text-slate-900',
    icon: FlagIcon,
    flag: 'text-yellow-400',
  },
  caution: {
    titleKey: 'event.fullCourseYellow',
    bar: 'bg-yellow-400 text-slate-900',
    icon: FlagIcon,
    flag: 'text-yellow-400',
  },
  fastestLap: {
    titleKey: 'event.fastestLap',
    bar: 'bg-purple-600 text-white',
    icon: TimerIcon,
  },
  pitStop: {
    titleKey: 'event.pitStop',
    bar: 'bg-sky-600 text-white',
    icon: WrenchIcon,
  },
  meatball: {
    titleKey: 'event.meatballFlag',
    bar: 'bg-black text-white',
    icon: FlagIcon,
    flag: 'text-orange-500',
  },
  disqualified: {
    titleKey: 'event.disqualified',
    bar: 'bg-black text-red-400',
    icon: ProhibitIcon,
  },
  finalLap: {
    titleKey: 'event.finalLap',
    bar: 'bg-white text-slate-900',
    icon: FlagIcon,
    flag: 'text-slate-300',
  },
  checkered: {
    titleKey: 'event.checkeredFlag',
    bar: 'bg-white text-slate-900',
    icon: FlagCheckeredIcon,
    flag: 'text-slate-900',
  },
};

const isExcludedEvent = (
  event: BroadcastEvent,
  excludedCarIdxs: ReadonlySet<number>
) => event.carIdx !== undefined && excludedCarIdxs.has(event.carIdx);

const sortedKey = (idxs: ReadonlySet<number>) =>
  [...idxs].sort((a, b) => a - b).join(',');

const DriverCard = ({
  event,
  standing,
}: {
  event: BroadcastEvent;
  standing?: Standings;
}) => {
  const t = useT('widgets/broadcastevents');
  const detail =
    event.pitLaneSeconds === undefined
      ? event.lapTime
      : t('card.pitLaneTime', { seconds: event.pitLaneSeconds.toFixed(1) });
  const name = standing?.driver.name ?? event.driverName ?? '';
  return (
    <div className="flex items-center gap-3 px-3 py-2">
      {standing?.classPosition !== undefined && (
        <span className="text-2xl font-bold italic">
          P{standing.classPosition}
        </span>
      )}
      <span
        className={`rounded-xs px-1.5 text-lg font-bold italic text-slate-900 ${
          standing
            ? getTailwindStyle(standing.carClass.color, undefined, true)
                .classHeader
            : 'bg-white'
        }`}
      >
        {standing?.driver.carNum ?? event.carNumber}
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-lg font-bold italic uppercase">
          {formatDriverName(extractDriverName(name), 'name-surname')}
        </div>
        <div className="truncate text-sm text-white/60">
          {[standing?.carClass.name, standing?.driver.teamName]
            .filter(Boolean)
            .join(' · ')}
          {event.lap ? ` · ${t('card.lap', { lap: event.lap })}` : ''}
        </div>
        {detail && (
          <div className="text-lg font-bold tabular-nums">{detail}</div>
        )}
      </div>
      {standing?.carId !== undefined && (
        <span className="text-3xl">
          <CarManufacturer carId={standing.carId} />
        </span>
      )}
    </div>
  );
};

export const BroadcastEvents = () => {
  const settings = useBroadcastConfig('broadcastevents');
  const visible = useWidgetVisibility(settings?.sessionVisibility);
  const excludedCarIdxs = useBroadcastExcludedCarIdxs();
  const groups = useDriverStandings(undefined, {
    showAll: true,
    excludedCarIdxs,
  });
  const byCarIdx = useMemo(
    () => new Map(groups.flatMap(([, d]) => d).map((s) => [s.carIdx, s])),
    [groups]
  );
  const showSeconds = clampSetting(settings?.showSeconds, 3, 20, 8);
  const { current, push, drop } = useEventQueue(showSeconds);
  const excludedKey = useMemo(
    () => sortedKey(excludedCarIdxs),
    [excludedCarIdxs]
  );
  useEffect(() => {
    drop((event) => isExcludedEvent(event, excludedCarIdxs));
  }, [drop, excludedCarIdxs]);
  const kinds = settings?.kinds;
  const leagueView = useLeagueView();
  const lastIncident = useRef<{ event: BroadcastEvent; at: number }>(undefined);

  useEffect(
    () =>
      window.channelBridge?.subscribe('raceControl.incidents', (raw) => {
        // Incidents are recorded for every car; league mode hides some and
        // renames others for display.
        const [incident] = leagueView
          ? leagueIncidents([raw], leagueView)
          : [raw];
        if (!incident || excludedCarIdxs.has(incident.carIdx)) return;
        const event = eventFromIncident(incident);
        if (!event) return;
        lastIncident.current = { event, at: Date.now() };
        if (kinds?.[event.kind] !== false) push(event);
      }),
    [kinds, push, excludedCarIdxs, leagueView]
  );

  // Pit stops, fastest laps, meatballs and DQs come from the standings.
  // A new session starts from a fresh baseline: last session's best lap
  // would otherwise hide every fastest lap of this one.
  const sessionNum = useTrackStateSelector(trackStateSelectors.sessionNum);
  const tracker = useRef({
    sessionNum,
    excludedKey,
    state: emptyCarTracker(),
  });
  useEffect(() => {
    const standings = [...byCarIdx.values()];
    if (tracker.current.sessionNum !== sessionNum) {
      tracker.current = { sessionNum, excludedKey, state: emptyCarTracker() };
    } else if (tracker.current.excludedKey !== excludedKey) {
      tracker.current = {
        sessionNum,
        excludedKey,
        state: withClassBestOf(tracker.current.state, standings),
      };
    }
    // Pit lane time is wall-clock, so it is only right for live or 1x replay.
    const out = carEvents(tracker.current.state, standings, Date.now());
    tracker.current.state = out.tracker;
    out.events.filter((e) => kinds?.[e.kind] !== false).forEach((e) => push(e));
  }, [byCarIdx, kinds, push, sessionNum, excludedKey]);

  const sessionFlags = useTrackStateSelector(trackStateSelectors.sessionFlags);
  const prevFlags = useRef<number | undefined>(undefined);
  useEffect(() => {
    // The first delivered value is a baseline, not a flag change.
    if (sessionFlags == null) return;
    const prev = prevFlags.current;
    prevFlags.current = sessionFlags;
    if (prev === undefined) return;
    const kind = flagKind(prev, sessionFlags);
    if (!kind || kinds?.[kind] === false) return;
    const id = `${kind}-${Date.now()}`;
    if (kind === 'finalLap') return push({ id, kind });
    if (kind === 'checkered') {
      // Show the overall winner; the podium screen has every class.
      const winner = [...byCarIdx.values()].find((s) => s.position === 1);
      return push({ id, kind, carIdx: winner?.carIdx });
    }
    const recent = lastIncident.current;
    const linked =
      recent &&
      Date.now() - recent.at < FLAG_LINK_MS &&
      !isExcludedEvent(recent.event, excludedCarIdxs)
        ? recent.event
        : {};
    push({ ...linked, kind, id });
  }, [sessionFlags, kinds, push, byCarIdx, excludedCarIdxs]);

  if (!visible || !current) return null;
  if (isExcludedEvent(current, excludedCarIdxs)) return null;

  const content = (
    <EventCard
      event={current}
      standing={
        current.carIdx !== undefined ? byCarIdx.get(current.carIdx) : undefined
      }
      opacity={settings?.background?.opacity}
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

/** One event card, drawn from what it is handed (the settings preview too). */
export const EventCard = ({
  event,
  standing,
  opacity = 90,
}: {
  event: BroadcastEvent;
  standing?: Standings;
  opacity?: number;
}) => {
  const t = useT('widgets/broadcastevents');
  const style = KIND_STYLE[event.kind];
  const hasCar = event.carIdx !== undefined || !!event.carNumber;

  return (
    <BroadcastEnter
      id={event.id}
      className="w-full overflow-hidden rounded-sm bg-slate-950/(--bg-opacity) text-white shadow-lg"
      style={{
        ['--bg-opacity' as string]: `${opacity}%`,
      }}
    >
      <div
        className={`flex items-center gap-2 px-3 py-1 text-lg font-bold italic uppercase ${style.bar}`}
      >
        <style.icon
          size={22}
          weight="fill"
          className={
            style.flag
              ? `origin-bottom-left animate-[broadcast-wave_0.6s_ease-in-out_infinite_alternate] ${style.flag} drop-shadow`
              : 'animate-pulse'
          }
        />
        {t(style.titleKey)}
      </div>
      {hasCar && <DriverCard event={event} standing={standing} />}
    </BroadcastEnter>
  );
};
