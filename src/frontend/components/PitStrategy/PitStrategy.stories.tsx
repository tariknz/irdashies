import type { Meta, StoryObj } from '@storybook/react-vite';
import { StrategyView } from './StrategyView';
import { demo } from './demoData';

export default {
  title: 'widgets/PitStrategy',
  component: StrategyView,
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof StrategyView>;
type Story = StoryObj<typeof StrategyView>;
export const Broadcast: Story = { args: { data: demo, mode: 'class' } };
export const Relative: Story = { args: { data: demo, mode: 'relative' } };
