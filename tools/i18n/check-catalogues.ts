/** Checks the translation files in `src/locales`; see check-catalogues.spec.ts. */
import { isEnglishVariant } from '../../src/locales/translatedWidgets';

export interface CatalogueReport {
  /** Mistakes in a file. They fail the test. */
  errors: string[];
  /** Keys shown in English for now, by language. Reported, never failed. */
  missing: Record<string, string[]>;
}

type Texts = Map<string, string>;

/** American words that a variant such as British English changes. */
const AMERICAN_WORDS =
  /\b(pit (road|stall)|tires?|(kilo)?meters?|liters?|(\w+-)?color\w*|center\w*|curbs?|gray|licenses?|neighbor\w*|toward|checkered|labeled|traveling|fueling|\w+([^\Ws]iz|lyz)(e|es|ed|ing|ation))\b/i;

const PLURAL_CATEGORIES = ['zero', 'one', 'two', 'few', 'many', 'other'];
const KEY = new RegExp(
  `^[A-Za-z0-9.-]+?(?:_(${PLURAL_CATEGORIES.join('|')}))?$`
);
const pluralOf = (key: string) => KEY.exec(key)?.[1];
const withoutPlural = (key: string) => {
  const category = pluralOf(key);
  return category ? key.slice(0, -category.length - 1) : key;
};

/** The names in `{{name}}`, sorted; `{{count, number}}` is `count`. */
const placeholders = (text: string): string[] =>
  [
    ...new Set(
      [...text.matchAll(/\{\{([^{}]*)\}\}/g)].map(([, name]) =>
        name.split(',')[0].trim()
      )
    ),
  ].sort();

/** Chinese, Japanese and Korean characters are about twice as wide. */
export const displayLength = (text: string): number =>
  [...text].reduce(
    (length, character) =>
      length +
      (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303f\uff00-\uff60]/u.test(
        character
      )
        ? 2
        : 1),
    0
  );

/**
 * The plural forms a language has, and those a count on screen can need.
 * Spanish, for example, has a form for whole millions, which may be left out.
 * `single` are the forms that stand for one number only, such as "one" in
 * German; in Russian that form is also 21, and in French also 0.
 */
function pluralForms(language: string) {
  const rules = new Intl.PluralRules(language);
  const uses = new Map<string, number>();
  for (let count = 0; count <= 200; count++) {
    const form = rules.select(count);
    uses.set(form, (uses.get(form) ?? 0) + 1);
  }
  return {
    valid: rules.resolvedOptions().pluralCategories,
    needed: new Set<string>(['other', ...uses.keys()]),
    single: new Set([...uses].flatMap(([form, n]) => (n === 1 ? [form] : []))),
  };
}

/**
 * Whether a key of the file's object is written twice, however the file is laid
 * out. Reads the JSON as tokens from the start, so a quote inside a text never
 * passes for a key, and compares the keys once decoded: `"a"` and `"\u0061"`
 * are the same. Only valid JSON reaches it.
 */
function hasDuplicateKey(content: string): boolean {
  const tokens = content.match(/"(?:[^"\\]|\\.)*"|[{}[\]:,]|[^\s"{}[\]:,]+/g);
  const keys: Set<string>[] = [];
  for (const [index, token] of (tokens ?? []).entries()) {
    if (token === '{' || token === '[') keys.push(new Set());
    else if (token === '}' || token === ']') keys.pop();
    else if (token.startsWith('"') && tokens?.[index + 1] === ':') {
      const key = JSON.parse(token) as string;
      const seen = keys.at(-1);
      if (seen?.has(key)) return true;
      seen?.add(key);
    }
  }
  return false;
}

const isLanguageCode = (code: string) => {
  try {
    return Intl.getCanonicalLocales(code)[0] === code;
  } catch {
    return false;
  }
};

/**
 * @param files File contents by path within `src/locales`, such as
 *   `de/widgets/fuel.json`.
 */
