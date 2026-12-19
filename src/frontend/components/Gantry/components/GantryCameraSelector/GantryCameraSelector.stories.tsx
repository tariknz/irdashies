import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import {
  GantryCameraSelector,
  type CameraSelectorGroup,
  type GantryCameraSelectorProps,
} from './GantryCameraSelector';

const defaultGroups: CameraSelectorGroup[] = [
  { GroupNum: 1, GroupName: 'Nose' },
  { GroupNum: 2, GroupName: 'Gearbox' },
  { GroupNum: 3, GroupName: 'Roll Bar' },
  { GroupNum: 9, GroupName: 'Cockpit' },
  { GroupNum: 10, GroupName: 'Scenic' },
  { GroupNum: 11, GroupName: 'TV1' },
  { GroupNum: 12, GroupName: 'TV2' },
  { GroupNum: 13, GroupName: 'TV3' },
  { GroupNum: 15, GroupName: 'TV Mixed' },
  { GroupNum: 16, GroupName: 'Pit Lane' },
  { GroupNum: 19, GroupName: 'Chopper' },
  { GroupNum: 20, GroupName: 'Chase' },
  { GroupNum: 21, GroupName: 'Far Chase' },
  { GroupNum: 22, GroupName: 'Rear Chase' },
];

// Groups a user has set up in iRacing's camera tool, after the built-in ones.
const customGroups: CameraSelectorGroup[] = [
  ...defaultGroups,
  { GroupNum: 23, GroupName: 'Broadcast Wide' },
  { GroupNum: 24, GroupName: 'Turn 1 Grandstand Low Angle' },
];

/** Moves the highlight on click, the way the sim's camera.state echo does. */
const Interactive = ({
  activeGroupNum,
  onSelect,
  ...props
}: GantryCameraSelectorProps) => {
  const [active, setActive] = useState(activeGroupNum);
  return (
    <GantryCameraSelector
      {...props}
      activeGroupNum={active}
      onSelect={(groupNum) => {
        setActive(groupNum);
        onSelect(groupNum);
      }}
    />
  );
};

const meta: Meta<typeof GantryCameraSelector> = {
  component: GantryCameraSelector,
  title: 'widgets/Gantry/components/GantryCameraSelector',
  parameters: { layout: 'fullscreen' },
  argTypes: {
    side: { control: 'inline-radio', options: ['left', 'right'] },
    activeGroupNum: { control: 'number' },
    onSelect: { action: 'selected' },
  },
  args: { side: 'right', activeGroupNum: 11, groups: defaultGroups },
  render: (args) => (
    <Interactive key={`${args.activeGroupNum}-${args.side}`} {...args} />
  ),
  decorators: [
    (Story, context) => (
      <div
        className={`flex h-[560px] w-[720px] bg-settings-page text-white ${
          context.args.side === 'left' ? 'flex-row' : 'flex-row-reverse'
        }`}
      >
        <Story />
        <div className="flex flex-1 items-center justify-center text-sm text-slate-500">
          Gantry view
        </div>
      </div>
    ),
  ],
};
export default meta;

type Story = StoryObj<typeof GantryCameraSelector>;

/** The session's built-in groups, with TV1 active. */
export const Default: Story = {};

/** A user's own camera groups are listed after the built-in ones. */
export const CustomCameras: Story = {
  args: { groups: customGroups, activeGroupNum: 24 },
};

/** On the left edge, so the selected rule faces the view on the right. */
export const LeftSide: Story = {
  args: { side: 'left', activeGroupNum: 21 },
};

/** Before the sim reports a camera, nothing is highlighted. */
export const NoActiveCamera: Story = {
  args: { activeGroupNum: null },
};
