import { defineWidgetManifest } from './types';

export default defineWidgetManifest({
  id: 'broadcastevents',
  simulators: ['iracing', 'lmu'],
  name: 'Broadcast Events',
  category: 'Broadcast',
  // Reached through the Broadcast menu.
  enabled: false,
  singleInstance: true,
  layout: {
    x: 720,
    y: 40,
    width: 480,
    height: 120,
  },
  config: {
    manufacturerLogoStyle: 'colour',
    background: { opacity: 90 },
    showSeconds: 8,
    kinds: {
      crash: true,
      offTrack: false,
      slowdown: true,
      blackFlag: true,
      yellow: true,
      caution: true,
      fastestLap: true,
      pitStop: true,
      meatball: true,
      disqualified: true,
      finalLap: true,
      checkered: true,
    },
    sessionVisibility: {
      race: true,
      loneQualify: false,
      openQualify: true,
      practice: false,
      offlineTesting: false,
    },
  },
});
