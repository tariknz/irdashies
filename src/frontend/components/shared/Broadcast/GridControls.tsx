import { useT } from '@irdashies/i18n';
import { useWidgetOfType } from '@irdashies/domain/widgetInstance';
import type { GridCommand } from '@irdashies/types';
import {
  useGrid,
  type Presentation,
} from '@irdashies/domain/broadcast/useGrid';
import { jump } from '@irdashies/domain/broadcast/gridModel';

export function GridPanel({
  view,
  send,
}: {
  view: Presentation;
  send: (command: GridCommand) => void;
}) {
  const t = useT('widgets/startinggrid');
  if (!view.available) return null;
  const { t: timeline, c, frame, state } = view;
  const paused = state?.paused;
  const button =
    'h-8 min-w-[72px] shrink-0 whitespace-nowrap rounded border border-slate-600 bg-slate-800 px-1 py-1 text-center font-semibold hover:bg-slate-700 disabled:opacity-40';
  return (
    <section
      aria-label={t('settings.page.title')}
      className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white"
    >
      <strong className="mr-1">{t('settings.page.title')}</strong>
      <span
        className={
          'min-w-[68px] shrink-0 rounded py-1 text-center ' +
          (frame ? 'bg-red-600 font-bold' : 'text-slate-400')
        }
      >
        {frame
          ? t('controls.onAir')
          : timeline.total
            ? t('controls.standby')
            : t('controls.empty')}
      </span>
      <span className="min-w-[96px] shrink-0 whitespace-nowrap text-center tabular-nums">
        {frame &&
          t('controls.range', {
            first: frame.first + 1,
            last: frame.last,
            total: timeline.total,
          })}
      </span>
      <button
        className={button}
        disabled={!frame && !timeline.total}
        onClick={() => send({ action: frame ? 'hide' : 'show' })}
      >
        {frame ? t('settings.hide') : t('controls.show')}
      </button>
      <button
        className={button}
        disabled={!frame}
        onClick={() => send({ action: paused ? 'resume' : 'pause' })}
      >
        {paused ? t('controls.play') : t('controls.pause')}
      </button>
      <button
        className={button}
        disabled={!timeline.total}
        onClick={() => send({ action: 'restart' })}
      >
        {t('controls.restart')}
      </button>
      {[-1, 1].map((dir) => (
        <button
          key={dir}
          className={button}
          disabled={
            !frame ||
            (dir < 0 ? frame.first === 0 : frame.last === timeline.total)
          }
          onClick={() =>
            frame &&
            send({ action: 'seek', offset: jump(timeline, c, frame, dir) })
          }
        >
          {dir < 0 ? t('controls.previous') : t('controls.next')}
        </button>
      ))}
      <select
        className="h-8 w-[140px] shrink-0 rounded border border-slate-600 bg-slate-800 px-2 py-1"
        aria-label={t('controls.class')}
        value={state?.classKey ?? ''}
        onChange={(e) => send({ action: 'class', classKey: e.target.value })}
      >
        <option value="">{t('controls.configured')}</option>
        {[...timeline.classes].map(([k, name]) => (
          <option key={k} value={k}>
            {name}
          </option>
        ))}
      </select>
      <button
        className={button + ' aria-pressed:border-red-400'}
        aria-pressed={state?.mode === 'auto'}
        onClick={() => send({ action: 'auto' })}
      >
        {t('controls.auto')}
      </button>
    </section>
  );
}
function Controls() {
  const view = useGrid();
  return (
    <GridPanel
      view={view}
      send={(command) => void window.raceControlBridge?.gridCommand?.(command)}
    />
  );
}
export function GridControls() {
  return useWidgetOfType('startinggrid')?.enabled ? <Controls /> : null;
}
