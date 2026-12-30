import { useSyncExternalStore } from 'react';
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

const loaders = import.meta.glob<Catalogue>(
  ['../../../src/locales/*/site.json', '!../../../src/locales/en/site.json'],
  { import: 'default' }
);

// A built page such as `/de/` holds its own texts, see `languagePages.ts`.
const inPage = document.querySelector<HTMLScriptElement>('script[data-texts]');
if (inPage)
  loaders[`../../../src/locales/${inPage.dataset.texts}/site.json`] =
    async () => JSON.parse(inPage.text) as Catalogue;

// Only the page's own texts. The app's store in `@irdashies/i18n` bundles every
// English widget file, so it stays in the previews, which load when needed.
const translations = createTranslations({
  english: import.meta.glob<Catalogue>('../../../src/locales/en/site.json', {
    eager: true,
    import: 'default',
  }),
  loaders,
  onLoadError: (file, error) =>
    console.error(`[Language] Could not load ${file}`, error),
});

if (import.meta.env.MODE !== 'production')
  translations.addGeneratedLanguage(PSEUDO_LANGUAGE.code, pseudoCatalogue);

/** As in `index.html`, for the browser tab, screen readers and fonts. */
function describePage(language: string) {
  const t = siteLanguage.getSnapshot().translator('site');
  document.documentElement.lang = language;
  document.title = t('page.title');
  document
    .querySelector('meta[name="description"]')
    ?.setAttribute('content', t('page.description'));
}

/** The language of the page. Starts in English, synchronously. */
export const siteLanguage = createLanguageStore(translations, describePage);
// Uses the file from the start, so a change of language always loads it.
siteLanguage.getSnapshot().translator('site');

/** Show the page in English rather than keep it empty longer than this. */
const START_TIMEOUT_MS = 2000;

/**
 * Resolves once the texts have loaded, so the page does not show English
 * first. On a slow connection it does, and changes when they arrive.
 */
export async function startLanguage(language: string): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    siteLanguage.setLanguage(language),
    new Promise((resolve) => {
      timer = setTimeout(resolve, START_TIMEOUT_MS);
    }),
  ]);
  clearTimeout(timer);
}

const useSiteSnapshot = () =>
  useSyncExternalStore(siteLanguage.subscribe, siteLanguage.getSnapshot);

/** The page's texts, from `src/locales/<language>/site.json`. */
export const useSiteT = (): Translate => useSiteSnapshot().translator('site');

export const useSiteLanguage = (): string => useSiteSnapshot().language;
