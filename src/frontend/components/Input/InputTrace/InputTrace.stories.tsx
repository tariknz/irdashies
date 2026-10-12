import type { Meta, StoryObj } from '@storybook/react-vite';
import { InputTrace } from './InputTrace';
import { useEffect, useState } from 'react';
import { WidgetScale } from '@irdashies/domain/widgetPresentation/WidgetScale';

const meta: Meta<typeof InputTrace> = {
  component: InputTrace,
  title: 'widgets/Input/components/InputTrace',
  decorators: [
    (Story) => (
      <div className="w-[600px] h-[150px]">
        <Story />
      </div>
    ),
  ],
};
export default meta;

const Traces = ({ brakeAbsActive }: { brakeAbsActive: boolean }) => {
  const [throttle, setThrottle] = useState(0);
  const [brake, setBrake] = useState(0);
  const [clutch, setClutch] = useState(0);
  useEffect(() => {
    const interval = setInterval(() => {
      setThrottle((value) =>
        Math.max(0, Math.min(1, value + Math.random() * 0.1 - 0.05))
      );

      setBrake((value) =>
        Math.max(0, Math.min(1, value + Math.random() * 0.1 - 0.05))
      );

      setClutch((value) =>
        Math.max(0, Math.min(1, value + Math.random() * 0.1 - 0.05))
      );
    }, 1000 / 60);

    return () => clearInterval(interval);
  }, []);
  return (
    <InputTrace
      input={{
        brake,
        throttle,
        clutch,
        brakeAbsActive: brakeAbsActive ?? false,
      }}
      settings={{
        includeBrake: true,
        includeThrottle: true,
        includeClutch: true,
      }}
    />
  );
};

const YawRateTraceComponent = () => {
  const [yawRate, setYawRate] = useState(0);
  useEffect(() => {
    let t = 0;
    const interval = setInterval(() => {
      t += 1;
      // Oscillate with occasional spikes beyond +/-1.0 to show clamping.
      setYawRate(Math.sin(t / 20) * 1.3);
    }, 1000 / 60);

    return () => clearInterval(interval);
  }, []);
  return (
    <InputTrace
      input={{ yawRate }}
      settings={{
        includeBrake: false,
        includeThrottle: false,
        includeClutch: false,
        includeSteer: false,
        includeAbs: false,
        includeYawRate: true,
      }}
    />
  );
};

export const YawRateTrace: StoryObj<typeof YawRateTraceComponent> = {
  render: () => <YawRateTraceComponent />,
  name: 'Yaw Rate Trace',
};

export const Primary: StoryObj<typeof Traces> = {
  render: (args: { brakeAbsActive: boolean }) => (
    <Traces brakeAbsActive={args.brakeAbsActive} />
  ),
  args: {
    brakeAbsActive: false,
  } as { brakeAbsActive: boolean },
};

export const OutsideRange: StoryObj<typeof InputTrace> = {
  render: (args) => {
    const [input, setInput] = useState({
      brake: 2,
      throttle: -1,
      brakeAbsActive: false,
    });
    useEffect(() => {
      const interval = setInterval(() => {
        setInput(() => ({
          brake: args.input.brake ?? 0,
          throttle: args.input.throttle ?? 0,
          brakeAbsActive: args.input.brakeAbsActive ?? false,
        }));
      }, 1000 / 60);

      return () => clearInterval(interval);
    }, [args.input.brake, args.input.throttle, args.input.brakeAbsActive]);

    return (
      <InputTrace
        input={input}
        settings={{ includeBrake: true, includeThrottle: true }}
      />
    );
  },
  args: {
    input: {
      brake: 2,
      throttle: -1,
      brakeAbsActive: true,
    },
  },
};

const ConfigurableStrokeWidthComponent = ({
  strokeWidth,
}: {
  strokeWidth: number;
}) => {
  const [throttle, setThrottle] = useState(0);
  const [brake, setBrake] = useState(0);
  const [brakeAbsActive, setBrakeAbsActive] = useState(false);

  useEffect(() => {
    const interval = setInterval(() => {
      setThrottle((value) =>
        Math.max(0, Math.min(1, value + Math.random() * 0.1 - 0.05))
      );

      setBrake((value) =>
        Math.max(0, Math.min(1, value + Math.random() * 0.1 - 0.05))
      );

      setBrakeAbsActive((value) => (Math.random() > 0.7 ? !value : value));
    }, 1000 / 60);

    return () => clearInterval(interval);
  }, []);

  return (
    <InputTrace
      input={{ brake, throttle, brakeAbsActive }}
      settings={{
        includeBrake: true,
        includeThrottle: true,
        includeAbs: true,
        strokeWidth,
      }}
    />
  );
};

const AbsBarStyleComponent = () => {
  const [throttle, setThrottle] = useState(0);
  const [brake, setBrake] = useState(0);
  const [brakeAbsActive, setBrakeAbsActive] = useState(false);

  useEffect(() => {
    const interval = setInterval(() => {
      setBrake((prev) => {
        const next = Math.max(
          0,
          Math.min(1, prev + Math.random() * 0.15 - 0.05)
        );
        // ABS fires when brake is above 0.5
        setBrakeAbsActive(next > 0.5 && Math.random() > 0.4);
        return next;
      });
      setThrottle((prev) =>
        Math.max(0, Math.min(1, prev + Math.random() * 0.08 - 0.04))
      );
    }, 1000 / 60);

    return () => clearInterval(interval);
  }, []);

  return (
    <InputTrace
      input={{ brake, throttle, brakeAbsActive }}
      settings={{
        includeBrake: true,
        includeThrottle: true,
        includeAbs: true,
        absStyle: 'bar',
        strokeWidth: 3,
      }}
    />
  );
};

export const AbsBarStyle: StoryObj<typeof AbsBarStyleComponent> = {
  render: () => <AbsBarStyleComponent />,
  name: 'ABS Bar Style',
};

export const ConfigurableStrokeWidth: StoryObj<
  typeof ConfigurableStrokeWidthComponent
> = {
  render: (args) => (
    <ConfigurableStrokeWidthComponent strokeWidth={args.strokeWidth} />
  ),
  args: {
    strokeWidth: 3,
  },
  argTypes: {
    strokeWidth: {
      control: { type: 'range', min: 1, max: 10, step: 1 },
      description: 'Stroke width for throttle, brake, and ABS traces',
    },
  },
};

// Exercise the physical backing-buffer scale as well as responsive CSS sizing.
export const Scaled: StoryObj<typeof Traces> = {
  render: () => (
    <WidgetScale scale={150}>
      <Traces brakeAbsActive />
    </WidgetScale>
  ),
};
