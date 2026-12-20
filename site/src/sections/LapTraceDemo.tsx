import { memo, useEffect, useRef, useState } from 'react';
import { Pause, Play } from '@phosphor-icons/react';
import type corners from './lapTraceCorners.json';

// Road Atlanta, BMW M4 GT3. Laps 3 and 7 from one session. Only the
// 500 m extracts are shipped, sampled every 2.5 m for the display. The
// comparisons use the original 60 Hz samples and a 1% pedal threshold.
type Corner = (typeof corners)[number];
const pedals = [
  { key: 'brake', best: 'bestBrakeTrace', color: '#ff515b' },
  { key: 'throttle', best: 'bestThrottleTrace', color: '#26e6a0' },
] as const;

const stepM = 2.5;
const lastIndex = 500 / stepM;
const startIndex = 96;

function Circuit({ start, position }: { start: number; position: number }) {
  return (
    <svg
      viewBox="-3 -3 190 116"
      aria-hidden="true"
      className="w-12 min-[375px]:w-16 sm:w-24"
    >
      <path
        id="lap-circuit"
        pathLength="4056.9"
        d="M176 33V72Q176 85 162 87C152 88 146 82 136 85S126 79 117 80S97 89 89 78Q78 79 72 74Q70 72 66 75L29 97Q14 110 7 94Q4 87 13 83L44 66L81 37Q90 29 101 25L129 17Q134 16 135 9Q136 5 142 6Q156 3 163 10L173 17Q176 20 176 26Z"

        strokeLinejoin="round"
        fill="none"
      />
      <use href="#lap-circuit" strokeWidth="4.5" stroke="#94a3b8" />
      <use
        href="#lap-circuit"
        stroke="#ff515b"
        strokeWidth="6"
        strokeDasharray="500 4057"
        strokeDashoffset={-start}
      />
      <use
        href="#lap-circuit"
        stroke="white"
        strokeWidth="13"
        strokeLinecap="round"
        strokeDasharray="0.1 4057"
        strokeDashoffset={-(start + position * stepM)}
      />
    </svg>
  );
}

function path(values: number[]) {
  return values
    .map((value, i) => (i ? 'L' : 'M') + i + ' ' + (100 - value))
    .join('');
}

const PedalPlot = memo(function PedalPlot({ corner }: { corner: Corner }) {
  return (
    <svg
      viewBox="0 0 200 100"
      preserveAspectRatio="none"
      aria-hidden="true"
      className="absolute inset-0 h-full w-full overflow-visible"
    >
      <defs>
        {pedals.map(({ key, color }) => (
          <linearGradient id={'lap-' + key} key={key} x2="0" y2="1">
            <stop stopColor={color} stopOpacity=".32" />
            <stop offset="1" stopColor={color} stopOpacity=".02" />
          </linearGradient>
        ))}
      </defs>
      <path
        d="M0 0H200 M0 25H200 M0 50H200 M0 75H200 M0 100H200 M0 0V100 M40 0V100 M80 0V100 M120 0V100 M160 0V100 M200 0V100"
        stroke="#334155"
        strokeOpacity=".65"
        vectorEffect="non-scaling-stroke"
      />
      {pedals.map(({ key, best, color }) => {
        const trace = path(corner[key]);
        return (
          <g key={key} strokeLinejoin="round">
            <path d={trace + 'V100H0Z'} fill={'url(#lap-' + key + ')'} />
            <path
              d={path(corner[best])}
              fill="none"
              stroke={color}
              strokeDasharray="5 5"
              strokeWidth="2"
              opacity=".85"
              vectorEffect="non-scaling-stroke"
            />
            <path
              d={trace}
              fill="none"
              stroke={color}
              strokeWidth="2.5"
              vectorEffect="non-scaling-stroke"
            />
          </g>
        );
      })}
    </svg>
  );
});

function usePlayback(corner: Corner) {
  const panel = useRef<HTMLDivElement>(null);
  const [playing, setPlaying] = useState(
    () => !matchMedia('(prefers-reduced-motion: reduce)').matches
  );
  const [visible, setVisible] = useState(false);
  const [position, setPosition] = useState(startIndex);
  const elapsed = useRef(corner.ms[startIndex]);

  useEffect(() => {
    const element = panel.current;
    if (!element) return;
    let onScreen = !window.IntersectionObserver;
    const sync = () => {
      const active = onScreen && !document.hidden;
      setVisible(active);
    };
    const observer =
      window.IntersectionObserver &&
      new IntersectionObserver(([entry]) => {
        onScreen = entry.isIntersecting;
        sync();
      });
    observer?.observe(element);
    document.addEventListener('visibilitychange', sync);
    sync();
    return () => {
      observer?.disconnect();
      document.removeEventListener('visibilitychange', sync);
    };
  }, []);

  useEffect(() => {
    if (!playing || !visible) return;
    let last = performance.now();
    let request: number;
    const ms = corner.ms;
    const tick = (now: number) => {
      request = requestAnimationFrame(tick);
      if (now - last < 1000 / 30) return;
      elapsed.current = (elapsed.current + now - last) % ms[ms.length - 1];
      last = now;
      const i = ms.findIndex((t) => t > elapsed.current) - 1;
      setPosition(i + (elapsed.current - ms[i]) / (ms[i + 1] - ms[i]));
    };
    request = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(request);
  }, [corner, playing, visible]);

  function toggle() {
    setPlaying(!playing);
  }

  function seek(index: number) {
    setPlaying(false);
    elapsed.current = corner.ms[index];
    setPosition(index);
  }

  return { panel, playing, position, toggle, seek };
}

