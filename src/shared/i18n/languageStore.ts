import type { TranslationNamespace } from '../../types';
import { SOURCE_LANGUAGE } from './languages';
import type { FilePromise, Translate, Translations } from './translations';

/** The texts of one language. Replaced, never changed, on a new language. */
export interface LanguageSnapshot {
  language: string;
  /** To wait for before `translator`; see `Translations.ready`. */
  ready(namespace: TranslationNamespace): FilePromise | undefined;
  /** The same function for a namespace until the language changes. */
  translator(namespace: TranslationNamespace): Translate;
}

export interface LanguageStore {
  translations: Translations;
  getSnapshot(): LanguageSnapshot;
  subscribe(listener: () => void): () => void;
  /**
   * Changes the language once every text in use has loaded, so nothing on
   * screen is hidden or shown in English meanwhile. A later call wins.
   */
  setLanguage(language: string): Promise<void>;
}

/** The current language of a window, or of the main process. */
export function createLanguageStore(
  translations: Translations,
  onApplied?: (language: string) => void
): LanguageStore {
  // Grows to the namespaces the window has shown, at most one per file.
  const used = new Set<TranslationNamespace>();
  const listeners = new Set<() => void>();
  let request = 0;

  const createSnapshot = (language: string): LanguageSnapshot => {
    const translators = new Map<TranslationNamespace, Translate>();
    return {
      language,
      ready: (namespace) => {
        used.add(namespace);
        return translations.ready(language, namespace);
      },
      translator: (namespace) => {
        used.add(namespace);
        let translate = translators.get(namespace);
        if (!translate) {
          translate = translations.translator(language, namespace);
          translators.set(namespace, translate);
        }
        return translate;
      },
    };
  };
  let snapshot = createSnapshot(SOURCE_LANGUAGE);

  return {
    translations,
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setLanguage: async (language) => {
      const current = ++request;
      if (language === snapshot.language) return;
      let loaded: number;
      do {
        // A widget can open, and use another file, while these load.
        loaded = used.size;
        await translations.load(language, used);
        if (current !== request) return;
      } while (used.size !== loaded);
      snapshot = createSnapshot(language);
      onApplied?.(language);
      for (const listener of listeners) listener();
    },
  };
}
