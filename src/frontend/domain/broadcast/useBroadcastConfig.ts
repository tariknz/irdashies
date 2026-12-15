import type { WidgetConfigMap } from '@irdashies/types';
import { useWidgetOfType } from '../widgetInstance';

/** The saved config of a broadcast module (tower, ticker, events, ...). */
export const useBroadcastConfig = <K extends keyof WidgetConfigMap>(id: K) =>
  useWidgetOfType(id)?.config as unknown as WidgetConfigMap[K] | undefined;
