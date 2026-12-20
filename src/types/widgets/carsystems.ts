import { DEFAULT_CAR_SYSTEM_ROWS } from '../carSystems';
import { defineWidgetManifest } from './types';

export default defineWidgetManifest({
  id: 'carsystems',
  simulators: ['iracing', 'lmu'],
  name: 'Car Systems',
  category: 'Car & Controls',
  enabled: false,
  layout: {
    x: 6,
    y: 620,
    // Wide and short: the systems read left to right as columns, so the
    // default slot is shaped for a strip rather than the tall table this
    // widget used to be.
    width: 380,
    height: 70,
  },
  config: {
    layout: 'classic',
    labelStyle: 'filled',
    rows: [...DEFAULT_CAR_SYSTEM_ROWS],
    showUnsupportedRows: true,
    showOffRows: true,
    background: { opacity: 80 },
    showOnlyWhenOnTrack: false,
    sessionVisibility: {
      race: true,
      loneQualify: true,
      openQualify: true,
      practice: true,
      offlineTesting: true,
    },
  },
  properties: {
    layout: {
      type: 'enum',
      label: 'Layout',
      options: [
        { value: 'classic', label: 'Classic' },
        { value: 'brakeBias', label: 'Brake Bias Focus' },
      ],
    },
    labelStyle: {
      type: 'enum',
      label: 'Label Style',
      options: [
        { value: 'filled', label: 'Filled' },
        { value: 'outline', label: 'Outline' },
      ],
    },
    'background.opacity': {
      type: 'number',
      label: 'Background Opacity',
      description: 'Opacity of the widget background.',
      min: 0,
      max: 100,
      step: 5,
      units: '%',
    },
    showUnsupportedRows: {
      type: 'boolean',
      label: 'Show unavailable systems',
      description:
        'Keep a blank space for systems the car lacks. Turn off to show only supported systems.',
    },
    showOffRows: {
      type: 'boolean',
      label: 'Show switched-off systems',
      description: 'Show a dimmed zero for systems you turn off.',
    },
    showOnlyWhenOnTrack: {
      type: 'boolean',
      label: 'Show only when on track',
      description: 'If enabled, widget will only be shown when driving.',
    },
  },
});
