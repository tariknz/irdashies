import { createContext, useContext, type ReactNode } from 'react';
import { useDashboard } from '@irdashies/context';
import type { DashboardWidget, WidgetConfigMap } from '@irdashies/types';

const WidgetInstanceContext = createContext<DashboardWidget | undefined>(
  undefined
);

export const WidgetInstanceProvider = ({
  widget,
  children,
}: {
  widget: DashboardWidget;
  children: ReactNode;
}) => <WidgetInstanceContext value={widget}>{children}</WidgetInstanceContext>;

/**
 * The widget of this type being rendered: the instance around the caller when
 * it is of that type, otherwise the widget whose id is the type.
 */
export const useWidgetOfType = (type: string): DashboardWidget | undefined => {
  const instance = useContext(WidgetInstanceContext);
  const { currentDashboard } = useDashboard();
  return instance && (instance.type ?? instance.id) === type
    ? instance
    : currentDashboard?.widgets.find((w) => w.id === type);
};

export const useWidgetConfig = <K extends keyof WidgetConfigMap>(
  type: K
): WidgetConfigMap[K] | undefined =>
  useWidgetOfType(type)?.config as WidgetConfigMap[K] | undefined;

/** The config of every switched-on widget of this type, its instances included. */
export const useEnabledWidgetConfigs = <K extends keyof WidgetConfigMap>(
  type: K
): (WidgetConfigMap[K] | undefined)[] => {
  const { currentDashboard } = useDashboard();
  return (currentDashboard?.widgets ?? [])
    .filter((w) => w.enabled && (w.type ?? w.id) === type)
    .map((w) => w.config as WidgetConfigMap[K] | undefined);
};
