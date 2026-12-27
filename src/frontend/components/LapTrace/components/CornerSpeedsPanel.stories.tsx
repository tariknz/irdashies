import type { Meta, StoryObj } from '@storybook/react-vite';
import { useEffect, useState } from 'react';
import { TelemetryDecorator } from '@irdashies/storybook';
import { useLapTraceStore, useSessionStore } from '@irdashies/context';
import { hydrateLapTrace } from '@irdashies/utils/lapTrace/hydrateLapTrace';
import type { ChannelBridge, LayoutNode, Session } from '@irdashies/types';
import { makeSyntheticLapTrace } from '../fixtures/syntheticLap';
import { NO_CORNER_SPEEDS } from '../hooks/cornerSpeedTracker';
import { LapTrace } from '../LapTrace';
import { CornerSpeedsPanel } from './CornerSpeedsPanel';

const meta: Meta<typeof CornerSpeedsPanel> = {
  component: CornerSpeedsPanel,
  title: 'widgets/LapTrace/components/CornerSpeedsPanel',
  render: (args) => (
    <div className="flex h-23 w-16 bg-slate-800 p-2">
      <CornerSpeedsPanel {...args} />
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

type Story = StoryObj<typeof CornerSpeedsPanel>;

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

/** Feeds the real widget a made-up lap over the sample channel. */
const createLapBridge = () => {
  const listeners = new Set<(sample: object) => void>();
  let distanceM = 0;
  let sessionTime = 0;
  return {
    bridge: {
      subscribe: (channel: string, listener: (payload: object) => void) => {
        if (channel !== 'lap-trace.sample') return () => undefined;
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    } as unknown as ChannelBridge,
    step: () => {
      const lapM = distanceM % LENGTH_M;
      const speed = speedOn(lapM, Math.floor(distanceM / LENGTH_M));
      for (const listener of listeners) {
        listener({
          sessionTime,
          lapDistPct: lapM / LENGTH_M,
          speed,
          onPitRoad: false,
          isOnTrack: true,
          sessionNum: 0,
        });
      }
      sessionTime += 1 / 60;
      distanceM += speed / 60;
    },
  };
};

const layoutOf = (
  direction: 'row' | 'col',
  ...elements: string[]
): LayoutNode => ({
  id: 'root',
  type: 'split',
  direction,
  children: elements.map((id) => ({
    id,
    type: 'box',
    direction: 'col',
    widgets: [id],
  })),
});

const LiveLap = ({
  layoutTree,
  reference,
}: {
  layoutTree: LayoutNode;
  reference: boolean;
}) => {
  const [lap] = useState(createLapBridge);
  // The widget reads the bridge while rendering, so it has to be there first.
  window.channelBridge = lap.bridge;
  useEffect(() => {
    useSessionStore.getState().setSession({
      WeekendInfo: { TrackLength: `${LENGTH_M / 1000} km` },
    } as Session);
    const record = makeSyntheticLapTrace({ trackLengthM: 5000 });
    useLapTraceStore.setState({
      trackLengthM: record.trackLengthM,
      referenceLap: reference ? hydrateLapTrace(record) : null,
      referenceError: null,
    });
    const timer = setInterval(lap.step, 1000 / 60);
    return () => {
      clearInterval(timer);
      Reflect.deleteProperty(window, 'channelBridge');
    };
  }, [lap, reference]);

  return (
    <div className="h-[130px] w-[420px]">
      <LapTrace
        layoutTree={layoutTree}
        lastCornerSpeedUnit="km/h"
        showOnlyWhenOnTrack={false}
        carDistanceMOverride={340}
      />
    </div>
  );
};

// The widget reads its settings from the dashboard this provides.
const decorators = [TelemetryDecorator('/test-data/1735296198162')];

/** Beside the trace. Previous-lap speeds start on the second lap. */
export const BesideTrace: Story = {
  decorators,
  render: () => (
    <LiveLap layoutTree={layoutOf('row', 'plot', 'cornerSpeeds')} reference />
  ),
};
export const BelowTrace: Story = {
  decorators,
  render: () => (
    <LiveLap layoutTree={layoutOf('col', 'plot', 'cornerSpeeds')} reference />
  ),
};
export const EveryElement: Story = {
  decorators,
  render: () => (
    <LiveLap
      layoutTree={layoutOf(
        'row',
        'corners',
        'cornerSpeeds',
        'plot',
        'brakeCue'
      )}
      reference
    />
  ),
};
export const BeforeFirstReference: Story = {
  decorators,
  render: () => (
    <LiveLap
      layoutTree={layoutOf('row', 'plot', 'cornerSpeeds')}
      reference={false}
    />
  ),
};
export const Alone: Story = {
  decorators,
  render: () => (
    <LiveLap layoutTree={layoutOf('col', 'cornerSpeeds')} reference={false} />
  ),
};
