import type { Meta, StoryObj } from '@storybook/react-vite';
import { TelemetryDecorator } from '@irdashies/storybook';
import { StartingGridSettings } from './StartingGridSettings';
export default {
  title: 'components/Settings/StartingGrid',
  component: StartingGridSettings,
  parameters: { layout: 'fullscreen' },
  decorators: [
    (Story) => (
      <div className="settings-shell max-w-3xl bg-settings-page p-6 text-white">
        <Story />
      </div>
    ),
    TelemetryDecorator(),
  ],
} satisfies Meta<typeof StartingGridSettings>;
export const Default: StoryObj<typeof StartingGridSettings> = {};
