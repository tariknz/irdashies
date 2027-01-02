import type { Meta, StoryObj } from '@storybook/react-vite';
import {
  TelemetryDecorator,
  ChannelSnapshotDecorator,
  trackStateStorySnapshot,
} from '@irdashies/storybook';
import { WithWidgetDemo } from '@irdashies/frontend/widgetDemo/demoable';
import { FuelCalculator } from './FuelCalculator';
import fuelDemo from './widgetDemo';

export default {
  title: 'widgets/FuelCalculator/Demo data',
  component: FuelCalculator,
  args: { showOnlyWhenOnTrack: false },
  decorators: [
    TelemetryDecorator(),
    ChannelSnapshotDecorator({
      'track-state.snapshot': trackStateStorySnapshot,
    }),
    (Story) => (
      <WithWidgetDemo demo={fuelDemo}>
        <div className="h-[520px] w-[300px]">
          <Story />
        </div>
      </WithWidgetDemo>
    ),
  ],
} satisfies Meta<typeof FuelCalculator>;

export const Default: StoryObj<typeof FuelCalculator> = {};
