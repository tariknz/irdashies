import React, { useEffect, useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { FlagDisplay } from './Flag';
import type { FlagName } from '@irdashies/utils/getFlag';

const meta: Meta<typeof FlagDisplay> = {
  title: 'widgets/Flag',
  component: FlagDisplay,
};

export default meta;

type Story = StoryObj<typeof FlagDisplay>;

const FLAG_COLORS: Record<FlagName, string> = {
  none: 'text-slate-500',
  green: 'text-green-500',
  yellow: 'text-yellow-400',
  blue: 'text-blue-500',
  white: 'text-white',
  red: 'text-red-500',
  black: 'text-white',
  meatball: 'text-orange-500',
  checkered: 'text-white',
  debris: 'text-yellow-400',
  disqualified: 'text-red-500',
};

export const AllStates: Story = {
  render: () => (
    <div className="flex flex-col gap-4 w-full">
      {(Object.keys(FLAG_COLORS) as FlagName[]).map((flag) => (
        <div key={flag} className="flex items-start gap-4">
          <div style={{ width: 360 }}>
            <FlagDisplay
              flag={flag}
              textColor={FLAG_COLORS[flag]}
              showLabel={true}
              matrixSize={8}
            />
          </div>
          <div style={{ width: 360 }}>
            <FlagDisplay
              flag={flag}
              textColor={FLAG_COLORS[flag]}
              showLabel={true}
              matrixSize={16}
            />
          </div>
          <div style={{ width: 360 }}>
            <FlagDisplay
              flag={flag}
              textColor={FLAG_COLORS[flag]}
              showLabel={true}
              matrixSize={1}
            />
          </div>
        </div>
      ))}
    </div>
  ),
};

// -------- Interactive Story with animation options --------
interface InteractiveFlagArgs {
  flag: FlagName;
  matrixMode: '8x8' | '16x16' | 'uniform';
  showLabel: boolean;
  animate: boolean;
  blinkPeriod: number;
  enableGlow: boolean;
}

const FlagWrapper: React.FC<InteractiveFlagArgs> = ({
  flag,
  matrixMode,
  showLabel,
  animate,
  blinkPeriod,
  enableGlow,
}) => {
  // Always call useState first — initial state true
  const [on, setOn] = useState(true);

  // useEffect is always called
  useEffect(() => {
    if (!animate) return; // exit early, but hook is still called

    const periodMs = Math.max(100, Math.floor(blinkPeriod * 1000));
    const id = setInterval(() => setOn((v) => !v), periodMs);
    return () => clearInterval(id);
  }, [animate, blinkPeriod]);

  const displayFlag = animate && !on ? 'none' : flag;
  const textColor = FLAG_COLORS[displayFlag];
  const matrixSize = matrixMode === '8x8' ? 8 : matrixMode === '16x16' ? 16 : 1;

  return (
    <div style={{ width: 420 }}>
      <FlagDisplay
        flag={displayFlag}
        textColor={textColor}
        showLabel={showLabel}
        matrixSize={matrixSize}
        enableGlow={enableGlow}
      />
    </div>
  );
};

export const Interactive: StoryObj<typeof FlagWrapper> = {
  argTypes: {
    flag: { control: 'select', options: Object.keys(FLAG_COLORS) },
    matrixMode: { control: 'select', options: ['8x8', '16x16', 'uniform'] },
    showLabel: { control: 'boolean' },
    animate: { control: 'boolean' },
    blinkPeriod: { control: { type: 'number', min: 0.1, step: 0.1 } },
    enableGlow: { control: 'boolean' },
  },
  args: {
    flag: 'yellow',
    matrixMode: '16x16',
    showLabel: true,
    animate: false,
    blinkPeriod: 0.5,
    enableGlow: true,
  },
  render: (args) => <FlagWrapper {...args} />,
};
