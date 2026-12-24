import type { Meta, StoryObj } from '@storybook/react-vite';
import { PitRejoinView } from './FuelPitRejoin';
import type { Prediction } from './usePitRejoin';

const prediction: Prediction = {
  state: 'ok',
  loss: 31.2,
  needed: true,
  inStop: false,
  uncertain: false,
  position: {
    classBefore: 4,
    classAfter: 7,
    overallBefore: 12,
    overallAfter: 16,
  },
  ahead: 1,
  behind: 2,
  aheadGap: 2.8,
  behindGap: 1.6,
};

export default {
  title: 'widgets/FuelCalculator/Pit rejoin',
  component: PitRejoinView,
  decorators: [
    (Story) => (
      <div className="w-[320px] bg-slate-800 text-white">
        <Story />
      </div>
    ),
  ],
  args: {
    drivers: [
      { CarIdx: 1, CarNumber: '24', UserName: 'Alex Morgan' },
      { CarIdx: 2, CarNumber: '12', UserName: 'Sam Lee' },
    ],
    prediction,
  },
} satisfies Meta<typeof PitRejoinView>;

type Story = StoryObj<typeof PitRejoinView>;
export const PitNow: Story = {};
export const InPitLane: Story = {
  args: {
    rejoinPosition: 'both',
    prediction: { ...prediction, inStop: true, loss: 12.6 },
  },
};
export const CloseCall: Story = {
  args: { prediction: { ...prediction, uncertain: true, behindGap: 0.3 } },
};

export const OptionalRepairs: Story = {
  args: {
    drivers: [
      { CarIdx: 1, CarNumber: '24', UserName: 'Alex Morgan' },
      { CarIdx: 2, CarNumber: '12', UserName: 'Sam Lee' },
      { CarIdx: 3, CarNumber: '88', UserName: 'Jamie Reed' },
      { CarIdx: 4, CarNumber: '35', UserName: 'Chris Park' },
    ],
    prediction: {
      ...prediction,
      inStop: true,
      loss: 114.2,
      position: {
        classBefore: 4,
        classAfter: 19,
        overallBefore: 12,
        overallAfter: 30,
      },
      ahead: 3,
      behind: 4,
      aheadGap: 3.2,
      behindGap: 5.7,
      leaveNow: { ...prediction, loss: 8.2 },
    },
  },
};