const controls =
  'inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-md bg-slate-800 text-sm font-bold text-slate-200 transition-colors hover:bg-slate-700 hover:text-white';

export default function LapTraceDemo({ corner }: { corner: Corner }) {
  const { panel, playing, position, toggle, seek } = usePlayback(corner);
  const index = Math.round(position);
  const gear = corner.gear.findLast(([at]) => at <= index)?.[1];
  return (
    <div
      ref={panel}
      className="rounded-xl border border-slate-700 bg-linear-to-br from-slate-900 to-[#070e1c] px-4 pt-4 text-white tabular-nums shadow-xl sm:px-6 sm:pt-5"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-[375px]:gap-3">
          <Circuit start={corner.startM} position={position} />
          <div>
            <h3 className="text-sm font-bold sm:text-lg">Road Atlanta</h3>
            <p className="text-xs text-slate-400 sm:text-sm">BMW M4 GT3</p>
          </div>
        </div>
        <div className="flex items-center gap-2 sm:gap-4">
          <span className="whitespace-nowrap text-xl font-bold sm:text-3xl">
            {corner.speed[index]}{' '}
            <span className="text-xs font-medium text-slate-400 sm:text-sm">
              km/h
            </span>
          </span>
          <span
            aria-label={'Gear ' + gear}
            className="grid size-8 place-content-center rounded-md border border-slate-600 bg-slate-800 text-lg font-bold sm:size-10 sm:text-2xl"
          >
            {gear}
          </span>
        </div>
      </div>
      <div className="mt-5 flex items-center gap-3 text-xs font-medium sm:gap-5 sm:text-sm">
        <span className="flex items-center gap-1.5">
          <span className="h-0.5 w-4 bg-[#ff515b]" />
          Brake{' '}
          <span className="hidden w-10 text-[#ff7078] min-[375px]:inline">
            {corner.brake[index]}%
          </span>
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-0.5 w-4 bg-[#26e6a0]" />
          Throttle{' '}
          <span className="hidden w-10 text-[#26e6a0] min-[375px]:inline">
            {corner.throttle[index]}%
          </span>
        </span>
        <span className="ml-auto flex items-center gap-1.5 text-slate-300">
          <span className="w-4 border-t-2 border-dashed" />
          Best lap <span className="hidden sm:inline">1:19.913</span>
        </span>
      </div>
      <div className="relative mt-4 h-32 focus-within:outline-2 focus-within:outline-offset-4 focus-within:outline-slate-400 sm:h-40">
        <PedalPlot corner={corner} />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 origin-right bg-slate-950/40"
          style={{ transform: 'scaleX(' + (1 - position / lastIndex) + ')' }}
        />
        <div
          className="pointer-events-none absolute inset-y-0 w-px bg-white shadow-[0_0_9px_white]"
          style={{ left: (position / lastIndex) * 100 + '%' }}
        >
          <span className="absolute -top-1.5 -left-1 size-0 border-x-[4.5px] border-t-[6px] border-transparent border-t-white" />
          {pedals.map(({ key, color }) => (
            <span
              key={key}
              className="absolute left-1/2 size-2.5 -translate-x-1/2 translate-y-1/2 rounded-full border-2 border-white"
              style={{ bottom: corner[key][index] + '%', background: color }}
            />
          ))}
        </div>
        <input
          type="range"
          min="0"
          max={lastIndex}
          value={index}
          onChange={(e) => seek(e.currentTarget.valueAsNumber)}
          aria-label="Position through the corner"
          aria-valuetext={
            Math.round(position * stepM) +
            ' metres, ' +
            corner.speed[index] +
            ' kilometres per hour, gear ' +
            gear
          }
          className="absolute inset-0 m-0 h-full w-full cursor-ew-resize appearance-none bg-transparent opacity-0"
        />
      </div>
      <div className="mt-2 flex justify-between text-[11px] text-slate-400 sm:text-xs">
        {[0, 100, 200, 300, 400, 500].map((m) => (
          <span key={m}>{m} m</span>
        ))}
      </div>
      <dl className="mt-4 grid grid-cols-3 border-y border-slate-700/80 py-4 text-xs text-slate-400 sm:text-sm">
        <div>
          <dt>Brake point</dt>
          <dd className="mt-1 text-base font-bold text-white sm:text-2xl">
            {corner.earlyM} m{' '}
            <span className="text-xs font-medium sm:text-sm">earlier</span>
          </dd>
        </div>
        <div className="text-center">
          <dt>Min speed Δ</dt>
          <dd className="mt-1 text-base font-bold text-white sm:text-2xl">
            −{Math.abs(corner.minSpeedDiff)}{' '}
            <span className="text-xs font-medium sm:text-sm">km/h</span>
          </dd>
        </div>
        <div className="text-right">
          <dt>Time lost</dt>
          <dd className="mt-1 text-base font-bold text-red-400 sm:text-2xl">
            +{corner.delta.toFixed(2)} s
          </dd>
        </div>
      </dl>
      <div className="flex items-center justify-between gap-1 py-2">
        <button
          type="button"
          aria-label={playing ? 'Pause lap trace' : 'Play lap trace'}
          onClick={toggle}
          className={controls + ' w-11'}
        >
          {playing ? (
            <Pause size={20} weight="fill" />
          ) : (
            <Play size={20} weight="fill" />
          )}
        </button>
        <span className="mr-auto pl-1 text-xs text-slate-400 sm:text-sm">
          Lap 3 <span className="hidden min-[365px]:inline">· 1:21.260</span>
        </span>
        <span className="text-xs text-slate-400 sm:text-sm">
          Drag to inspect
        </span>
      </div>
    </div>
  );
}
