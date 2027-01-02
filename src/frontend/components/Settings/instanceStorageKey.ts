/** A settings page's local key for one widget instance; the default instance keeps the original key. */
export const instanceStorageKey = (
  key: string,
  widgetId: string,
  widgetType: string
): string => (widgetId === widgetType ? key : `${key}:${widgetId}`);
