import type { Decorator, Loader, Preview } from '@storybook/react-vite';
import { createElement } from 'react';
import { LanguageProvider } from '../src/frontend/i18n';
import { windowLanguage } from '../src/frontend/i18n/windowLanguage';
import {
  availableLanguages,
  SOURCE_LANGUAGE,
} from '../src/shared/i18n/languages';
import { PSEUDO_LANGUAGE, pseudoCatalogue } from '../src/shared/i18n/pseudo';

// A built Storybook is a production build, which leaves the pseudo-language
// out, but it is never shipped and the overflow scan runs on it.
windowLanguage.translations.addGeneratedLanguage(
  PSEUDO_LANGUAGE.code,
  pseudoCatalogue
);

const languages = [...availableLanguages, PSEUDO_LANGUAGE];

declare global {
  interface Window {
    /** For tools/i18n/overflow-scan.cjs. */
    __STORYBOOK_LANGUAGES__?: string[];
  }
}
window.__STORYBOOK_LANGUAGES__ = languages.map(({ code }) => code);

export const languageGlobalTypes: Preview['globalTypes'] = {
  language: {
    description: 'Language of the texts',
    toolbar: {
      title: 'Language',
      icon: 'globe',
      items: languages.map(({ code, name }) => ({
        value: code,
        title: name,
        right: code,
      })),
      dynamicTitle: true,
    },
  },
};

export const languageLoader: Loader = async ({ globals }) => {
  await windowLanguage.setLanguage(
    typeof globals.language === 'string' ? globals.language : SOURCE_LANGUAGE
  );
};

export const languageDecorator: Decorator = (Story) =>
  createElement(LanguageProvider, null, createElement(Story));
