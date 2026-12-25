import { createContext, use, useContext } from 'react';
import { setI18n } from 'react-i18next';
import type { TranslationNamespace } from '@irdashies/types';
import type { Translate } from '@irdashies/shared/i18n/translations';
import { SOURCE_LANGUAGE } from '@irdashies/shared/i18n/languages';
import { windowLanguage } from './windowLanguage';

// `<Trans>` without a provider, as in unit tests, then draws English too.
setI18n(windowLanguage.translations.i18n);

/** Changes only when the language does. English without a provider. */
export const LanguageContext = createContext(windowLanguage.getSnapshot());

/**
 * The widget the parts below are drawn for. Parts shared between widgets,
 * such as Standings' rows in Relative, then follow that widget: in English
 * when it is not translated into the language.
 */
const WidgetOwnerContext = createContext<string | undefined>(undefined);

export const WidgetLanguageOwner = WidgetOwnerContext.Provider;

/** The window's texts, or the widget's when drawn inside one. */
const useShownLanguage = () => {
  const language = useContext(LanguageContext);
  const owner = useContext(WidgetOwnerContext);
  return owner === undefined ? language : language.forWidget(owner);
};

/**
 * The texts of one translation file:
 *
 *     const t = useT('widgets/fuel');
 *     t('pitWindow.title');
 *     t('common:units.laps', { count: 3 });
 *
 * `t` is stable until the language changes, so it can be a dependency or a
 * prop. The first use of a file in another language suspends until it has
 * loaded; a language change loads first and never suspends.
 */
export function useT(namespace: TranslationNamespace): Translate {
  const language = useShownLanguage();
  const ready: Promise<void> | undefined = language.ready(namespace);
  if (ready) use(ready);
  return language.translator(namespace);
}

/**
 * The English `common` texts, whatever the window's language.
 *
 * The default of a shared part, such as a rating badge, that widgets which
 * are not translated yet also draw: there it stays English like the rest of
 * the widget. A translated widget passes its own `useT` instead.
 */
export const englishCommon: Translate = windowLanguage.translations.translator(
  SOURCE_LANGUAGE,
  'common'
);

/** The language code shown, for `Intl` and `canvasFontStack`. */
export const useLanguage = (): string => useShownLanguage().language;
