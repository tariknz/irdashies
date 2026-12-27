import type { Translate } from '@irdashies/i18n';
import {
  getWidgetDefaultConfig,
  leagueClassKeyOf,
  SessionState,
  type Driver,
  type GridPlayback,
  type SessionResults,
  type StandingsSnapshot,
  type StartingGridConfig,
} from '@irdashies/types';
import { competitorsOnly } from '@irdashies/domain/broadcast/excludedCars';
import { formatTime } from '@irdashies/utils/time';
import { racePhase } from './broadcastRows';

export function gridAvailable(
  sessionType: string | undefined,
  {
    sessionState,
    carIdxLap,
    carIdxLapCompleted,
  }: Pick<
    StandingsSnapshot,
    'sessionState' | 'carIdxLap' | 'carIdxLapCompleted'
  >,
  drivers: readonly Driver[] | undefined
) {
  if (sessionType === 'Warmup') return true;
  if (sessionType !== 'Race') return false;
  if (racePhase(sessionType, sessionState) === 'grid') return true;
  if (sessionState !== SessionState.Racing || !drivers?.length) return false;
  return !drivers.some(
    (driver) =>
      !driver.CarIsPaceCar &&
      !driver.IsSpectator &&
      (carIdxLap[driver.CarIdx] >= 2 || carIdxLapCompleted[driver.CarIdx] >= 1)
  );
}

