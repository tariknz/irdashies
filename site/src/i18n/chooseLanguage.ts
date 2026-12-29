import {
  availableLanguages,
  closestLanguage,
  languageCodes,
  matchLanguage,
  selectableLanguages,
} from '@irdashies/shared/i18n/languages';
import { languagePath } from './languagePath';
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

/** `/de/` in the address, whatever follows it. */
const addressLanguage = () =>
  available(location.pathname.split('/')[1] ?? null);

let inAddress = 'en';

/** Names the language in the address, and keeps the rest of it. */
function showInAddress(language: string) {
  inAddress = language;
  const url = new URL(location.href);
  url.pathname = languagePath(language);
  if (url.href !== location.href) history.replaceState(history.state, '', url);
}

// Back to an entry made before a choice, such as `/en/` from `/de/#preview`,
// stays on the page: its language remains and the address follows.
const keepInAddress = () => showInAddress(inAddress);

/**
 * The language to open the page in: that of the address, such as `/de/`, then
 * the visitor's own choice, then the closest to the browser's languages. Only
 * a choice is saved, so a shared link never changes the language for later.
 */
export const initialLanguage = (): string =>
  addressLanguage() ??
  available(savedLanguage()) ??
  closestLanguage(navigator.languages, languageCodes(availableLanguages));

/**
 * Resolves once the texts have loaded, so the page does not show English
 * first. On a slow connection it does, and changes when they arrive.
 */
export async function startSiteLanguage(): Promise<void> {
  const language = initialLanguage();
  showInAddress(language);
  window.addEventListener('popstate', keepInAddress);
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    siteLanguage.setLanguage(language),
    new Promise((resolve) => {
      timer = setTimeout(resolve, START_TIMEOUT_MS);
    }),
  ]);
  clearTimeout(timer);
}

/** The visitor's choice: saved, and shown in the address. */
export function chooseLanguage(language: string): Promise<void> {
  saveLanguage(language);
  showInAddress(language);
  return siteLanguage.setLanguage(language);
}
