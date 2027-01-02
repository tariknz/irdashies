import { createContext, type ReactNode, useContext, useMemo } from 'react';
import type { ChannelName } from '@irdashies/types';
import { WidgetDemoProvider } from './widgetDemo/WidgetDemoProvider';
import { WidgetLanguageOwner } from '@irdashies/i18n';

export type WidgetRatePreset =
  'driverFocused' | 'gapTiming' | 'informational' | 'static';

const RATE_PRESETS: Readonly<Record<WidgetRatePreset, number | undefined>> = {
  driverFocused: 25,
  gapTiming: 5,
  informational: 1,
  static: undefined,
};

export interface WidgetRuntimeDefinition {
  id: string;
  telemetryInspector?: boolean;
  sessionData?: boolean;
  pitLaneData?: boolean;
  channels?: readonly ChannelName[];
  ratePreset?: WidgetRatePreset;
  channelRates?: Partial<Record<ChannelName, number>>;
}

interface WidgetRuntimeModule {
  default: WidgetRuntimeDefinition;
}

const discoveredDefinitions = import.meta.glob<WidgetRuntimeModule>(
  './components/*/widgetRuntimeDefinition.ts',
  { eager: true }
);

const definitions = new Map<string, WidgetRuntimeDefinition>();
for (const module of Object.values(discoveredDefinitions)) {
  definitions.set(module.default.id, module.default);
}

const DEFAULT_DEFINITION: WidgetRuntimeDefinition = {
  id: 'default',
  telemetryInspector: false,
};

export const getWidgetRuntimeDefinition = (
  widgetType: string
): WidgetRuntimeDefinition => definitions.get(widgetType) ?? DEFAULT_DEFINITION;

/**
 * Only `id` and `type` are read when resolving what a widget needs, so these
 * helpers take any widget-like shape. That lets a single-widget browser source
 * ask about one id without fabricating a whole DashboardWidget around it.
 */
export interface WidgetRef {
  id: string;
  type?: string;
}

export const widgetUsesTelemetryInspector = (widget: WidgetRef): boolean =>
  getWidgetRuntimeDefinition(widget.type || widget.id).telemetryInspector ===
  true;

export const rendererNeedsTelemetryInspector = (
  widgets: readonly WidgetRef[]
): boolean => widgets.some(widgetUsesTelemetryInspector);

export const rendererNeedsChannel = (
  widgets: readonly WidgetRef[],
  channel: ChannelName
): boolean =>
  widgets.some((widget) =>
    getWidgetRuntimeDefinition(widget.type || widget.id).channels?.includes(
      channel
    )
  );

export const rendererNeedsSessionData = (
  widgets: readonly WidgetRef[]
): boolean =>
  widgets.some(
    (widget) =>
      getWidgetRuntimeDefinition(widget.type || widget.id).sessionData === true
  );

export const rendererNeedsPitLaneData = (
  widgets: readonly WidgetRef[]
): boolean =>
  widgets.some(
    (widget) =>
      getWidgetRuntimeDefinition(widget.type || widget.id).pitLaneData === true
  );

const WidgetRuntimeContext = createContext<WidgetRuntimeDefinition | undefined>(
  undefined
);

export const WidgetRuntimeProvider = ({
  widgetType,
  children,
}: {
  widgetType: string;
  children: ReactNode;
}) => {
  const definition = getWidgetRuntimeDefinition(widgetType);
  return (
    <WidgetRuntimeContext.Provider value={definition}>
      {/* Everything the widget draws follows its translation, shared parts too. */}
      <WidgetLanguageOwner value={widgetType}>
        <WidgetDemoProvider widgetType={widgetType}>
          {children}
        </WidgetDemoProvider>
      </WidgetLanguageOwner>
    </WidgetRuntimeContext.Provider>
  );
};

export const useWidgetChannelRate = (
  channel: ChannelName
): number | undefined => {
  const definition = useContext(WidgetRuntimeContext);
  return useMemo(() => {
    const override = definition?.channelRates?.[channel];
    if (override !== undefined) return override;
    return definition?.ratePreset
      ? RATE_PRESETS[definition.ratePreset]
      : undefined;
  }, [channel, definition]);
};
