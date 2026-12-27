import type { Meta, StoryObj } from '@storybook/react-vite';
import {
  CaptureChannelDecorator,
  TelemetryDecoratorWithConfig,
} from '@irdashies/storybook';
import type { ManufacturerLogoStyle } from '@irdashies/types';
import { Standings } from '../../Standings/Standings';
import { Relative } from '../../Standings/Relative';

const meta = {
  title: 'shared/CarManufacturer/On track',
  parameters: { layout: 'fullscreen' },
} satisfies Meta;
export default meta;
const capture = '/test-data/1732355190142';
function example(
  manufacturerLogoStyle: ManufacturerLogoStyle
): StoryObj<typeof meta> {
  const options = {
    manufacturerLogoStyle,
    carManufacturer: { enabled: true, hideIfSingleMake: false },
    background: { opacity: 95 },
  };
  return {
    decorators: [
      CaptureChannelDecorator(capture),
      TelemetryDecoratorWithConfig(capture, {
        standings: options,
        relative: options,
      }),
    ],
    render: () => (
      <div className="flex w-[620px] flex-col gap-4 bg-slate-950 p-3">
        <div>
          <Standings />
        </div>
        <div>
          <Relative />
        </div>
      </div>
    ),
  };
}
export const Colour = example('colour');
export const Monochrome = example('monochrome');
export const OriginalPNG = example('png');
