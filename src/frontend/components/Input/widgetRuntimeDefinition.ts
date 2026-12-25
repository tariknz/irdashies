import type { WidgetRuntimeDefinition } from '../../widgetRuntime';

export default {
  id: 'input',
  sessionData: true,
  // lap-trace.sample is only subscribed while Corner Speeds is in the layout.
  channels: [
    'driver-controls.snapshot',
    'track-state.snapshot',
    'lap-trace.sample',
  ],
  ratePreset: 'driverFocused',
  channelRates: { 'driver-controls.snapshot': 60, 'lap-trace.sample': 60 },
} satisfies WidgetRuntimeDefinition;
