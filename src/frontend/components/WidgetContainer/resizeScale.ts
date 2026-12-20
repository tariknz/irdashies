import {
  normalizeWidgetScale,
  type DashboardLayout,
  type WidgetLayout,
} from '@irdashies/types';

const ratio = (to: number, from: number) => (from > 0 ? to / from : 1);

/**
 * The widget scale after resizing from `from` to `to`, for General > Edit
 * Mode > Resizing Scales Widgets.
 *
 * A drag that changes one side scales by that side. A corner drag that
 * changes both scales by the smaller change, so the content always fits the
 * new box: wider but shorter shrinks to the new height. Moving without
 * resizing keeps the scale. The result stays within the widget scale limits.
 */
export const scaleAfterResize = (
  scale: number | undefined,
  from: WidgetLayout,
  to: WidgetLayout
): number => {
  const current = normalizeWidgetScale(scale);
  const widthChanged = to.width !== from.width;
  const heightChanged = to.height !== from.height;
  if (!widthChanged && !heightChanged) return current;

  const factor =
    widthChanged && heightChanged
      ? Math.min(ratio(to.width, from.width), ratio(to.height, from.height))
      : widthChanged
        ? ratio(to.width, from.width)
        : ratio(to.height, from.height);
  return normalizeWidgetScale(Math.round(current * factor));
};

/**
 * The dashboard with one widget moved or resized to `layout`. With Resizing
 * Scales Widgets on, the widget's scale follows the resize too, and is saved
 * with the layout.
 */
export const withWidgetLayout = (
  dashboard: DashboardLayout,
  widgetId: string,
  layout: WidgetLayout
): DashboardLayout => {
  if (!dashboard.widgets.some((widget) => widget.id === widgetId)) {
    return dashboard;
  }
  const resizeScales =
    dashboard.generalSettings?.editMode?.resizeScalesContent ?? false;
  return {
    ...dashboard,
    widgets: dashboard.widgets.map((widget) =>
      widget.id === widgetId
        ? {
            ...widget,
            layout,
            ...(resizeScales && {
              scale: scaleAfterResize(widget.scale, widget.layout, layout),
            }),
          }
        : widget
    ),
  };
};
