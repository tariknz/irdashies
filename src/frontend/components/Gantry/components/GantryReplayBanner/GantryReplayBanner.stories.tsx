import type { Meta, StoryObj } from '@storybook/react-vite';
import { useEffect, type ComponentProps } from 'react';
import { GantryReplayBanner } from './GantryReplayBanner';
import {
  useReplayContextStore,
  useReplayRebuildStore,
} from '@irdashies/context';
import { GantryChannelDecorator } from '@irdashies/storybook';

const meta: Meta<typeof GantryReplayBanner> = {
  component: GantryReplayBanner,
  args: { simulator: 'iracing' },
  title: 'widgets/Gantry/components/GantryReplayBanner',
  parameters: { layout: 'fullscreen' },
  argTypes: {
    provenance: {
      control: 'radio',
      options: ['reconstructed', 'archived', 'localNotArchived', 'foreign'],
      description: 'Where the loaded replay came from.',
    },
    onDismiss: { action: 'dismissed' },
  },
  decorators: [
    (Story) => (
      <div className="w-[900px] bg-slate-900 text-white">
        <Story />
      </div>
    ),
    GantryChannelDecorator(),
  ],
};
export default meta;

type Story = StoryObj<typeof GantryReplayBanner>;

/** Case A: irDashies recorded this event on this PC. */
export const Archived: Story = {
  args: { provenance: 'archived' },
};

/** Case B: this PC's user recorded the replay, but nothing was archived. */
export const LocalNotArchived: Story = {
  args: { provenance: 'localNotArchived' },
};

/** Case C: the replay came from another computer. */
export const Foreign: Story = {
  args: { provenance: 'foreign' },
};

const BothCaptures = (props: ComponentProps<typeof GantryReplayBanner>) => {
  useEffect(() => {
    const { snapshot, setSnapshot } = useReplayContextStore.getState();
    setSnapshot({ ...snapshot, hasBothCaptures: true });
    return () => setSnapshot(snapshot);
  }, []);
  return <GantryReplayBanner {...props} />;
};
export const Reconstructed: Story = {
  render: (args) => <BothCaptures {...args} />,
  args: { provenance: 'reconstructed' },
};

const ScanningReplayBanner = ({
  failed,
  ...props
}: ComponentProps<typeof GantryReplayBanner> & { failed?: boolean }) => {
  useEffect(() => {
    useReplayRebuildStore.getState().setSnapshot({
      status: failed
        ? {
            kind: 'interrupted',
            retry: 'finish',
            sessionIndex: 0,
            totalSessions: 1,
          }
        : {
            kind: 'sweeping',
            sessionNum: 0,
            sessionIndex: 0,
            totalSessions: 1,
            canFinishScan: true,
            lapsFound: 12,
          },
      version: 1,
    });
    return () =>
      useReplayRebuildStore.getState().setSnapshot({
        status: { kind: 'idle' },
        version: 0,
      });
  }, [failed]);
  return <GantryReplayBanner {...props} />;
};

export const Scanning: Story = {
  args: { provenance: 'foreign' },
  render: (args) => <ScanningReplayBanner {...args} />,
};

export const RetrySave: Story = {
  args: { provenance: 'foreign' },
  render: (args) => <ScanningReplayBanner {...args} failed />,
};
