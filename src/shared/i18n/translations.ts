import i18next, { type i18n, type TFunction } from 'i18next';
import type { TranslationNamespace } from '../../types';
import { widgetLanguage } from '../../locales/translatedWidgets';
import { SOURCE_LANGUAGE } from './languages';

/** One translation file: flat keys, such as `pitWindow.title`. */
export type Catalogue = Readonly<Record<string, string>>;

/**
 * Looks a key up in its namespace, in English when the language lacks it.
 * `t('common:units.laps')` reads another namespace.
 */
export type Translate = TFunction;

/** Keys the files `import.meta.glob` found by `<language>/<namespace>`. */
export const byCatalogue = <T>(files: Record<string, T>): Map<string, T> =>
  new Map(
    Object.entries(files).flatMap(([path, file]) => {
      const name = /\/locales\/(.+)\.json$/.exec(path)?.[1];
      return name ? [[name, file] as const] : [];
    })
  );

/** React's `use` reads `status`, and then does not suspend for a done one. */
export type FilePromise = Promise<void> & {
  status?: 'fulfilled';
  value?: undefined;
};

const WIDGET_PREFIX = 'widgets/';

export interface Translations {
  /** For react-i18next's `Trans`. Read text through `translator`. */
  i18n: i18n;
  /** Loads files that are not loaded yet. Never rejects. */
  load(
    language: string,
    namespaces: Iterable<TranslationNamespace>
  ): Promise<void>;
  /**
   * Resolves once a namespace has loaded; undefined when nothing has to load.
   * Always the same promise, also afterwards, because React repeats a render
   * that suspended and must find it again.
   */
  ready(
    language: string,
    namespace: TranslationNamespace
  ): FilePromise | undefined;
  translator(language: string, namespace: TranslationNamespace): Translate;
  /**
   * The language a widget is shown in: this one when the widget is translated
   * into it, otherwise English.
   */
  widgetLanguage(language: string, widget: string): string;
  /** Adds a language made from the English files, such as the pseudo one. */
  addGeneratedLanguage(
    language: string,
    generate: (english: Catalogue) => Catalogue
  ): void;
}

/**
 * The translation files of one process or window. English is there from the
 * start, so nothing waits for it; another language loads file by file.
 */
export function createTranslations(options: {
  /** `import.meta.glob(..., { eager: true })` of the English files. */
  english: Record<string, Catalogue>;
  /** `import.meta.glob(...)` of the other languages' files. */
  loaders: Record<string, () => Promise<Catalogue>>;
  onLoadError: (file: string, error: unknown) => void;
  /** Overrides TRANSLATED_WIDGETS in tests. */
  translatedWidgets?: readonly string[];
}): Translations {
  const english = byCatalogue(options.english);
  const loaders = byCatalogue(options.loaders);
  const generated = new Map<string, (english: Catalogue) => Catalogue>();
  const files = new Map<string, Promise<void> | undefined>();
  const readiness = new Map<string, FilePromise | undefined>();

  const instance = i18next.createInstance();
  void instance.init({
    lng: SOURCE_LANGUAGE,
    fallbackLng: SOURCE_LANGUAGE,
    // pt-BR falls back to English, never to another kind of Portuguese.
    load: 'currentOnly',
    initAsync: false,
    keySeparator: false,
    ns: ['common'],
    defaultNS: 'common',
    resources: { [SOURCE_LANGUAGE]: {} },
    // React escapes what it draws, and the rest is plain text.
    interpolation: { escapeValue: false },
    // The language context redraws; no listener per component.
    react: { bindI18n: '', bindI18nStore: '' },
  });
  for (const [name, catalogue] of english) {
    const namespace = name.slice(SOURCE_LANGUAGE.length + 1);
    instance.addResourceBundle(SOURCE_LANGUAGE, namespace, catalogue);
  }

  const hasCatalogue = (language: string, namespace: string) =>
    generated.has(language)
      ? english.has(`${SOURCE_LANGUAGE}/${namespace}`)
      : loaders.has(`${language}/${namespace}`);

  /** English for a widget that is not translated into the language. */
  const languageFor = (language: string, namespace: TranslationNamespace) =>
    namespace.startsWith(WIDGET_PREFIX)
      ? widgetLanguage(
          namespace.slice(WIDGET_PREFIX.length),
          language,
          hasCatalogue,
          options.translatedWidgets
        )
      : language;

  /** Starts loading a file; undefined when there is nothing to wait for. */
  const startFile = (
    language: string,
    namespace: string
  ): Promise<void> | undefined => {
    if (language === SOURCE_LANGUAGE || !hasCatalogue(language, namespace))
      return undefined;
    const add = (catalogue: Catalogue) => {
      instance.addResourceBundle(language, namespace, catalogue);
    };
    const generate = generated.get(language);
    if (generate) {
      add(generate(english.get(`${SOURCE_LANGUAGE}/${namespace}`) ?? {}));
      return undefined;
    }
    const name = `${language}/${namespace}`;
    return loaders
      .get(name)?.()
      .then(add)
      .catch((error: unknown) => {
        // English stands in. Not retried: the file is part of the build.
        options.onLoadError(name, error);
      });
  };
  const loadFile = (language: string, namespace: string) => {
    const name = `${language}/${namespace}`;
    if (!files.has(name)) files.set(name, startFile(language, namespace));
    return files.get(name);
  };

  /** `common` comes with every namespace, so its words are never missing. */
  const ready = (language: string, namespace: TranslationNamespace) => {
    const shown = languageFor(language, namespace);
    const name = `${shown}/${namespace}`;
    if (!readiness.has(name)) {
      const loading = [
        loadFile(shown, namespace),
        loadFile(shown, 'common'),
      ].filter((file) => file !== undefined);
      const promise: FilePromise | undefined = loading.length
        ? Promise.all(loading).then(() => {
            if (promise) promise.status = 'fulfilled';
          })
        : undefined;
      readiness.set(name, promise);
    }
    return readiness.get(name);
  };

  return {
    i18n: instance,
    ready,
    load: async (language, namespaces) => {
      await Promise.all(
        [...namespaces].map((namespace) => ready(language, namespace))
      );
    },
    translator: (language, namespace) =>
      instance.getFixedT(languageFor(language, namespace), namespace),
    widgetLanguage: (language, widget) =>
      widgetLanguage(widget, language, hasCatalogue, options.translatedWidgets),
    addGeneratedLanguage: (language, generate) => {
      generated.set(language, generate);
    },
  };
}
