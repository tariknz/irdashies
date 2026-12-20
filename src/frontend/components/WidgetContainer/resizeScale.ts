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

/** Where a move or resize started, so every step of it scales from there. */
export interface ResizeAnchor {
  layout: WidgetLayout;
  scale: number | undefined;
}

/**
 * The scale for `layout`, measured from where the gesture started. Measuring
 * from the start means pauses during a drag (which save the layout part-way)
 * do not change the result, and returning to the starting size restores the
 * starting scale even after dragging past a scale limit.
 */
export const gestureScale = (
  anchor: ResizeAnchor,
  layout: WidgetLayout
): number => scaleAfterResize(anchor.scale, anchor.layout, layout);

/**
 * The dashboard with one widget moved or resized to `layout`, and its scale
 * set to `scale` when one is given (Resizing Scales Widgets).
 */
export const withWidgetLayout = (
  dashboard: DashboardLayout,
  widgetId: string,
  layout: WidgetLayout,
  scale?: number
): DashboardLayout => {
  if (!dashboard.widgets.some((widget) => widget.id === widgetId)) {
    return dashboard;
  }
  return {
    ...dashboard,
    widgets: dashboard.widgets.map((widget) =>
      widget.id === widgetId
        ? { ...widget, layout, ...(scale !== undefined && { scale }) }
        : widget
    ),
  };
};