export const defaults = getWidgetDefaultConfig('startinggrid');
export const limits = {
  rows: [1, 15, 1],
  rowSeconds: [0.5, 10, 0.5],
  pageSeconds: [1, 30, 1],
  transition: [0.1, 3, 0.1],
  initialHold: [0, 20, 1],
  finalHold: [0, 20, 1],
  panelOpacity: [0, 100, 1],
  cardOpacity: [0, 100, 1],
  blur: [0, 40, 1],
} as const;
export function gridConfig(input?: Partial<StartingGridConfig>) {
  const c = { ...defaults, ...input };
  for (const key of Object.keys(limits) as (keyof typeof limits)[]) {
    const [min, max] = limits[key];
    c[key] = Number.isFinite(c[key])
      ? Math.min(max, Math.max(min, c[key]))
      : defaults[key];
  }
  c.rows = Math.round(c.rows);
  for (const key of ['panelColor', 'cardColor', 'poleColor'] as const)
    if (!/^#[0-9a-f]{6}$/i.test(c[key])) c[key] = defaults[key];
  return c;
}
export interface Entry {
  id: number;
  position: number;
  classPosition: number;
  key: string;
  label: string;
  color: number;
  name: string;
  team: string;
  number: string;
  pole: boolean;
  result: string;
}
export function entries(
  drivers: Driver[] | undefined,
  results: SessionResults[] | undefined,
  excluded: ReadonlySet<number>,
  nicknames: boolean,
  t: Translate
) {
  const roster = new Map(drivers?.map((d) => [d.CarIdx, d]));
  const zeroBased = results?.some((r) => r.Position === 0);
  const ordered = results
    ?.filter((r) => {
      const d = roster.get(r.CarIdx);
      return (
        d &&
        !d.CarIsPaceCar &&
        !d.IsSpectator &&
        Number.isInteger(r.Position) &&
        r.Position >= 0
      );
    })
    .map((r) => (zeroBased ? { ...r, Position: r.Position + 1 } : r))
    .sort((a, b) => a.Position - b.Position);
  const field = competitorsOnly(ordered, excluded, drivers) ?? [];
  const poles = new Map<string, number>();
  const rows: Entry[] = [];
  for (const r of field) {
    const d = roster.get(r.CarIdx);
    if (!d) continue;
    const key = leagueClassKeyOf(d);
    const name = nicknames ? d.UserName : (d.SimUserName ?? d.UserName);
    const time = r.FastestTime > 0 ? r.FastestTime : r.Time;
    const pole = !poles.has(key);
    if (pole) poles.set(key, time);
    const best = poles.get(key) ?? 0;
    const result = !(time > 0 && Number.isFinite(time))
      ? t('noTime')
      : pole || !(best > 0) || time < best
        ? formatTime(time)
        : '+' + (time - best).toFixed(3);
    rows.push({
      id: d.CarIdx,
      position: r.Position,
      classPosition: r.ClassPosition + 1,
      key,
      label: d.CarClassShortName || t('classNumber', { number: d.CarClassID }),
      color: d.CarClassColor,
      name,
      team: d.TeamName,
      number: d.CarNumber,
      pole,
      result,
    });
  }
  return rows;
}
export interface Segment {
  start: number;
  duration: number;
  rows: Entry[];
  heading: string;
  first: number;
  travel: number;
  motion: number;
  hold: number;
  transition: number;
}
export function timeline(
  field: Entry[],
  c: StartingGridConfig,
  mine?: string,
  override?: string
) {
  const classes = new Map(field.map((r) => [r.key, r.label]));
  const selected =
    override ||
    (c.mode === 'mine'
      ? mine
      : c.mode === 'selected'
        ? c.selectedClass
        : undefined);
  const grouped = !!override || c.mode !== 'overall';
  const keys = selected
    ? [selected]
    : c.mode === 'classes'
      ? [...classes.keys()]
      : grouped
        ? []
        : [undefined];
  const pages: Segment[] = [];
  let total = 0;
  for (const key of keys) {
    const group = key ? field.filter((r) => r.key === key) : field;
    const size = c.effect === 'scroll' ? Math.max(1, group.length) : c.rows * 2;
    for (let i = 0; i < group.length; i += size) {
      const rows = group.slice(i, i + size);
      const travel = Math.max(0, Math.ceil(rows.length / 2) - c.rows);
      pages.push({
        rows,
        first: total,
        heading: key ? (classes.get(key) ?? '') : '',
        start: 0,
        duration: 0,
        travel,
        motion: travel * c.rowSeconds * 1000,
        hold: 0,
        transition: 0,
      });
      total += rows.length;
    }
  }
  let duration = 0;
  for (const [i, page] of pages.entries()) {
    page.start = duration;
    page.hold = (i === 0 ? c.initialHold : 0) * 1000;
    page.transition = i < pages.length - 1 ? c.transition * 1000 : 0;
    const dwell =
      c.effect === 'scroll' && page.travel ? 0 : c.pageSeconds * 1000;
    page.duration =
      page.hold +
      page.motion +
      dwell +
      page.transition +
      (i === pages.length - 1 ? c.finalHold * 1000 : 0);
    duration += page.duration;
  }
  return { pages, total, duration, classes, grouped };
}
export function frameAt(
  t: ReturnType<typeof timeline>,
  c: StartingGridConfig,
  state: GridPlayback,
  now: number
) {
  if (
    !t.total ||
    state.mode === 'hidden' ||
    (state.mode === 'auto' && !(c.automatic && state.gridding))
  )
    return;
  const elapsed =
    state.offset + (state.paused ? 0 : Math.max(0, now - state.started));
  const pausedAtEnd = state.paused && elapsed === t.duration;
  if (!pausedAtEnd && elapsed >= t.duration && c.finish === 'hide') return;
  const time =
    c.finish === 'loop' && !pausedAtEnd
      ? elapsed % t.duration
      : Math.min(elapsed, t.duration);
  const index = t.pages.findLastIndex((p) => p.start <= time);
  const page = t.pages[index];
  const local = time - page.start;
  const row = Math.floor(
    Math.min(
      page.travel,
      Math.max(0, local - page.hold) / (c.rowSeconds * 1000)
    )
  );
  const first = page.first + row * 2;
  const last = Math.min(first + c.rows * 2, page.first + page.rows.length);
  const next =
    row < page.travel
      ? page.hold + (row + 1) * c.rowSeconds * 1000
      : page.duration;
  const wait =
    state.paused || time === t.duration
      ? undefined
      : Math.max(1, Math.ceil(next - local));
  return { page, index, local, first, last, wait, row };
}
export function jump(
  t: ReturnType<typeof timeline>,
  c: StartingGridConfig,
  f: NonNullable<ReturnType<typeof frameAt>>,
  direction: number
) {
  const row = f.row + direction * c.rows;
  if ((direction > 0 && f.row < f.page.travel) || (direction < 0 && f.row > 0))
    return (
      f.page.start +
      f.page.hold +
      Math.min(f.page.travel, Math.max(0, row)) * c.rowSeconds * 1000
    );
  const target = t.pages[f.index + direction];
  if (!target)
    return direction < 0 ? 0 : f.page.start + f.page.hold + f.page.motion;
  return target.start + (direction < 0 ? target.hold + target.motion : 0);
}
