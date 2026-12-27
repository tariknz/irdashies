import type { LanguageRole } from '@irdashies/types';
import {
  languageCodes,
  matchLanguage,
  selectableLanguages,
} from '@irdashies/shared/i18n/languages';
import logger from '../utils/logger';
import { windowLanguage } from './windowLanguage';

/** Reports the language at once if it is known, then every change to it. */
type LanguageSource = (callback: (language: string) => void) => () => void;

/** A window opens in English rather than wait longer than this. */
const START_TIMEOUT_MS = 2000;

/**
 * Follows a language source, and resolves once its first language has loaded.
 * Render after it, so the window never shows English first.
 */
export function followLanguage(
  source: LanguageSource,
  timeoutMs = START_TIMEOUT_MS
): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      logger.warn('[Language] No language received; starting in English');
      resolve();
    }, timeoutMs);
    // Kept for as long as the window lives.
    source((language) => {
      void windowLanguage.setLanguage(language).then(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  });
}

/**
 * Settings, and the telemetry replay controls, are the irDashies interface.
 * Everything else shows widgets, the Gantry included: its docked panels and
 * standings are the overlay widgets themselves, its preview and browser view
 * use the overlay language too, and a document has one language.
 */
export const windowLanguageRole = (hash: string): LanguageRole =>
  hash.startsWith('#/settings') || hash.startsWith('#/tape-replay')
    ? 'app'
    : 'overlay';

/** For windows with the preload. */
export async function startWindowLanguage(role: LanguageRole): Promise<void> {
  const bridge = window.languageBridge;
  if (!bridge) return;
  await followLanguage((callback) =>
    bridge.onChanged((state) => callback(state[role]))
  );
}

/**
 * For a page in a browser or OBS: `?lang=de` in its URL wins over the overlay
 * language, unless no such language is available.
 */
export async function startBrowserLanguage(
  source: LanguageSource,
  search = window.location.search
): Promise<void> {
  const requested = new URLSearchParams(search).get('lang');
  const fixed =
    requested && matchLanguage(requested, languageCodes(selectableLanguages));
  if (fixed) await windowLanguage.setLanguage(fixed);
  else await followLanguage(source);
}
