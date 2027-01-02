import type { Meta, StoryObj } from '@storybook/react-vite';
import type { ComponentProps } from 'react';
import { useT } from '@irdashies/i18n';
import { DriverStatusBadges as Cell } from './DriverStatusBadges';

/** The cell with the texts its row gives it. */
const DriverStatusBadges = (props: Omit<ComponentProps<typeof Cell>, 't'>) => (
  <Cell {...props} t={useT('widgets/standings')} />
);

const meta: Meta<typeof DriverStatusBadges> = {
  component: DriverStatusBadges,
  title: 'widgets/Standings/components/DriverStatusBadges',
  decorators: [
    (Story) => (
      <div className="bg-slate-800 p-2 text-white inline-block">
        <Story />
      </div>
    ),
  ],
};

export default meta;
type Story = StoryObj<typeof DriverStatusBadges>;

export const DriveThrough: Story = {
  args: { penaltyKind: 'DT' },
};

export const StopGo: Story = {
  args: { penaltyKind: 'SG' },
};

/** LMU's mFinishStatus 1: the checkered flag, where the penalty badge goes. */
export const Finished: Story = {
  args: { finishState: 'FINISHED' },
};

/** LMU's mFinishStatus 2, written out like a penalty. */
export const DidNotFinish: Story = {
  args: { finishState: 'DNF' },
};

export const PitRequested: Story = {
  args: { pitRequested: true },
};

/** LMU's mFinishStatus 3, written out like a penalty. */
export const Disqualified: Story = {
  args: { finishState: 'DQ' },
};

/** The checkered flag beside a penalty the car still carries. */
export const FinishedWithPenalty: Story = {
  args: { finishState: 'FINISHED', penaltyKind: 'SG' },
};
