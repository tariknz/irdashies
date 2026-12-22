import type { ChannelBridge, ChannelName, ChannelPayloads } from './channels';
import type { DashboardLayout } from './dashboardLayout';
import type { Session } from './session';
import type { Telemetry } from './telemetry';
import type { ActiveSimulator } from './simulators';

/**
 * The reasons to stop a settings window's widget preview that only main can
 * see. The page stops its preview while either holds, unless Play was pressed
 * in the car, and starts a new one when they clear. Only the preview: the
 * Demo Mode that feeds the overlays is not affected.
 */
export interface WidgetPreviewStatus {
  /** The settings window is minimised or closed to the tray. */
  windowHidden: boolean;
  /** The player is in the car. */
  driving: boolean;
}

export const isWidgetPreviewStatus = (
  value: unknown
): value is WidgetPreviewStatus =>
  !!value &&
  typeof value === 'object' &&
  'windowHidden' in value &&
  typeof value.windowHidden === 'boolean' &&
  'driving' in value &&
  typeof value.driving === 'boolean';

/**
 * Which demo a preview runs. 'steadyPlayer' keeps the player's car lapping at
 * an even pace, leaving out the scripted moments that slow it: a lap trace
 * slides with the car, so it would stand still through them.
 */
export const WIDGET_PREVIEW_DEMOS = ['full', 'steadyPlayer'] as const;
export type WidgetPreviewDemo = (typeof WIDGET_PREVIEW_DEMOS)[number];

export const isWidgetPreviewDemo = (
  value: unknown
): value is WidgetPreviewDemo =>
  WIDGET_PREVIEW_DEMOS.some((demo) => demo === value);

const STEADY_PLAYER_WIDGETS: ReadonlySet<string> = new Set(['laptrace']);

/** The demo a widget type is previewed with. */
export const widgetPreviewDemoFor = (
  widgetType: string | undefined
): WidgetPreviewDemo =>
  widgetType && STEADY_PLAYER_WIDGETS.has(widgetType) ? 'steadyPlayer' : 'full';

/** A separate demo source; never changes the simulator feeding live overlays. */
export interface WidgetPreviewBridge extends ChannelBridge {
  connect(demo?: WidgetPreviewDemo): Promise<Session>;
  disconnect(): Promise<void>;
  /** Only requested while the raw telemetry inspector is being previewed. */
  getTelemetry(): Promise<Telemetry | null>;
  /** Reports the current status at once, then every change to it. */
  onStatus(callback: (status: WidgetPreviewStatus) => void): () => void;
}

export const WIDGET_PREVIEW_IPC = {
  connect: 'widget-preview:connect',
  disconnect: 'widget-preview:disconnect',
  subscribe: 'widget-preview:subscribe',
  unsubscribe: 'widget-preview:unsubscribe',
  delivery: 'widget-preview:delivery',
  telemetry: 'widget-preview:telemetry',
  status: 'widget-preview:status',
} as const;

/** The per-window subscription that asks main for status updates. */
export const WIDGET_PREVIEW_STATUS_SUBSCRIPTION = 'widget-preview-status';

export interface WidgetPreviewConfig {
  widgetId: string;
  dashboard: DashboardLayout;
  /**
   * The sim the settings window sees. The frame's own bridge reports none,
   * so a choice the running sim cannot supply would not fall back as the
   * settings and the overlay do.
   */
  simulator?: ActiveSimulator | null;
}

export type WidgetPreviewAssetKind =
  'garageCover' | 'playerIcon' | 'steeringWheel';

export type WidgetPreviewRequest =
  | { type: 'preview:ready' }
  | {
      type: 'preview:asset';
      kind: WidgetPreviewAssetKind;
      filename: string;
      requestId: number;
    }
  | { type: 'preview:subscribe'; channel: ChannelName; rate?: number }
  | { type: 'preview:unsubscribe'; channel: ChannelName };

export type WidgetPreviewMessage =
  | { type: 'preview:telemetry'; telemetry: Telemetry }
  | { type: 'preview:asset'; requestId: number; dataUrl: string | null }
  | { type: 'preview:init'; config: WidgetPreviewConfig; session: Session }
  | { type: 'preview:config'; config: WidgetPreviewConfig }
  | {
      type: 'preview:snapshot';
      channel: ChannelName;
      payload: ChannelPayloads[ChannelName];
    };
