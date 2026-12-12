import type { Meta, StoryObj } from '@storybook/react-vite';
import { MemoryRouter } from 'react-router-dom';
import { DashboardProvider } from '@irdashies/context';
import { mockDashboardBridge } from '@irdashies/storybook';
import {
  defaultDashboard,
  type DashboardBridge,
  type DashboardWidget,
} from '@irdashies/types';
import { WidgetInstanceManager } from './WidgetInstanceManager';

const instanceOf = (
  type: string,
  id: string,
  extra: Partial<DashboardWidget> = {}
): DashboardWidget[] => {
  const primary = defaultDashboard.widgets.find((w) => w.id === type);
  return primary ? [{ ...primary, id, type, ...extra }] : [];
};

const bridge: DashboardBridge = {
  ...mockDashboardBridge,
  dashboardUpdated: (callback) => {
    callback(
      {
        ...defaultDashboard,
        widgets: [
          ...defaultDashboard.widgets,
          ...instanceOf('input', 'input-wheel'),
          ...instanceOf('input', 'input-pedals'),
          ...instanceOf('fuel', 'fuel-g1', { placement: 'gantry' }),
        ],
      },
      undefined
    );
    return () => undefined;
  },
};

const meta = {
  title: 'components/Settings/WidgetInstanceManager',
  component: WidgetInstanceManager,
  decorators: [
    (Story) => (
      <DashboardProvider bridge={bridge}>
        <MemoryRouter>
          <div className="w-[420px] bg-slate-950 p-4 text-white">
            <Story />
          </div>
        </MemoryRouter>
      </DashboardProvider>
    ),
  ],
  parameters: { layout: 'centered' },
  args: { widgetType: 'input', widgetId: 'input' },
} satisfies Meta<typeof WidgetInstanceManager>;
export default meta;
type Story = StoryObj<typeof meta>;

export const DefaultInstance: Story = {};

export const AddedInstance: Story = {
  args: { widgetId: 'input-wheel' },
};

export const GantryInstance: Story = {
  args: { widgetType: 'fuel', widgetId: 'fuel-g1' },
};
