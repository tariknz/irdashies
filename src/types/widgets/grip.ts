import { defineWidgetManifest } from './types';

export default defineWidgetManifest({
  id: 'grip',
  simulators: ['iracing', 'lmu'],
  name: 'Grip',
  category: 'Car & Controls',
  menuLabel: 'Grip (G-G Diagram)',
  enabled: false,
  layout: {
    x: 1600,
    y: 740,
    width: 260,
    height: 260,
  },
  config: {
    background: { opacity: 80 },
    maxG: 2,
    smoothing: 60,
    trailSamples: 300,
    showEnvelope: true,
    showTrail: true,
    showCurrent: true,
    showOnlyWhenOnTrack: true,
    sessionVisibility: {
      race: true,
      loneQualify: true,
      openQualify: true,
      practice: true,
      offlineTesting: true,
    },
  },
  properties: {
    'background.opacity': {
      type: 'number',
      label: 'Background Opacity',
      description: 'Opacity of the widget background.',
      min: 0,
      max: 100,
      step: 5,
      units: '%',
    },
    maxG: {
      type: 'number',
      label: 'Max G Shown',
      description:
        'Acceleration that reaches the outer edge of the plot. Lower values make everyday driving use more of the circle; raise it if your car and tyres can out-grip the default.',
      min: 0.5,
      max: 4,
      step: 0.1,
      units: ' g',
    },
    smoothing: {
      type: 'number',
      label: 'Smoothing',
      description:
        'Averages out sensor noise and bumps before they are drawn or recorded. Higher values give a smoother trail and envelope, but the dot lags slightly and short peaks are flattened. 0 shows raw values.',
      min: 0,
      max: 250,
      step: 10,
      units: ' ms',
    },
    trailSamples: {
      type: 'number',
      control: 'input',
      label: 'Trail Length',
      description: 'Number of recent samples drawn as the trajectory trail.',
      min: 30,
      max: 1000,
      step: 10,
      units: ' samples',
    },
    showEnvelope: {
      type: 'boolean',
      label: 'Show grip envelope',
      description:
        "Draw the outer line of the biggest acceleration recorded in each direction this session — your car's apparent grip limit.",
    },
    showTrail: {
      type: 'boolean',
      label: 'Show trail',
      description:
        'Draw a fading trail of recent acceleration, showing how hard you are pushing moment to moment.',
    },
    showCurrent: {
      type: 'boolean',
      label: 'Show current marker',
      description: 'Draw a dot at the current, live acceleration.',
    },
    showOnlyWhenOnTrack: {
      type: 'boolean',
      label: 'Show only when on track',
      description: 'If enabled, widget will only be shown when driving.',
    },
  },
});
