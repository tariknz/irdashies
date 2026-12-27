import { DEFAULT_INCIDENT_CAMERA_GROUP } from '../widgetConfigs';
import { DEFAULT_GANTRY_PIT_STOPS } from '../gantryPitStops';
import { defineWidgetManifest } from './types';

export default defineWidgetManifest({
  id: 'gantry',
  simulators: ['iracing', 'lmu'],
  name: 'The Gantry',
  category: 'Pitwall',
  menuLabel: 'Gantry',
  enabled: false,
  singleInstance: true,
  usesLapHistory: true,
  layout: {
    x: 0,
    y: 0,
    width: 1920,
    height: 1080,
  },
  config: {
    speedUnit: 'auto',
    driverNameFormat: 'surname',
    thresholdsVersion: 3,
    slowSpeedThreshold: 15,
    slowDurationSeconds: 1,
    impactDecelKmhPerSec: 150,
    impactMinSpeed: 20,
    offTrackDurationSeconds: 0.3,
    pitEntryDurationSeconds: 0.6,
    cooldownSeconds: 5,
    sessionRetention: 'all',
    incidentCameraGroup: DEFAULT_INCIDENT_CAMERA_GROUP,
    lapGraph: {
      yAxisMode: 'trace',
      lapWindow: 75,
      autoPin: true,
      axisFit: 'shown',
      gapMaxSeconds: 0,
    },
    window: {
      alwaysOnTop: false,
    },
    dock: {
      enabled: false,
      arrangement: 'row',
      panels: [],
    },
    standings: {
      source: 'builtin',
    },
    pitStops: DEFAULT_GANTRY_PIT_STOPS,
    cameraSelector: {
      enabled: true,
      side: 'right',
    },
  },
  properties: {
    'cameraSelector.enabled': {
      type: 'boolean',
      label: 'Show camera buttons',
      description:
        "A column of buttons that switch iRacing's camera, one for each camera group in the session, including your own. iRacing only switches camera while you are spectating or watching a replay.",
    },
    'cameraSelector.side': {
      type: 'enum',
      label: 'Camera buttons side',
      options: [
        { value: 'left', label: 'Left' },
        { value: 'right', label: 'Right' },
      ],
    },
    'window.alwaysOnTop': {
      type: 'boolean',
      label: 'Keep on top of other windows',
      description:
        'The Gantry stays visible above iRacing and other apps. iRacing must run in borderless or windowed mode. Exclusive fullscreen hides every window, including this one.',
    },
  },
});
