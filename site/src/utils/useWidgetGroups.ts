import { useMemo } from 'react';
import { useLanguage, useT } from '@irdashies/i18n';
import { nameWidgetGroups, type widgetGroups } from './previewWidgets';

/** The groups with the widget names the app uses in the page's language. */
export function useWidgetGroups(groups: ReturnType<typeof widgetGroups>) {
  const t = useT('settings');
  const language = useLanguage();
  return useMemo(
    () => nameWidgetGroups(groups, t, language),
    [groups, t, language]
  );
}
