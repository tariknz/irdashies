import type { WidgetRuntimeDefinition } from '../../widgetRuntime';

export const REJOIN_UPDATE_RATE_HZ = 25;

export default {
  id: 'rejoin',
  sessionData: true,
  channels: ['relative-gaps.snapshot', 'track-state.snapshot'],
  ratePreset: 'gapTiming',
  channelRates: { 'relative-gaps.snapshot': REJOIN_UPDATE_RATE_HZ },
} satisfies WidgetRuntimeDefinition;
