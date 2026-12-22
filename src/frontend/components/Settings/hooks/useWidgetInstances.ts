import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useDashboard } from '@irdashies/context';
import {
  getWidgetDefaultConfig,
  getWidgetManifest,
  type DashboardWidget,
  type WidgetId,
  type WidgetLayout,
} from '@irdashies/types';
import { generateId } from '../sections/FuelSettings/utils';
import { deleteWidgetInstance } from '../sections/gantryDockEdits';

const isOfType = (widgetType: string) => (w: DashboardWidget) =>
  (w.type || w.id) === widgetType;

const DUPLICATE_OFFSET = 20;

const offset = (layout: WidgetLayout): WidgetLayout => ({
  ...layout,
  x: layout.x + DUPLICATE_OFFSET,
  y: layout.y + DUPLICATE_OFFSET,
});

const isLayout = (value: unknown): value is WidgetLayout =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as WidgetLayout).x === 'number' &&
  typeof (value as WidgetLayout).y === 'number';

const copyConfig = (config: DashboardWidget['config']) => {
  const copy = structuredClone(config);
  if (copy && isLayout(copy.browserPosition))
    copy.browserPosition = offset(copy.browserPosition);
  return copy;
};

export const useWidgetInstances = (widgetType: WidgetId, widgetId: string) => {
  const { currentDashboard, onDashboardUpdated } = useDashboard();
  const navigate = useNavigate();
  const [createdId, setCreatedId] = useState<string>();

  const instances =
    currentDashboard?.widgets.filter(isOfType(widgetType)) ?? [];
  const isPrimary = widgetId === widgetType;

  const select = (id: string) => navigate(`/settings/${id}`);

  const createdIsSaved =
    !!createdId && instances.some((w) => w.id === createdId);
  useEffect(() => {
    if (!createdId || !createdIsSaved) return;
    setCreatedId(undefined);
    navigate(`/settings/${createdId}`);
  }, [createdId, createdIsSaved, navigate]);

  const create = (widget: Omit<DashboardWidget, 'id' | 'type' | 'enabled'>) => {
    if (!currentDashboard || !onDashboardUpdated) return;
    const id = `${widgetType}-${generateId()}`;
    const alwaysEnabled = getWidgetManifest(widgetType)?.alwaysEnabled;
    onDashboardUpdated({
      ...currentDashboard,
      widgets: [
        ...currentDashboard.widgets,
        {
          ...widget,
          id,
          type: widgetType,
          enabled: true,
          ...(alwaysEnabled && { alwaysEnabled }),
        },
      ],
    });
    setCreatedId(id);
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
      layout: offset(current.layout),
      scale: current.scale,
      ...(current.corners && { corners: { ...current.corners } }),
      config: copyConfig(current.config),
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
