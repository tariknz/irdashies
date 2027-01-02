import type { WidgetRuntimeDefinition } from '../../widgetRuntime';

export default {
  id: 'relative',
  sessionData: true,
  pitLaneData: true,
  channels: [
    'lap-times.snapshot',
    'tyre-history.snapshot',
    'radio.snapshot',
    'session-timing.snapshot',
    'session-bar.snapshot',
    'relative-gaps.snapshot',
    'standings.snapshot',
    'track-state.snapshot',
  ],
  ratePreset: 'gapTiming',
  channelRates: { 'radio.snapshot': 25, 'tyre-history.snapshot': 2 },
} satisfies WidgetRuntimeDefinition;
