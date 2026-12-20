import { Meta, StoryObj } from '@storybook/react-vite';
import { expect } from 'storybook/test';
import { useEffect, useState, type ReactNode } from 'react';
import {
  ChannelSnapshotDecorator,
  TelemetryDecoratorWithConfig,
} from '@irdashies/storybook';
import {
  CAR_SYSTEM_ADJUSTMENTS,
  type CarSystemAdjustment,
  type CarSystemsConfig,
  type CarSystemsSnapshot,
  type ChannelBridge,
  type ChannelName,
  type ChannelPayloads,
} from '@irdashies/types';
import { CarSystems } from './CarSystems';

const adjustment = (
  key: string,
  label: string,
  value: number,
  extra: Partial<CarSystemAdjustment> = {}
): CarSystemAdjustment => ({
  key,
  label,
  value,
  isOff: false,
  precision: 0,
  ...extra,
});

const brakeBias = (value: number) =>
  adjustment('dcBrakeBias', 'Brake Bias', value, {
    precision: 1,
    unit: '%',
  });

const snapshot = (adjustments: CarSystemAdjustment[]): CarSystemsSnapshot => ({
  adjustments,
  discovered: true,
  sessionNum: 0,
  version: 1,
});

const ROWS = [
  'dcBrakeBias',
  'dcABS',
  'dcTractionControl',
  'dcTractionControl2',
  'dcThrottleShape',
];

const story = (
  systems: CarSystemsSnapshot,
  config: Record<string, unknown> = {}
) => ({
  decorators: [
    TelemetryDecoratorWithConfig('/test-data/1747384033336', {
      carsystems: { rows: ROWS, showUnsupportedRows: true, ...config },
    }),
    ChannelSnapshotDecorator({ 'car-systems.snapshot': systems }),
    // The widget is full-width by design and takes its size from its overlay
    // window, so the story supplies one rather than letting it span the page.
    // Wide enough for a strip of columns rather than the old stacked table.
    (Story: React.ComponentType) => (
      <div style={{ width: 420 }}>
        <Story />
      </div>
    ),
  ],
});

const meta: Meta<typeof CarSystems> = {
  component: CarSystems,
  title: 'widgets/CarSystems',
};

export default meta;

type Story = StoryObj<typeof CarSystems>;

const gt3 = snapshot([
  brakeBias(54.5),
  adjustment('dcABS', 'ABS', 2),
  adjustment('dcTractionControl', 'TC', 3),
  adjustment('dcTractionControl2', 'TC2', 5),
  adjustment('dcThrottleShape', 'Throttle Shape', 1),
]);

export const Gt3: Story = story(gt3);

export const Outline: Story = story(gt3, { labelStyle: 'outline' });

export const BrakeBiasFocus: Story = story(gt3, { layout: 'brakeBias' });

const largeTextStory = (layout: CarSystemsConfig['layout']): Story => ({
  ...story(
    snapshot([
      ...gt3.adjustments,
      adjustment('dcEnginePower', 'Engine Power', 4),
    ]),
    { layout, rows: [...ROWS, 'dcEnginePower'] }
  ),
  render: () => (
    <div
      data-testid="car-systems-frame"
      className="overlay-window overlay-theme-9xl h-[70px] w-[380px] overflow-hidden"
    >
      <CarSystems />
    </div>
  ),
  play: async ({ canvas }) => {
    await canvas.findByText('PWR');
    await document.fonts.ready;
    const frame = canvas.getByTestId('car-systems-frame');
    await expect(frame.scrollHeight).toBeLessThanOrEqual(frame.clientHeight);
  },
});

export const BrakeBiasFocusLargeText = largeTextStory('brakeBias');
export const ClassicLargeText = largeTextStory('classic');

// Combine the longest signed and fractional readings to stress both tracks.
const longReadings = snapshot([
  brakeBias(54.6),
  adjustment('dcBrakeBiasFine', 'Brake Bias Fine', -1, { precision: 1 }),
  adjustment('dcWeightJackerRight', 'Weight Jacker', -20),
  adjustment('dcMGUKRegenGain', 'Regen Level', 0.9, { precision: 1 }),
  adjustment('dcTractionControl', 'TC', 12),
]);

