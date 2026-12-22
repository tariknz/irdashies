import type { WidgetRuntimeDefinition } from '../../widgetRuntime';

export default {
  id: 'standings',
  sessionData: true,
  pitLaneData: true,
  channels: [
    'lap-times.snapshot',
    'tyre-history.snapshot',
    'reference-laps.snapshot',
    'radio.snapshot',
    'session-timing.snapshot',
    'session-bar.snapshot',
    'standings.snapshot',
    'track-state.snapshot',
  ],
  ratePreset: 'gapTiming',
  channelRates: { 'radio.snapshot': 25, 'tyre-history.snapshot': 2 },
} satisfies WidgetRuntimeDefinition;
