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

export const useWidgetInstance = () => useContext(WidgetInstanceContext);

export const useWidgetConfig = <K extends keyof WidgetConfigMap>(
  type: K
): WidgetConfigMap[K] | undefined => {
  const instance = useContext(WidgetInstanceContext);
  const { currentDashboard } = useDashboard();
  const widget =
    instance && (instance.type ?? instance.id) === type
      ? instance
      : currentDashboard?.widgets.find((w) => w.id === type);
  return widget?.config as WidgetConfigMap[K] | undefined;
};