export const NarrowBrakeBiasFocus: Story = {
  ...story(longReadings, {
    layout: 'brakeBias',
    rows: longReadings.adjustments.map(({ key }) => key),
  }),
  render: () => (
    <div className="overlay-window overlay-theme-9xl h-[70px] w-[200px] overflow-hidden">
      <CarSystems />
    </div>
  ),
  play: async ({ canvas }) => {
    await canvas.findByText('-1.0');
    await document.fonts.ready;
    for (const value of ['-1.0', '-20', '0.9', '12']) {
      const reading = canvas.getByText(value);
      const bounds = reading.getBoundingClientRect();
      const cell = reading.parentElement?.getBoundingClientRect();
      if (!cell) throw new Error(`Missing assist cell for ${value}`);
      await expect(bounds.left).toBeGreaterThanOrEqual(cell.left);
      // Leave space for the change arrow even when the value is steady.
      await expect(bounds.right + 10).toBeLessThanOrEqual(cell.right);
    }
  },
};

export const ThreeSystems: Story = story(gt3, { rows: ROWS.slice(0, 3) });

export const AllSystemsSelected: Story = story(gt3, {
  rows: CAR_SYSTEM_ADJUSTMENTS.map(({ key }) => key),
});

const createAdjustmentDemo = () => {
  let latest = gt3;
  const listeners = new Set<(next: CarSystemsSnapshot) => void>();
  const bridge: ChannelBridge = {
    subscribe: <K extends ChannelName>(
      channel: K,
      callback: (payload: ChannelPayloads[K]) => void
    ) => {
      if (channel !== 'car-systems.snapshot') return () => undefined;
      const listener = (next: CarSystemsSnapshot) =>
        callback(next as ChannelPayloads[K]);
      listeners.add(listener);
      listener(latest);
      return () => {
        listeners.delete(listener);
      };
    },
  };

  return {
    bridge,
    change: () => {
      const initial = latest.version % 2 === 0;
      const adjustments = initial
        ? gt3.adjustments
        : [
            brakeBias(55),
            adjustment('dcABS', 'ABS', 1),
            adjustment('dcTractionControl', 'TC', 4),
            adjustment('dcTractionControl2', 'TC2', 4),
            adjustment('dcThrottleShape', 'Throttle Shape', 2),
          ];
      latest = { ...gt3, version: latest.version + 1, adjustments };
      listeners.forEach((listener) => listener(latest));
    },
  };
};

function AdjustmentDemo({ children }: { children: ReactNode }) {
  const [{ previous, demo }] = useState(() => ({
    previous: window.channelBridge,
    demo: createAdjustmentDemo(),
  }));
  window.channelBridge = demo.bridge;

  useEffect(
    () => () => {
      if (previous === undefined)
        Reflect.deleteProperty(window, 'channelBridge');
      else window.channelBridge = previous;
    },
    [previous]
  );

  return (
    <div className="w-[420px] space-y-12">
      {children}
      <button
        type="button"
        className="rounded bg-slate-800 px-3 py-2 text-sm font-semibold text-white hover:bg-slate-700"
        onClick={demo.change}
      >
        Change settings
      </button>
    </div>
  );
}

export const AdjustmentFeedback: Story = {
  decorators: [
    TelemetryDecoratorWithConfig('/test-data/1747384033336', {
      carsystems: { rows: ROWS, showUnsupportedRows: true },
    }),
    (Story) => (
      <AdjustmentDemo>
        <Story />
      </AdjustmentDemo>
    ),
  ],
};

/**
 * A Formula Vee exposes brake bias alone. The other rows are kept so the table
 * does not change shape between cars.
 */
export const BrakeBiasOnly: Story = {
  ...story(snapshot([brakeBias(48)])),
};

/**
 * A Dallara IR18, with the values from a recorded Monza stint. It publishes no
 * ABS or traction control at all, so those columns sit blank, and its two
 * hybrid dials take their own rows. The energy those dials govern is not here:
 * it swings the full 0..100% within a lap and belongs in a gauge.
 */
export const Ir18Hybrid: Story = {
  ...story(
    snapshot([
      brakeBias(46.8),
      adjustment('dcMGUKDeployFixed', 'Deploy Level', 1, { precision: 1 }),
      adjustment('dcMGUKRegenGain', 'Regen Level', 0.7, { precision: 1 }),
    ]),
    {
      rows: [
        'dcBrakeBias',
        'dcABS',
        'dcTractionControl',
        'dcMGUKDeployFixed',
        'dcMGUKRegenGain',
      ],
    }
  ),
};

