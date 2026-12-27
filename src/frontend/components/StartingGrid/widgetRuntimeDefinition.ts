import type { WidgetRuntimeDefinition } from '../../widgetRuntime';
export default {
  id: 'startinggrid',
  sessionData: true,
  channels: ['standings.snapshot', 'grid.playback'],
  ratePreset: 'informational',
} satisfies WidgetRuntimeDefinition;
