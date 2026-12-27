import type {
  LanguagePreference,
  LanguageRole,
  LanguageState,
} from '@irdashies/types';
import {
  closestLanguage,
  SOURCE_LANGUAGE,
} from '@irdashies/shared/i18n/languages';

type Listener = (state: LanguageState) => void;

const listeners = new Set<Listener>();
let state: LanguageState = {
  preference: { app: null, overlay: null },
  app: SOURCE_LANGUAGE,
  overlay: SOURCE_LANGUAGE,
  saveFailed: false,
};

/** The app and overlay language in use. English until the preference is read. */
export const getLanguageState = (): LanguageState => state;

/** Called after a change, not with the current state. */
export const onLanguageChanged = (listener: Listener): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function applyLanguagePreference(
  preference: LanguagePreference,
  systemLanguages: readonly string[],
  available: readonly string[]
): LanguageState {
  const app = preference.app ?? closestLanguage(systemLanguages, available);
  const next = {
    preference,
    app,
    overlay: preference.overlay ?? app,
    saveFailed: state.saveFailed,
  };
  const changed =
    next.app !== state.app ||
    next.overlay !== state.overlay ||
    preference.app !== state.preference.app ||
    preference.overlay !== state.preference.overlay;
  state = next;
  if (changed) for (const listener of listeners) listener(next);
  return next;
}

/** Settings shows a notice while the preference cannot be saved. */
export function setLanguageSaveFailed(saveFailed: boolean) {
  if (saveFailed === state.saveFailed) return;
  state = { ...state, saveFailed };
  for (const listener of listeners) listener(state);
}

const ROLES: readonly LanguageRole[] = ['app', 'overlay'];

/**
 * Checks a change sent by a window. Throws unless every part it names is null
 * or an available language, so only those reach the preference file.
 */
export function mergeLanguageChange(
  current: LanguagePreference,
  change: unknown,
  available: readonly string[]
): LanguagePreference {
  if (!change || typeof change !== 'object' || Array.isArray(change))
    throw new TypeError('Expected a language change');
  const next = { ...current };
  for (const [role, language] of Object.entries(change)) {
    if (!ROLES.includes(role as LanguageRole))
      throw new TypeError('Unknown language setting');
    if (
      language !== null &&
      !(typeof language === 'string' && available.includes(language))
    )
      throw new TypeError('Language is not available');
    next[role as LanguageRole] = language;
  }
  return next;
}
