import { useNavigate } from 'react-router-dom';
import { useDashboard } from '@irdashies/context';
import {
  getWidgetDefaultConfig,
  getWidgetManifest,
  type DashboardWidget,
  type WidgetId,
} from '@irdashies/types';
import { generateId } from '../sections/FuelSettings/utils';
import { deleteWidgetInstance } from '../sections/gantryDockEdits';

const isOfType = (widgetType: string) => (w: DashboardWidget) =>
  (w.type || w.id) === widgetType;

export const useWidgetInstances = (widgetType: WidgetId, widgetId: string) => {
  const { currentDashboard, onDashboardUpdated } = useDashboard();
  const navigate = useNavigate();

  const instances =
    currentDashboard?.widgets.filter(isOfType(widgetType)) ?? [];
  const isPrimary = widgetId === widgetType;

  const select = (id: string) => navigate(`/settings/${id}`);

  const create = (widget: Omit<DashboardWidget, 'id' | 'type' | 'enabled'>) => {
    if (!currentDashboard || !onDashboardUpdated) return;
    const id = `${widgetType}-${generateId()}`;
    onDashboardUpdated({
      ...currentDashboard,
      widgets: [
        ...currentDashboard.widgets,
        { ...widget, id, type: widgetType, enabled: true },
      ],
    });
    select(id);
  };

  const add = () => {
    const size = getWidgetManifest(widgetType)?.layout;
    create({
      layout: {
        x: 50,
        y: 50,
        width: size?.width ?? 300,
        height: size?.height ?? 200,
      },
      config: getWidgetDefaultConfig(widgetType) as unknown as Record<
        string,
        unknown
      >,
    });
  };

  const duplicate = () => {
    const current = instances.find((w) => w.id === widgetId);
    if (!current) return;
    create({
      layout: {
        ...current.layout,
        x: current.layout.x + 20,
        y: current.layout.y + 20,
      },
      scale: current.scale,
      config: structuredClone(current.config),
    });
  };

  const remove = () => {
    if (!currentDashboard || !onDashboardUpdated || isPrimary) return;
    const updated = deleteWidgetInstance(currentDashboard, widgetId);
    onDashboardUpdated(updated);
    const hasPrimary = updated.widgets.some((w) => w.id === widgetType);
    select(
      hasPrimary
        ? widgetType
        : (updated.widgets.find(isOfType(widgetType))?.id ?? widgetType)
    );
  };

  return { instances, isPrimary, select, add, duplicate, remove };
};
