import { defineWidgetManifest } from './types';

export default defineWidgetManifest({
  id: 'pitstrategy',
  name: 'Pit Strategy',
  category: 'Standings',
  simulators: ['iracing'],
  singleInstance: true,
  enabled: false,
  layout: { x: 60, y: 100, width: 1022, height: 380 },
  config: {
    mode: 'class',
    compulsoryStops: 2,
    laneLoss: 18,
    pageSeconds: 10,
    className: '',
  },
  properties: {
    mode: {
      type: 'enum',
      label: 'Display',
      options: [
        { value: 'class', label: 'Class' },
        { value: 'relative', label: 'Relative' },
      ],
    },
    compulsoryStops: {
      type: 'number',
      control: 'input',
      label: 'Compulsory pit stops',
      min: 0,
      max: 99,
    },
    laneLoss: {
      type: 'number',
      control: 'input',
      label: 'Fallback pit lane loss',
      description:
        'Time lost driving through the lane, excluding time in the box.',
      min: 0,
      max: 600,
      step: 0.5,
      units: 's',
    },
    pageSeconds: {
      type: 'number',
      control: 'input',
      label: 'Time per class page',
      min: 2,
      max: 120,
      units: 's',
    },
  },
});
