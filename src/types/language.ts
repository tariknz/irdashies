import type { WidgetId } from './widgetId';

/** A translation file: `src/locales/<language>/<namespace>.json`. */
export type TranslationNamespace =
  | 'common'
  | 'settings'
  | 'main'
  /** The website's own texts, which the app does not load. */
  | 'site'
  | `widgets/${WidgetId}`;

/** App-wide, not part of a profile. */
export interface LanguagePreference {
  /** Settings, tray and dialogs. Null follows Windows. */
  app: string | null;
  /** Overlays, Gantry and browser views. Null is the same as `app`. */
  overlay: string | null;
}

/** Which of the two languages a window shows. */
export type LanguageRole = keyof LanguagePreference;

/** The preference, and the available language each part resolves to. */
export interface LanguageState extends Record<LanguageRole, string> {
  preference: LanguagePreference;
  /** The last choice could not be saved, so the next start may not keep it. */
  saveFailed: boolean;
}

export interface LanguageBridge {
  get(): Promise<LanguageState>;
  /** Rejects a language that is not available. Omitted parts are kept. */
  set(change: Partial<LanguagePreference>): Promise<LanguageState>;
  /** Reports the current state at once, then every change to it. */
  onChanged(callback: (state: LanguageState) => void): () => void;
}

export const isLanguageState = (value: unknown): value is LanguageState => {
  if (!value || typeof value !== 'object') return false;
  const { app, overlay, preference, saveFailed } =
    value as Partial<LanguageState>;
  const isChoice = (choice: unknown) =>
    choice === null || typeof choice === 'string';
  return (
    typeof app === 'string' &&
    typeof overlay === 'string' &&
    typeof saveFailed === 'boolean' &&
    !!preference &&
    typeof preference === 'object' &&
    isChoice(preference.app) &&
    isChoice(preference.overlay)
  );
};
