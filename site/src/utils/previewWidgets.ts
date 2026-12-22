import {
  DEFAULT_SIM_WIDGET_SUPPORT,
  WIDGET_CATEGORIES,
  WIDGET_MANIFESTS,
  type ActiveSimulator,
  type DashboardBridge,
  type WidgetId,
} from '@irdashies/types';

/**
 * Widgets registered in the app but deliberately kept out of the live
 * preview: they need real-app state or are internal tools. Remove an id here to
 * surface that widget in the preview toolbar.
 */
export const EXCLUDED_WIDGETS = new Set<WidgetId>([
  'garagecover', // only renders while in the garage
  'telemetryinspector', // debug tool, not a showcase overlay
]);

export const EXCLUDED_RACE_WIDGETS = new Set<string>([
  ...EXCLUDED_WIDGETS,
  ...DEFAULT_SIM_WIDGET_SUPPORT.disabledWidgets.iracing,
]);

// Recorders follow dashboard enablement, including in the mobile picker.
export function activateCompactWidget(bridge: DashboardBridge, id: string) {
  const previous = bridge.getCurrentDashboard();
  if (!previous) return;
  const temporary = {
    ...previous,
    widgets: previous.widgets.map((widget) => ({
      ...widget,
      enabled: widget.id === id,
    })),
  };
  bridge.saveDashboard(temporary);
  return () => {
    // Reset can replace the temporary layout before React runs cleanup.
    if (bridge.getCurrentDashboard() === temporary) {
      bridge.saveDashboard(previous);
    }
  };
}

export function widgetGroups(simulator: ActiveSimulator) {
  return WIDGET_CATEGORIES.map((category) => ({
    category,
    widgets: WIDGET_MANIFESTS.filter(
      (widget) =>
        widget.category === category &&
        widget.simulators.includes(simulator) &&
        !EXCLUDED_WIDGETS.has(widget.id)
    ).sort((a, b) => a.name.localeCompare(b.name)),
  })).filter((group) => group.widgets.length);
}

export function filterWidgetGroups(
  groups: ReturnType<typeof widgetGroups>,
  search: string
) {
  const query = search.trim().toLowerCase();
  if (!query) return groups;
  return groups
    .map(({ category, widgets }) => ({
      category,
      widgets: widgets.filter(({ name, menuLabel }) =>
        [name, menuLabel, category].some((label) =>
          label?.toLowerCase().includes(query)
        )
      ),
    }))
    .filter((group) => group.widgets.length);
}