export function checkCatalogues(
  files: Record<string, string>,
  options: {
    widgetIds: readonly string[];
    translatedWidgets: readonly string[];
  }
): CatalogueReport {
  const errors: string[] = [];
  const missing: Record<string, string[]> = {};
  const catalogues = new Map<string, Map<string, Texts>>();
  const names = new Map<string, unknown>();
  let limits: Record<string, unknown> | undefined;
  const namespaces = new Set([
    'common',
    'settings',
    'main',
    'site',
    ...options.widgetIds.map((id) => `widgets/${id}`),
  ]);

  for (const [path, content] of Object.entries(files)) {
    let json: unknown;
    try {
      json = JSON.parse(content);
    } catch {
      errors.push(`${path}: not valid JSON`);
      continue;
    }
    if (!json || typeof json !== 'object' || Array.isArray(json)) {
      errors.push(`${path}: not an object`);
      continue;
    }
    if (path === 'limits.json') {
      limits = json as Record<string, unknown>;
      continue;
    }
    const [language, ...rest] = path.replace(/\.json$/, '').split('/');
    const namespace = rest.join('/');
    if (!catalogues.has(language)) catalogues.set(language, new Map());
    if (namespace === 'language') {
      names.set(language, (json as { name?: unknown }).name);
      continue;
    }
    if (!namespaces.has(namespace)) {
      errors.push(`${path}: unknown file`);
      continue;
    }
    if (
      language !== 'en' &&
      namespace.startsWith('widgets/') &&
      !options.translatedWidgets.includes(namespace.slice('widgets/'.length))
    )
      errors.push(
        `${path}: has no effect until translatedWidgets.ts lists the widget`
      );
    const texts: Texts = new Map();
    // JSON.parse keeps the last of two equal keys without a word.
    if (hasDuplicateKey(content)) errors.push(`${path}: the same key twice`);
    for (const [key, text] of Object.entries(json)) {
      const at = `${path}: ${key}`;
      if (!KEY.test(key)) {
        errors.push(`${at}: not a valid key`);
        continue;
      }
      if (typeof text !== 'string') {
        errors.push(`${at}: not a text`);
        continue;
      }
      if (!text.trim()) errors.push(`${at}: empty`);
      if (/\{\{|\}\}/.test(text.replace(/\{\{[^{}]+\}\}/g, '')))
        errors.push(`${at}: broken placeholder`);
      // i18next would look up another key here.
      if (text.includes('$t(')) errors.push(`${at}: contains $t(`);
      texts.set(key, text);
    }
    catalogues.get(language)?.set(namespace, texts);
  }

  for (const language of catalogues.keys()) {
    const name = names.get(language);
    if (typeof name !== 'string' || !name.trim())
      errors.push(`${language}/language.json: has no name`);
    if (!isLanguageCode(language)) {
      errors.push(`${language}: not a language code such as pt-BR`);
      catalogues.delete(language);
    }
  }

  const english = catalogues.get('en') ?? new Map<string, Texts>();
  for (const [language, files] of catalogues) {
    const forms = pluralForms(language);
    for (const [namespace, texts] of files) {
      const file = `${language}/${namespace}.json`;
      const source = english.get(namespace) ?? new Map<string, string>();
      const sourceBases = new Set([...source.keys()].map(withoutPlural));
      const bases = new Set([...texts.keys()].map(withoutPlural));

      for (const base of bases) {
        const at = `${file}: ${base}`;
        const used = PLURAL_CATEGORIES.filter((c) => texts.has(`${base}_${c}`));
        if (used.length) {
          if (texts.has(base)) errors.push(`${at}: both plural and not`);
          for (const category of used)
            if (!forms.valid.some((valid) => valid === category))
              errors.push(`${at}_${category}: ${language} has no such plural`);
          const absent = [...forms.needed].filter((c) => !used.includes(c));
          if (absent.length)
            errors.push(`${at}: needs the plural ${absent.join(', ')}`);
        }
        if (language === 'en') continue;
        if (!sourceBases.has(base)) {
          errors.push(`${at}: not a key in English`);
          continue;
        }
        const isPlural = !source.has(base);
        if (isPlural !== used.length > 0)
          errors.push(
            `${at}: ${isPlural ? 'must be plural, as' : 'is not plural'} in English`
          );
      }

      for (const [key, text] of texts) {
        const base = withoutPlural(key);
        const original = source.get(base) ?? source.get(`${base}_other`);
        if (original === undefined) continue;
        const expected = placeholders(original);
        const actual = placeholders(text);
        // "one lap" may leave the number out, where it can only be 1.
        const optional = forms.single.has(pluralOf(key) ?? '');
        const wrong = [
          ...expected.filter(
            (name) => !actual.includes(name) && !(optional && name === 'count')
          ),
          ...actual.filter((name) => !expected.includes(name)),
        ];
        if (wrong.length)
          errors.push(
            `${file}: ${key}: placeholders differ from English: ${wrong.join(', ')}`
          );
      }

      if (limits)
        for (const [key, text] of texts) {
          const base = withoutPlural(key);
          if (!base.endsWith('.short')) continue;
          const limit =
            limits[`${namespace}:${key}`] ?? limits[`${namespace}:${base}`];
          if (typeof limit !== 'number') {
            if (language === 'en')
              errors.push(`limits.json: no limit for ${namespace}:${base}`);
          } else if (displayLength(text) > limit)
            errors.push(
              `${file}: ${key}: ${displayLength(text)} characters, limit ${limit}`
            );
        }
    }

    if (language === 'en') continue;
    for (const [namespace, source] of english) {
      const id = namespace.replace(/^widgets\//, '');
      // An unlisted widget is English on purpose.
      if (id !== namespace && !options.translatedWidgets.includes(id)) continue;
      const bases = new Set(
        [...(files.get(namespace)?.keys() ?? [])].map(withoutPlural)
      );
      for (const base of new Set([...source.keys()].map(withoutPlural))) {
        if (bases.has(base)) continue;
        const text = source.get(base) ?? source.get(`${base}_other`) ?? '';
        // The rest is the same in both kinds of English.
        if (!isEnglishVariant(language) || AMERICAN_WORDS.test(text))
          (missing[language] ??= []).push(`${namespace}:${base}`);
      }
    }
  }

  for (const name of Object.keys(limits ?? {})) {
    const [namespace, key = ''] = name.split(':');
    const texts = english.get(namespace);
    if (!key.replace(/_[a-z]+$/, '').endsWith('.short'))
      errors.push(`limits.json: ${name}: only .short keys have a limit`);
    else if (!texts?.has(key) && !texts?.has(`${key}_other`))
      errors.push(`limits.json: ${name}: not a key in English`);
  }

  return { errors, missing };
}
