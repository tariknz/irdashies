import type { ActiveSimulator } from '../simulators';
import type { WidgetLayout } from '../dashboardLayout';
import type { WidgetConfigMap } from '../widgetConfigs';
import type { PropertySpecsOf } from './properties';

/** Display order of categories in the overlay settings menu. */
export const WIDGET_CATEGORIES = [
  'Standings',
  'Car & Controls',
  'Lap Timing',
  'Track & Navigation',
  'Fuel',
  'Spotter & Safety',
  'Session & Weather',
  'Pitwall',
  'Broadcast',
  'Streaming',
] as const;

export type WidgetCategory = (typeof WIDGET_CATEGORIES)[number];

/**
 * Main-safe, pure-data description of a widget. One file per widget in
 * `src/types/widgets/<id>.ts`, auto-discovered by `./index.ts`.
 */
export interface WidgetManifest<
  K extends keyof WidgetConfigMap = keyof WidgetConfigMap,
> {
  id: K;
  simulators: readonly ActiveSimulator[];
  /** Display name, e.g. in Edit Mode. */
  name: string;
  /** Settings-menu label when it differs from `name`. */
  menuLabel?: string;
  /** Category in the overlay settings menu. */
  category: WidgetCategory;
  /**
   * Not drawn in the settings widget menu; its settings are reached elsewhere
   * (a tab on another item's page, or the Advanced page). It still gets a
   * label and a place in widget lists such as Key Bindings.
   */
  hideInMenu?: boolean;
  enabled: boolean;
  alwaysEnabled?: boolean;
  /**
   * Only one of this widget can exist: its settings page offers no instance
   * picker. Every other widget can have more instances, each with its own
   * layout and config.
   */
  singleInstance?: boolean;
  /**
   * Reads `lap-history.snapshot`. Lap history is only recorded while an
   * enabled widget sets this, so every reader of the channel must.
   */
  usesLapHistory?: boolean;
  layout: WidgetLayout;
  config: WidgetConfigMap[K];
  /** Settings described once; drives SettingProp and config validation. */
  properties?: K extends unknown ? PropertySpecsOf<WidgetConfigMap[K]> : never;
}

export const defineWidgetManifest = <K extends keyof WidgetConfigMap>(
  manifest: WidgetManifest<K>
) => manifest;
