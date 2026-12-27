import type { Meta, StoryObj } from '@storybook/react-vite';
import { HeartRateSample } from './HeartRateSample';

export default {
  title: 'widgets/HeartRate/Sample',
  component: HeartRateSample,
  decorators: [
    (Story) => (
      <div className="h-28 w-64">
        <Story />
      </div>
    ),
  ],
  args: { bpm: 126 },
} satisfies Meta<typeof HeartRateSample>;

export const Default: StoryObj<typeof HeartRateSample> = {};
