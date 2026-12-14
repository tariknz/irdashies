import type { Decorator, Meta, StoryObj } from '@storybook/react-vite';
import { DashboardProvider } from '@irdashies/context';
import { createMockBridgeWithConfig } from '@irdashies/storybook';
import { CountryFlagsCell } from './CountryFlagsCell';

/**
 * The cell reads the running simulator to decide what to draw for a driver the
 * sim has no country for: LMU's own unknown flag, or nothing under iRacing.
 */
const withSimulator =
  (simulator: 'iracing' | 'lmu'): Decorator =>
  (Story) => (
    <DashboardProvider
      bridge={{
        ...createMockBridgeWithConfig({}),
        getActiveSimulator: async () => simulator,
      }}
    >
      <Story />
    </DashboardProvider>
  );

const meta: Meta<typeof CountryFlagsCell> = {
  component: CountryFlagsCell,
  decorators: [withSimulator('lmu')],
  args: { flairId: 0, countryCode: undefined },
  render: (args) => (
    <table className="w-[120px] text-sm text-white">
      <tbody>
        <tr className="bg-slate-800/70">
          <CountryFlagsCell {...args} />
        </tr>
      </tbody>
    </table>
  ),
};

export default meta;
type Story = StoryObj<typeof CountryFlagsCell>;

/** A driver whose country LMU never sent. */
export const LmuDriverWithoutCountry: Story = {};

/** The same row with the sim reporting a country. */
export const LmuDriverWithCountry: Story = {
  args: { countryCode: 'de' },
};

/** The same driver under a sim with no country source: the cell stays empty. */
export const NoCountrySource: Story = {
  decorators: [withSimulator('iracing')],
};

/** iRacing's flair id is still looked up. */
export const IRacingFlair: Story = {
  decorators: [withSimulator('iracing')],
  args: { flairId: 71 },
};
