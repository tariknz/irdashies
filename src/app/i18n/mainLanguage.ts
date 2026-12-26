import {
  createTranslations,
  type Catalogue,
  type Translate,
} from '@irdashies/shared/i18n/translations';
import { createLanguageStore } from '@irdashies/shared/i18n/languageStore';
import {
  PSEUDO_LANGUAGE,
  pseudoCatalogue,
} from '@irdashies/shared/i18n/pseudo';
import logger from '../logger';

// Main draws the tray, dialogs and notifications, so it bundles only their
// files, not the windows' ones.
const translations = createTranslations({
  english: import.meta.glob<Catalogue>('../../locales/en/{common,main}.json', {
    eager: true,
    import: 'default',
  }),
  loaders: import.meta.glob<Catalogue>(
    ['../../locales/*/{common,main}.json', '!../../locales/en/**'],
    { import: 'default' }
  ),
  onLoadError: (file, error) =>
    logger.error(`[Language] Could not load ${file}`, error),
});

if (import.meta.env.MODE !== 'production')
  translations.addGeneratedLanguage(PSEUDO_LANGUAGE.code, pseudoCatalogue);

/**
 * The app language in the main process. Its listeners run once the new texts
 * have loaded, so the tray menu can be rebuilt from one.
 */
export const mainLanguage = createLanguageStore(translations);
// Uses the file from the start, so a change of language always loads it.
mainLanguage.getSnapshot().translator('main');

/** The main process's texts, in the language of the moment. */
export const mainText = (): Translate =>
  mainLanguage.getSnapshot().translator('main');
