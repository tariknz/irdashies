import type { WidgetId } from '@irdashies/types';
import { WIDGET_MANIFESTS } from '@irdashies/types';
import type { Translate } from '@irdashies/i18n';

/** Widget names in English, by widget ID. */
export const WIDGET_NAMES = Object.fromEntries(
  WIDGET_MANIFESTS.map(({ id, name }) => [id, name])
) as Record<WidgetId, string>;

/**
 * The name of a widget as edit mode shows it.
 * @param widgetId - The widget ID from the route
 * @param t - The settings texts
 * @returns The translated name, or the ID itself if not found
 */
export const getWidgetName = (widgetId: string, t: Translate): string =>
  widgetId in WIDGET_NAMES ? t(`widget.${widgetId}.name`) : widgetId;
