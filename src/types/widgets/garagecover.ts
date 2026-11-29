import { defineWidgetManifest } from './types';

export default defineWidgetManifest({
  id: 'garagecover',
  simulators: ['iracing', 'lmu'],
  name: 'Garage Cover',
  category: 'Streaming',
  enabled: false,
  layout: {
    x: 50,
    y: 50,
    width: 600,
    height: 540,
  },
  config: {
    imageFilename: '',
  },
});
