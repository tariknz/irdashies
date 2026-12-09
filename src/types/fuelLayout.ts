import type { LayoutNode } from './widgetConfigs';

export const DEFAULT_FUEL_LAYOUT_TREE: LayoutNode = {
  id: 'root-fuel-default',
  type: 'split',
  direction: 'col',
  children: [
    {
      id: 'box-1',
      type: 'box',
      direction: 'col',
      widgets: ['fuelHeader', 'fuelGauge', 'fuelGrid'],
    },
  ],
};
