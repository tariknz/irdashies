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
  /**
   * The texts for the parts a widget draws, shared ones included: these, or
   * English when the widget is not translated into this language, so that it
   * never mixes two languages.
   */
  forWidget(widget: string): LanguageSnapshot;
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

  // One English snapshot, so a widget shown in English keeps its translators.
  let english: LanguageSnapshot | undefined;
  const createSnapshot = (language: string): LanguageSnapshot => {
    const translators = new Map<TranslationNamespace, Translate>();
    const snapshot: LanguageSnapshot = {
      language,
      forWidget: (widget) =>
        language === SOURCE_LANGUAGE ||
        translations.widgetLanguage(language, widget) === language
          ? snapshot
          : (english ??= createSnapshot(SOURCE_LANGUAGE)),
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
    return snapshot;
  };
  english = createSnapshot(SOURCE_LANGUAGE);
  let snapshot = english;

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
      snapshot =
        language === SOURCE_LANGUAGE && english
          ? english
          : createSnapshot(language);
      onApplied?.(language);
      for (const listener of listeners) listener();
    },
  };
}
