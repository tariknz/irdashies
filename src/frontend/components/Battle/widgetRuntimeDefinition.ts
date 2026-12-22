import type { WidgetRuntimeDefinition } from '../../widgetRuntime';

export default {
  id: 'battle',
  sessionData: true,
  channels: [
    'car-speeds.snapshot',
    'lap-history.snapshot',
    'relative-gaps.snapshot',
    'standings.snapshot',
    'track-state.snapshot',
  ],
  ratePreset: 'driverFocused',
  channelRates: {
    'car-speeds.snapshot': 10,
    'lap-history.snapshot': 2,
    'relative-gaps.snapshot': 5,
    'standings.snapshot': 5,
  },
} satisfies WidgetRuntimeDefinition;
