import type { Meta, StoryObj } from '@storybook/react-vite';
import {
  ChannelSnapshotDecorator,
  TelemetryDecorator,
  trackStateStorySnapshot,
} from '@irdashies/storybook';
import { GarageCover } from './GarageCover';

const meta = {
  component: GarageCover,
  title: 'widgets/GarageCover',
  decorators: [
    TelemetryDecorator(),
    ChannelSnapshotDecorator({
      'track-state.snapshot': {
        ...trackStateStorySnapshot,
        isInGarage: true,
        isOnTrack: false,
      },
    }),
  ],
} satisfies Meta<typeof GarageCover>;

export default meta;
export const InGarage: StoryObj<typeof meta> = {};
