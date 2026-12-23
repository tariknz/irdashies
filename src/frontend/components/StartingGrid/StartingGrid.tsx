import { memo, useLayoutEffect, useRef } from 'react';
import type { Entry, Segment } from '@irdashies/domain/broadcast/gridModel';
import {
  useGrid,
  type Presentation,
} from '@irdashies/domain/broadcast/useGrid';

const tint = (color: string, opacity: number) =>
  color +
  Math.round(opacity * 2.55)
    .toString(16)
    .padStart(2, '0');
const pitch = 72;
const Card = memo(function Card({
  r,
  c,
  grouped,
  multiclass,
}: {
  r: Entry;
  c: Presentation['c'];
  grouped: boolean;
  multiclass: boolean;
}) {
  const color = '#' + (r.color & 0xffffff).toString(16).padStart(6, '0');
  const number = grouped ? r.classPosition : r.position;
  return (
    <div
      className="flex h-16 min-w-0 overflow-hidden rounded-md text-white tabular-nums"
      style={{ backgroundColor: tint(c.cardColor, c.cardOpacity) }}
    >
      <div
        className="grid min-w-13 shrink-0 place-items-center px-3 text-2xl font-bold"
        style={{
          backgroundColor: r.pole
            ? c.poleColor
            : tint('#38414e', c.cardOpacity),
        }}
      >
        {number > 0 ? number : '–'}
      </div>
      <div className="flex min-w-0 flex-1 flex-col justify-center gap-1 px-3 text-sm leading-5">
        <div className="flex items-center gap-2">
          {multiclass && !grouped && (
            <span
              title={r.label}
              className="h-3 w-1 shrink-0 rounded-sm"
              style={{ backgroundColor: color }}
            />
          )}
          <span className="min-w-0 flex-1 truncate font-bold uppercase">
            {r.name}
          </span>
          <span className="text-white/70">#{r.number}</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-white/70">
            {r.team}
          </span>
          <span
            className="shrink-0 font-bold"
            style={
              r.pole
                ? {
                    color: 'color-mix(in srgb, ' + c.poleColor + ' 58%, white)',
                  }
                : undefined
            }
          >
            {r.result}
          </span>
        </div>
      </div>
    </div>
  );
});
function Sheet({
  page,
  view,
  incoming = false,
}: {
  page: Segment;
  view: Presentation;
  incoming?: boolean;
}) {
  const { c, t, frame, state } = view;
  const layer = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const current = frame?.page;
  const local = frame?.local ?? 0;
  const paused = state?.paused;
  useLayoutEffect(() => {
    if (!current || !layer.current || !list.current) return;
    const animations: Animation[] = [];
    function play(
      el: HTMLElement,
      frames: Keyframe[],
      duration: number,
      delay: number,
      easing: string
    ) {
      if (!el.animate) return;
      const a = el.animate(frames, { duration, delay, fill: 'both', easing });
      a.currentTime = local;
      if (paused) a.pause();
      animations.push(a);
    }
    if (!incoming && page.motion)
      play(
        list.current,
        [
          { transform: 'translateY(0)' },
          { transform: 'translateY(-' + page.travel * pitch + 'px)' },
        ],
        page.motion,
        page.hold,
        'linear'
      );
    if (current.transition) {
      const frames =
        c.effect === 'fade'
          ? [{ opacity: 1 }, { opacity: 0 }]
          : [
              { transform: 'translateY(0)' },
              { transform: 'translateY(-100%)' },
            ];
      if (incoming) {
        if (c.effect === 'fade') frames.reverse();
        else {
          frames[0] = { transform: 'translateY(100%)' };
          frames[1] = { transform: 'translateY(0)' };
        }
      }
      play(
        layer.current,
        frames,
        current.transition,
        current.duration - current.transition,
        'ease-in-out'
      );
    }
    return () => animations.forEach((a) => a.cancel());
  }, [c.effect, current, page, incoming, local, paused]);
  return (
    <div ref={layer} aria-hidden={incoming} className="absolute inset-0">
      {page.heading && (
        <div className="flex h-8 items-center gap-2 px-1 pb-2 text-sm font-bold tracking-wider text-white uppercase">
          <span
            className="h-3 w-1"
            style={{
              backgroundColor:
                '#' +
                (page.rows[0].color & 0xffffff).toString(16).padStart(6, '0'),
            }}
          />
          {page.heading}
        </div>
      )}
      <div
        className="overflow-hidden"
        style={{
          height: c.rows * pitch - 8 + (c.stagger ? pitch / 2 : 0),
          clipPath: c.stagger
            ? 'polygon(0 0,50% 0,50% 36px,100% 36px,100% 100%,50% 100%,50% calc(100% - 36px),0 calc(100% - 36px))'
            : undefined,
        }}
      >
        <div
          ref={list}
          className="grid grid-cols-2 gap-2"
          style={{ paddingBottom: c.stagger ? pitch / 2 : 0 }}
        >
          {page.rows.map((r, i) => (
            <div
              key={r.id}
              className="min-w-0"
              style={{
                transform: c.stagger && i % 2 ? 'translateY(36px)' : undefined,
              }}
            >
              <Card
                r={r}
                c={c}
                grouped={t.grouped}
                multiclass={t.classes.size > 1}
              />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
export function GridView({ view }: { view: Presentation }) {
  const { c, t, frame } = view;
  if (!frame) return null;
  const next = t.pages[frame.index + 1];
  return (
    <div
      className="w-full overflow-hidden rounded-lg p-2"
      style={{
        backgroundColor:
          c.surface === 'clear'
            ? 'transparent'
            : tint(c.panelColor, c.panelOpacity),
        backdropFilter:
          c.surface === 'blur' ? 'blur(' + c.blur + 'px)' : undefined,
      }}
    >
      <div
        className="relative overflow-hidden"
        style={{
          height:
            c.rows * pitch -
            8 +
            (c.stagger ? 36 : 0) +
            (frame.page.heading ? 32 : 0),
        }}
      >
        <Sheet key={frame.index} page={frame.page} view={view} />
        {next && (
          <Sheet key={frame.index + 1} page={next} incoming view={view} />
        )}
      </div>
    </div>
  );
}
export function StartingGrid() {
  return <GridView view={useGrid()} />;
}
