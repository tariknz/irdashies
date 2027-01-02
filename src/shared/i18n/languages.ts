import { PSEUDO_LANGUAGE } from './pseudo';

export interface Language {
  /** The folder name in `src/locales`, a BCP 47 code such as `pt-BR`. */
  code: string;
  /** Its own name, such as "Deutsch". */
  name: string;
}

/** The language the app is written in, and the fallback for missing text. */
export const SOURCE_LANGUAGE = 'en';

/** Builds the language list from `language.json` files keyed by their path. */
export const toLanguages = (files: Record<string, unknown>): Language[] =>
  Object.entries(files)
    .flatMap(([path, file]) => {
      const code = /([^/]+)\/language\.json$/.exec(path)?.[1];
      const name = (file as { name?: unknown } | null)?.name;
      return code && typeof name === 'string' ? [{ code, name }] : [];
    })
    .sort((a, b) => a.name.localeCompare(b.name));

// The folders are the language list. Vite resolves them at build time, in
// main and in the renderer, so adding a folder is all a new language needs.
export const availableLanguages: readonly Language[] = toLanguages(
  import.meta.glob('../../locales/*/language.json', {
    eager: true,
    import: 'default',
  })
);

/** What a user may choose: the pseudo-language in development builds too. */
export const selectableLanguages: readonly Language[] =
  import.meta.env.MODE !== 'production'
    ? [...availableLanguages, PSEUDO_LANGUAGE]
    : availableLanguages;

export const languageCodes = (languages: readonly Language[]): string[] =>
  languages.map(({ code }) => code);

const parseLocale = (tag: string): Intl.Locale | undefined => {
  try {
    return new Intl.Locale(tag);
  } catch {
    return undefined;
  }
};

const scriptOf = (tag: string): string | undefined =>
  parseLocale(tag)?.maximize().script;

const EUROPEAN_PORTUGUESE_REGIONS = new Set(['PT', 'AO', 'MZ']);
/** Where English is spelled the British way. */
const BRITISH_ENGLISH_REGIONS = new Set(['GB', 'IE', 'AU', 'NZ', 'IN', 'ZA']);

/**
 * The available language closest to a requested one, or undefined. Languages
 * written in another script are never a match, so Traditional Chinese is not
 * shown in Simplified, and the two kinds of Portuguese never replace each
 * other.
 */
export function matchLanguage(
  requested: string,
  available: readonly string[]
): string | undefined {
  const wanted = parseLocale(requested);
  if (!wanted) return undefined;
  const exact = available.find(
    (code) => code.toLowerCase() === wanted.baseName.toLowerCase()
  );
  if (wanted.language === 'pt') {
    const code = EUROPEAN_PORTUGUESE_REGIONS.has(wanted.region ?? '')
      ? 'pt-PT'
      : 'pt-BR';
    return exact ?? available.find((candidate) => candidate === code);
  }
  const script = scriptOf(requested);
  if (
    !exact &&
    wanted.language === 'en' &&
    script === scriptOf(SOURCE_LANGUAGE)
  ) {
    const british = BRITISH_ENGLISH_REGIONS.has(wanted.region ?? '');
    if (british && available.includes('en-GB')) return 'en-GB';
    if (available.includes(SOURCE_LANGUAGE)) return SOURCE_LANGUAGE;
  }
  return (
    exact ??
    // A folder may be named by region or script, such as `zh-CN` or
    // `sr-Latn`: its language and script decide, not its whole code.
    available.find(
      (code) =>
        parseLocale(code)?.language === wanted.language &&
        scriptOf(code) === script
    )
  );
}

/** The first of the system's languages, in its order, that is available. */
export function closestLanguage(
  preferred: readonly string[],
  available: readonly string[]
): string {
  for (const requested of preferred) {
    const match = matchLanguage(requested, available);
    if (match) return match;
  }
  return SOURCE_LANGUAGE;
}
