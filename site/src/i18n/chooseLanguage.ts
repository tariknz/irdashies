import {
  availableLanguages,
  closestLanguage,
  languageCodes,
  matchLanguage,
  selectableLanguages,
} from '@irdashies/shared/i18n/languages';
import { siteLanguage } from './siteLanguage';

const STORAGE_KEY = 'irdashies:language';

/** Show the page in English rather than keep it empty longer than this. */
const START_TIMEOUT_MS = 2000;

const available = (language: string | null): string | undefined =>
  language
    ? matchLanguage(language, languageCodes(selectableLanguages))
    : undefined;

// Browsers can block storage: the choice then lasts until the page closes.
function savedLanguage(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function saveLanguage(language: string) {
  try {
    localStorage.setItem(STORAGE_KEY, language);
  } catch {
    // See `savedLanguage`.
  }
}

/**
 * The language to open the page in: `?lang=de` in its address, then the
 * visitor's own choice, then the closest to the browser's languages. Only a
 * choice is saved, so a shared link never changes the language for later.
 */
export const initialLanguage = (): string =>
  available(new URLSearchParams(location.search).get('lang')) ??
  available(savedLanguage()) ??
  closestLanguage(navigator.languages, languageCodes(availableLanguages));

/**
 * Resolves once the texts have loaded, so the page does not show English
 * first. On a slow connection it does, and changes when they arrive.
 */
export async function startSiteLanguage(): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    siteLanguage.setLanguage(initialLanguage()),
    new Promise((resolve) => {
      timer = setTimeout(resolve, START_TIMEOUT_MS);
    }),
  ]);
  clearTimeout(timer);
}

/** The visitor's choice: saved, and it replaces a `?lang=` in the address. */
export function chooseLanguage(language: string): Promise<void> {
  saveLanguage(language);
  const url = new URL(location.href);
  if (url.searchParams.has('lang')) {
    url.searchParams.delete('lang');
    history.replaceState(history.state, '', url);
  }
  return siteLanguage.setLanguage(language);
}
