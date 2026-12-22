import { useSyncExternalStore, type ReactNode } from 'react';
import { I18nextProvider } from 'react-i18next';
import type { LanguageStore } from '@irdashies/shared/i18n/languageStore';
import { LanguageContext } from './LanguageContext';
import { windowLanguage } from './windowLanguage';

/**
 * One per window, above everything. It holds the window's only language
 * listener; a new language redraws the components that use `useT` and
 * remounts nothing.
 */
export const LanguageProvider = ({
  store = windowLanguage,
  children,
}: {
  store?: LanguageStore;
  children: ReactNode;
}) => (
  // For `<Trans t={t}>`, which draws a sentence that contains elements.
  <I18nextProvider i18n={store.translations.i18n}>
    <LanguageContext
      value={useSyncExternalStore(store.subscribe, store.getSnapshot)}
    >
      {children}
    </LanguageContext>
  </I18nextProvider>
);
