import type { WidgetRuntimeDefinition } from '../../widgetRuntime';

export default {
  id: 'fuel',
  sessionData: true,
  channels: ['fuel.projection', 'pit-stop-estimate.snapshot'],
  ratePreset: 'gapTiming',
} satisfies WidgetRuntimeDefinition;
