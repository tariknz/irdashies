import type { Meta, StoryObj } from '@storybook/react-vite';
import { NO_CORNER_SPEEDS } from '../hooks/cornerSpeedTracker';
import { CornerSpeedsPanel } from './CornerSpeedsPanel';

const meta: Meta<typeof CornerSpeedsPanel> = {
  component: CornerSpeedsPanel,
  title: 'widgets/DeltaSpeed/components/CornerSpeedsPanel',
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