/** The same car with the blank rows turned off. */
export const SupportedRowsOnly: Story = {
  ...story(snapshot([brakeBias(48)]), { showUnsupportedRows: false }),
};

/** ABS and TC switched off: subdued, and distinguishable from a blank row. */
export const AssistsOff: Story = {
  ...story(
    snapshot([
      brakeBias(52),
      adjustment('dcABS', 'ABS', 0, { isOff: true }),
      adjustment('dcTractionControl', 'TC', 0, { isOff: true }),
    ])
  ),
};

/**
 * A signed scale. The BMW M Hybrid V8 reports ABS between -5 and -3, so a zero
 * there is an ordinary setting and must not read as off.
 */
export const SignedScale: Story = {
  ...story(
    snapshot([
      brakeBias(51.5),
      adjustment('dcABS', 'ABS', 0),
      adjustment('dcTractionControl', 'TC', 4),
    ])
  ),
};

/** Every adjustment a heavily configurable car might expose. */
export const AllRows: Story = {
  ...story(
    snapshot([
      brakeBias(53.5),
      adjustment('dcABS', 'ABS', 4),
      adjustment('dcTractionControl', 'TC', 6),
      adjustment('dcTractionControl2', 'TC2', 2),
      adjustment('dcThrottleShape', 'Throttle Shape', 3),
      adjustment('dcEnginePower', 'Engine Power', 5),
      adjustment('dcFuelMixture', 'Fuel Mixture', 2),
      adjustment('dcAntiRollFront', 'ARB Front', 4),
      adjustment('dcAntiRollRear', 'ARB Rear', 3),
    ]),
    {
      rows: [
        'dcBrakeBias',
        'dcABS',
        'dcTractionControl',
        'dcTractionControl2',
        'dcThrottleShape',
        'dcEnginePower',
        'dcFuelMixture',
        'dcAntiRollFront',
        'dcAntiRollRear',
      ],
    }
  ),
};

/**
 * The Mercedes W13's real strip, values taken from a capture matched against a
 * photograph of the car's own screen. It is the widest case the brake family
 * has: a coarse bias, a fine trim either side of zero, a target and a migration
 * dial, all four of which used to be two.
 *
 * The headers read their catalogue names here - Storybook has no W13 capture to
 * take a CarPath from, so the per-car renames (PBB to MIGR) are covered by the
 * component spec instead.
 */
export const BrakeFamily: Story = {
  ...story(
    snapshot([
      brakeBias(52.0),
      adjustment('dcBrakeBiasFine', 'Brake Bias Fine', 0, { precision: 1 }),
      adjustment('dcBrakeMisc', 'Brake Bias Target', 0),
      adjustment('dcPeakBrakeBias', 'Rear Brake Valve', 3),
      adjustment('dcDiffEntry', 'Diff Entry', 3),
      adjustment('dcDiffMiddle', 'Diff Mid', 2),
      adjustment('dcDiffExit', 'Diff High Speed', 3),
      adjustment('dcEngineBraking', 'Engine Braking', 3),
    ]),
    {
      rows: [
        'dcBrakeBias',
        'dcBrakeBiasFine',
        'dcBrakeMisc',
        'dcPeakBrakeBias',
        'dcDiffEntry',
        'dcDiffMiddle',
        'dcDiffExit',
        'dcEngineBraking',
      ],
    }
  ),
};

/**
 * A Toyota GR86 with both filters off. The car publishes brake bias, ABS and a
 * single traction control and nothing else, and here its traction control is
 * switched off - so the five configured rows collapse to the two that are
 * actually telling the driver something.
 *
 * The two filters answer different questions. TC2 and THR are gone because the
 * GR86 has no such adjustments; TC is gone because the driver turned it off.
 */
export const LiveReadingsOnly: Story = {
  ...story(
    snapshot([
      brakeBias(50.0),
      adjustment('dcABS', 'ABS', 2),
      adjustment('dcTractionControl', 'Traction Control', 0, { isOff: true }),
    ]),
    { showUnsupportedRows: false, showOffRows: false }
  ),
};
