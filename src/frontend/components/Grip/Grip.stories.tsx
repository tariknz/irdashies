import type { Meta, StoryObj } from '@storybook/react-vite';
import {
  ChannelSnapshotDecorator,
  TelemetryDecorator,
  trackStateStorySnapshot,
} from '@irdashies/storybook';
import { getWidgetDefaultConfig } from '@irdashies/types';
import { Grip } from './Grip';

const defaultConfig = getWidgetDefaultConfig('grip');

const driverControls = ChannelSnapshotDecorator({
  'track-state.snapshot': trackStateStorySnapshot,
  'driver-controls.snapshot': {
    // m/s^2: cornering right while braking.
    latAccel: -12,
    longAccel: -8,
    version: 1,
  },
});

const meta: Meta<typeof Grip> = {
  component: Grip,
  title: 'widgets/Grip',
  decorators: [TelemetryDecorator(), driverControls],
  args: {
    ...defaultConfig,
    showOnlyWhenOnTrack: false,
  },
  render: (args) => (
    <div className="h-65 w-65">
      <Grip {...args} />
    </div>
  ),
};
export default meta;

type Story = StoryObj<typeof Grip>;

export const Primary: Story = {};

export const CurrentOnly: Story = {
  args: { showEnvelope: false, showTrail: false },
};

export const HighGripCar: Story = {
  args: { maxG: 4 },
};
