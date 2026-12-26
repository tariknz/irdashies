import { defineWidgetManifest } from './types';

export default defineWidgetManifest({
  id: 'broadcastticker',
  simulators: ['iracing', 'lmu'],
  name: 'Broadcast Ticker',
  category: 'Broadcast',
  // Reached through the Broadcast menu.
  enabled: false,
  singleInstance: true,
  layout: {
    x: 0,
    y: 1000,
    width: 1920,
    height: 72,
  },
  config: {
    manufacturerLogoStyle: 'colour',
    background: { opacity: 85 },
    translucent: { enabled: false, opacity: 70 },
    secondsPerEntry: 3,
    sessionVisibility: {
      race: true,
      loneQualify: true,
      openQualify: true,
      practice: true,
      offlineTesting: true,
    },
  },
});
