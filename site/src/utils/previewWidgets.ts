import {
  DEFAULT_SIM_WIDGET_SUPPORT,
  WIDGET_CATEGORIES,
  WIDGET_MANIFESTS,
  type ActiveSimulator,
  type DashboardBridge,
  type WidgetId,
} from '@irdashies/types';
import type { Translate } from '@irdashies/i18n';
import { getWidgetName } from '@irdashies/frontend/constants/widgetNames';
import { simValueKey } from '../../../src/locales/valueKey';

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

/**
 * The groups with their names in the language of `t`, the `settings` texts,
 * and sorted by them. The search also finds the English names, which forums
 * and guides use.
 */
export function nameWidgetGroups(
  groups: ReturnType<typeof widgetGroups>,
  t: Translate,
  language: string
) {
  const { compare } = new Intl.Collator(language);
  return groups.map(({ category, widgets }) => {
    const categoryName = t(`category.${simValueKey(category)}`);
    return {
      category,
      name: categoryName,
      widgets: widgets
        .map(({ id, name: english, menuLabel }) => {
          const name = getWidgetName(id, t);
          return {
            id,
            name,
            words: [name, english, menuLabel, categoryName, category],
          };
        })
        .sort((a, b) => compare(a.name, b.name)),
    };
  });
}

export function filterWidgetGroups(
  groups: ReturnType<typeof nameWidgetGroups>,
  search: string
) {
  const query = search.trim().toLowerCase();
  if (!query) return groups;
  return groups
    .map(({ widgets, ...group }) => ({
      ...group,
      widgets: widgets.filter(({ words }) =>
        words.some((word) => word?.toLowerCase().includes(query))
      ),
    }))
    .filter((group) => group.widgets.length);
}
