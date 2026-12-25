import type { Meta, StoryObj } from '@storybook/react-vite';
import { useEffect, useState } from 'react';
import { useSessionStore } from '@irdashies/context';
import {
  getWidgetDefaultConfig,
  type ChannelBridge,
  type InputWidgetSettings,
  type Session,
} from '@irdashies/types';
import { InputContainer } from '../InputContainer/InputContainer';
import { NO_CORNER_SPEEDS } from './cornerSpeedTracker';
import { InputCornerSpeedsDisplay } from './InputCornerSpeedsDisplay';

const meta: Meta<typeof InputCornerSpeedsDisplay> = {
  component: InputCornerSpeedsDisplay,
  title: 'widgets/Input/components/InputCornerSpeeds',
  render: (args) => (
    <div className="h-23 w-16 bg-slate-800 p-2">
      <InputCornerSpeedsDisplay {...args} />
    </div>
  ),
  args: {
    unit: 'km/h',
    speeds: {
      max: { current: 197 / 3.6, previous: 196 / 3.6 },
      min: { current: 124 / 3.6, previous: 127 / 3.6 },
    },
  },
};
export default meta;

type Story = StoryObj<typeof InputCornerSpeedsDisplay>;

export const Primary: Story = {};
export const ColoredByPreviousLap: Story = { args: { colorComparison: true } };
export const FirstLap: Story = { args: { speeds: NO_CORNER_SPEEDS } };

const LENGTH_M = 1500;
const CORNERS = [
  { apexM: 400, speed: 34 },
  { apexM: 800, speed: 48 },
  { apexM: 1250, speed: 25 },
];

/** A short lap of three corners, a little different each time round. */
const speedOn = (distanceM: number, lap: number) =>
  Math.min(
    62,
    ...CORNERS.flatMap(({ apexM, speed }, i) => {
      const apex = speed + 2 * Math.sin(lap * 2.4 + i);
      return [-LENGTH_M, 0, LENGTH_M].map((offset) => {
        const away = distanceM - apexM - offset;
        return Math.sqrt(apex ** 2 + 2 * (away < 0 ? -14 : 7) * away);
      });
    })
  );

/** Drives the real widget parts: the same channels, on a made-up lap. */
const createLapBridge = () => {
  const listeners = new Map<string, Set<(payload: never) => void>>();
  const send = (channel: string, payload: object) =>
    listeners.get(channel)?.forEach((listener) => listener(payload as never));
  let distanceM = 0;
  let sessionTime = 0;
  let speed = 50;
  let controls = {
    brake: 0,
    throttle: 1,
    gear: 5,
    speed,
    steeringWheelAngle: 0,
  };
  return {
    bridge: {
      subscribe: (channel: string, listener: (payload: never) => void) => {
        const channelListeners = listeners.get(channel) ?? new Set();
        listeners.set(channel, channelListeners.add(listener));
        return () => channelListeners.delete(listener);
      },
    } as unknown as ChannelBridge,
    step: () => {
      const lapM = distanceM % LENGTH_M;
      const next = speedOn(lapM, Math.floor(distanceM / LENGTH_M));
      const slowing = next < speed;
      const ease = (from: number, to: number) => from + (to - from) * 0.15;
      speed = next;
      controls = {
        brake: ease(controls.brake, slowing ? 0.8 : 0),
        throttle: ease(controls.throttle, slowing ? 0 : 1),
        gear: Math.min(6, 1 + Math.floor(speed / 11)),
        speed,
        steeringWheelAngle: ease(
          controls.steeringWheelAngle,
          speed < 50 ? 0.8 : 0
        ),
      };
      send('lap-trace.sample', {
        sessionTime,
        lapDistPct: lapM / LENGTH_M,
        speed,
        onPitRoad: false,
        isOnTrack: true,
        sessionNum: 0,
      });
      sessionTime += 1 / 60;
      distanceM += speed / 60;
      return controls;
    },
  };
};

const settings: InputWidgetSettings['config'] = {
  ...getWidgetDefaultConfig('input'),
  layoutTree: {
    id: 'root',
    type: 'split',
    direction: 'row',
    children: (
      [
        ['trace', 4],
        ['cornerSpeeds', 1],
        ['bar', 1],
        ['gear', 1],
        ['steer', 1],
      ] as const
    ).map(([id, weight]) => ({
      id,
      type: 'box',
      direction: 'col',
      widgets: [id],
      weight,
    })),
  },
};
const kmhSettings = {
  ...settings,
  gear: { ...settings.gear, unit: 'km/h' as const },
};

const LiveLap = () => {
  const [lap] = useState(createLapBridge);
  const [controls, setControls] = useState(lap.step);
  // Children read the bridge while rendering, so it has to be there first.
  window.channelBridge = lap.bridge;
  useEffect(() => {
    useSessionStore.getState().setSession({
      WeekendInfo: { TrackLength: `${LENGTH_M / 1000} km` },
    } as Session);
    const timer = setInterval(() => setControls(lap.step()), 1000 / 60);
    return () => {
      clearInterval(timer);
      Reflect.deleteProperty(window, 'channelBridge');
    };
  }, [lap]);

  return (
    <div className="h-23 w-120">
      <InputContainer
        brake={controls.brake}
        throttle={controls.throttle}
        clutch={0}
        gear={controls.gear}
        speed={controls.speed}
        steer={controls.steeringWheelAngle}
        settings={kmhSettings}
      />
    </div>
  );
};

/** In the Input widget. Previous-lap speeds start on the second lap. */
export const InLayout: Story = {
  render: () => <LiveLap />,
};
