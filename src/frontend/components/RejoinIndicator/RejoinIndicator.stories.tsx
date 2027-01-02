import type { Meta, StoryObj } from '@storybook/react-vite';
import {
  ArrowCounterClockwiseIcon,
  PauseIcon,
  PlayIcon,
} from '@phosphor-icons/react';
import { useEffect, useState, type ComponentProps } from 'react';
import {
  CarLeftRight,
  getWidgetDefaultConfig,
  TrackLocation,
} from '@irdashies/types';
import { RejoinIndicatorDisplay } from './RejoinIndicator';
import { getRejoinGap } from './rejoinGap';
import { REJOIN_UPDATE_RATE_HZ } from './widgetRuntimeDefinition';
import scene from './rejoinScene.svg?no-inline';

const meta: Meta<typeof RejoinIndicatorDisplay> = {
  title: 'widgets/RejoinIndicator',
  component: RejoinIndicatorDisplay,
};

export default meta;

type Story = StoryObj<typeof RejoinIndicatorDisplay>;

const cars = [
  { pass: 1, y: 145 },
  { pass: 2, y: 154 },
  { pass: 3.2, y: 148 },
  { pass: 7.8, y: 149 },
];
const duration = 9.6;
const rate = REJOIN_UPDATE_RATE_HZ;

// Sample the real indicator at its live cadence. The cars move continuously
// at 150 pixels/s, so a 60-pixel car overlaps for 0.4s on each side.
const samples = Array.from({ length: duration * rate + 1 }, (_, tick) => {
  const deltas = cars.map(({ pass }) => (tick - pass * rate) / rate);
  const alongside = deltas.some((delta) => Math.abs(delta) < 0.4);
  return getRejoinGap(
    {
      focusCarIdx: 0,
      sessionNum: 0,
      version: tick,
      relativePcts: [0, ...deltas.map((delta) => delta / 100)],
      deltas: [0, ...deltas],
    },
    {
      sessionNum: 0,
      carIdxTrackSurface: [
        TrackLocation.OffTrack,
        ...cars.map(() => TrackLocation.OnTrack),
      ],
      carIdxOnPitRoad: Array(cars.length + 1).fill(false),
      carLeftRight: alongside ? CarLeftRight.CarLeft : CarLeftRight.Clear,
      privateQualifying: false,
    },
    0,
    -1,
    { ...getWidgetDefaultConfig('rejoin'), displayMode: 'closing-bar' }
  );
});

function PassingTraffic({
  displayMode,
}: Pick<ComponentProps<typeof RejoinIndicatorDisplay>, 'displayMode'>) {
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(1);
  useEffect(() => {
    if (!playing) return;
    let previous = performance.now();
    let frame: number;
    const advance = (now: number) => {
      const elapsed = Math.max(0, Math.min(now - previous, 100)) / 1000;
      previous = now;
      setTime((t) => (t + elapsed * speed) % duration);
      frame = requestAnimationFrame(advance);
    };
    frame = requestAnimationFrame(advance);
    return () => cancelAnimationFrame(frame);
  }, [playing, speed]);

  const gap = samples[Math.floor(time * rate)];
  return (
    <div className="mx-auto max-w-[900px]">
      <div className="relative overflow-hidden rounded-xl">
        <svg
          viewBox="0 0 720 302"
          aria-label="Three cars pass, followed by a gap before the fourth car"
        >
          <use href={`${scene}#track`} />
          {cars.map(({ pass, y }, i) => (
            <g
              key={pass}
              transform={`translate(${525 + (time - pass) * 150} ${y})`}
            >
              <use
                href={`${scene}#coupe`}
                color={i === 3 ? '#ffbb36' : '#52b4ff'}
              />
              <text
                x="-3"
                y="5"
                fontFamily="Arial"
                fontWeight="bold"
                fontSize="15"
                textAnchor="middle"
                fill="#091729"
              >
                {i + 1}
              </text>
            </g>
          ))}
        </svg>
        <div className="absolute top-[7%] left-1/2 w-[min(300px,85%)] -translate-x-1/2 drop-shadow-lg max-[500px]:top-[4%] max-[500px]:[&>div]:py-1 max-[500px]:[&>div]:text-sm">
          {gap && (
            <RejoinIndicatorDisplay gap={gap} displayMode={displayMode} />
          )}
        </div>
      </div>
      <div className="mt-2 flex items-center gap-2 text-sm text-white tabular-nums [&>button]:cursor-pointer [&>button]:rounded-lg [&>button]:bg-slate-800 [&>button]:p-2 [&>button:hover]:bg-slate-700">
        <button
          type="button"
          aria-label={playing ? 'Pause' : 'Play'}
          onClick={() => setPlaying(!playing)}
        >
          {playing ? (
            <PauseIcon size={18} weight="fill" />
          ) : (
            <PlayIcon size={18} weight="fill" />
          )}
        </button>
        <button
          type="button"
          aria-label="Replay"
          onClick={() => {
            setTime(0);
            setPlaying(true);
          }}
        >
          <ArrowCounterClockwiseIcon size={18} />
        </button>
        <input
          type="range"
          className="min-w-0 flex-1 cursor-pointer accent-white"
          aria-label="Time in seconds"
          min={0}
          max={duration}
          step={0.01}
          value={time}
          onChange={(event) => {
            setPlaying(false);
            setTime(event.target.valueAsNumber);
          }}
        />
        <output className="rounded bg-slate-800 px-2 py-1">
          {time.toFixed(1)} / {duration}s
        </output>
        <button
          type="button"
          className="w-12"
          aria-label="Toggle slow motion"
          onClick={() => setSpeed(speed === 1 ? 0.5 : 1)}
        >
          {speed}×
        </button>
      </div>
    </div>
  );
}

export const ThreeCarsThenAGap: Story = {
  name: 'Three cars then a gap',
  render: () => <PassingTraffic />,
  parameters: { controls: { disable: true } },
};

export const ClosingBar: Story = {
  render: () => <PassingTraffic displayMode="closing-bar" />,
  parameters: { controls: { disable: true } },
};

export const AllStates: Story = {
  render: () => (
    <div className="flex w-64 flex-col gap-4">
      <RejoinIndicatorDisplay gap={{ status: 'stop', cars: 3, seconds: 2.8 }} />
      <RejoinIndicatorDisplay
        gap={{ status: 'caution', cars: 1, seconds: 1.2 }}
      />
      <RejoinIndicatorDisplay gap={{ status: 'stop', cars: 1, seconds: 0 }} />
      <RejoinIndicatorDisplay gap={{ status: 'clear', seconds: 4.2 }} />
      <RejoinIndicatorDisplay gap={{ status: 'clear', seconds: null }} />
      <RejoinIndicatorDisplay gap={{ status: 'unknown' }} />
    </div>
  ),
};

export const Clear: Story = {
  args: { gap: { status: 'clear', seconds: 4.2 } },
};

export const Caution: Story = {
  args: { gap: { status: 'caution', cars: 1, seconds: 1.2 } },
};

export const DoNotRejoin: Story = {
  args: { gap: { status: 'stop', cars: 3, seconds: 2.8 } },
};
