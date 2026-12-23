import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import {
  isGeneratedKey,
  readCatalogues,
  type Catalogues,
} from './english-catalogue';
import { DERIVED, SIM_VALUES, type Derived } from './english-derived';
import { collapse, normalizeValue } from './english-extract';
import { readAppSource, type SourceFile } from './english-source';

/**
 * Checks that the English files still say what the app says. A key written by
 * hand must hold a whole text of the source files that belong to its
 * translation file, so a wording changed in one place only is reported.
 *
 * A key is left alone once the app reads it, because its wording then lives in
 * the translation file only. So is every key of a widget on the list in
 * `translatedWidgets.ts`.
 */

/** `HEAT 1` in a recording and `HEAT {{number}}` in a file are the same text. */
const dropNumbers = (text: string) => text.replace(/\b\d+\b/g, '{}');

/** The texts of an entry that have a key each. */
export const keyTexts = ({ texts, inner, sentences }: Derived): string[] =>
  [
    ...texts.flatMap((text) => (sentences ? text.split(/(?<=\.) /) : [text])),
    ...(inner ?? []),
  ].map(normalizeValue);

/** Literal pieces between the placeholders and tags of a text. */
const fragments = (text: string): string[] =>
  text
    .split(/\{\{\w+\}\}|<\/?\d+\/?>/)
    .map(collapse)
    .filter((piece) => /\p{L}/u.test(piece));

/** What a text puts in each placeholder of its template, or null. */
export const matchTemplate = (
  template: string,
  text: string
): string[] | null => {
  const pattern = template
    .split(/\{\{\w+\}\}/)
    .map((piece) => piece.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('(.+?)');
  return new RegExp(`^${pattern}$`).exec(text)?.slice(1) ?? null;
};

const checkEntry = (
  entry: Derived,
  source: SourceFile,
  words: SourceFile,
  derivedTexts: ReadonlySet<string>
): string[] => {
  const { file, template, texts, inner } = entry;
  const code = collapse(source.source);
  const gone = (text: string) => `${file}: no longer says "${text}"`;
  if (inner)
    return texts
      .flatMap((text) => inner.map((part) => text.replace('{{inner}}', part)))
      .filter((text) => !source.strings.has(normalizeValue(text)))
      .map(gone);
  if (template === undefined)
    return texts.flatMap((text) =>
      fragments(text)
        .filter((piece) => !code.includes(piece))
        .map(gone)
    );
  const problems = source.strings.has(normalizeValue(template))
    ? []
    : [gone(template)];
  const folded = collapse(words.source).toLowerCase();
  for (const text of texts) {
    // A template can start or end with a value that the key leaves out.
    const filled = matchTemplate(template, text);
    if (!filled) {
      if (!normalizeValue(template).endsWith(normalizeValue(text)))
        problems.push(`${file}: "${text}" does not fit "${template}"`);
      continue;
    }
    for (const word of filled.flatMap(fragments))
      if (
        !folded.includes(word.toLowerCase()) &&
        !words.strings.has(normalizeValue(word)) &&
        !derivedTexts.has(normalizeValue(word))
      )
        problems.push(gone(word));
  }
  return problems;
};

/** Problems with the entries of `english-derived.ts` themselves. */
export const checkDerived = (
  files: ReadonlyMap<string, SourceFile>,
  derived: readonly Derived[] = DERIVED
): string[] => {
  // A derived text can be a piece of another one.
  const derivedTexts = new Set(derived.flatMap(keyTexts));
  return derived.flatMap((entry) => {
    const source = files.get(entry.file);
    const words = entry.words ? files.get(entry.words) : source;
    return source && words
      ? checkEntry(entry, source, words, derivedTexts)
      : [`${entry.file}: file of a derived text is gone`];
  });
};

/** Widget ids listed in `translatedWidgets.ts`, which step 1 adds. */
export const readTranslatedWidgets = (
  root: string,
  widgetIds: readonly string[]
): string[] => {
  const file = join(root, 'src/locales/translatedWidgets.ts');
  if (!existsSync(file)) return [];
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isStringLiteralLike(node) && widgetIds.includes(node.text))
      found.push(node.text);
    ts.forEachChild(node, visit);
  };
  visit(
    ts.createSourceFile(
      file,
      readFileSync(file, 'utf8'),
      ts.ScriptTarget.Latest,
      true
    )
  );
  return found;
};

export const checkEnglish = (
  catalogues: Catalogues,
  source: readonly SourceFile[],
  options: {
    translatedWidgets?: readonly string[];
    derived?: readonly Derived[];
    simValues?: readonly string[];
  } = {}
): string[] => {
  const {
    translatedWidgets = [],
    derived = DERIVED,
    simValues = SIM_VALUES.flatMap(({ values }) => values),
  } = options;
  const files = new Map(source.map((entry) => [entry.file, entry]));
  const problems = checkDerived(files, derived);

  // A key read without a file name comes from the reader's own files or
  // `common`; the same key in another widget's file is a different text.
  const used = new Map<string, { whole: Set<string>; starts: string[] }>();
  for (const entry of source)
    for (const key of entry.usedKeys)
      for (const namespace of key.namespace
        ? [key.namespace]
        : ['common', ...entry.namespaces]) {
        let keys = used.get(namespace);
        if (!keys)
          used.set(namespace, (keys = { whole: new Set(), starts: [] }));
        if (key.prefix) keys.starts.push(key.text);
        else keys.whole.add(key.text);
      }
  const isUsed = (namespace: string, key: string) => {
    const base = key.replace(/_(zero|one|two|few|many|other)$/, '');
    const keys = used.get(namespace);
    return (
      !!keys &&
      (keys.whole.has(base) ||
        keys.starts.some((start) => base.startsWith(start)))
    );
  };

  for (const [namespace, catalogue] of Object.entries(catalogues)) {
    if (translatedWidgets.some((id) => namespace === `widgets/${id}`)) continue;
    const belongs = (entry: { namespaces: readonly string[] }) =>
      namespace === 'common' || entry.namespaces.includes(namespace);
    const texts = new Set(
      source.filter(belongs).flatMap((entry) => [...entry.strings])
    );
    for (const entry of derived) {
      const owner = files.get(entry.file);
      if (owner && belongs(owner))
        keyTexts(entry).forEach((text) => texts.add(text));
    }
    if (namespace === 'common')
      simValues.forEach((text) => texts.add(dropNumbers(text)));
    for (const [key, value] of Object.entries(catalogue)) {
      if (isGeneratedKey(namespace, key) || isUsed(namespace, key)) continue;
      if (!texts.has(normalizeValue(value)))
        problems.push(`${namespace}:${key}: the app no longer says "${value}"`);
    }
  }
  return problems;
};

/** Words of the simulator must still be in the recorded data they came from. */
export const checkSimValues = (root: string): string[] =>
  SIM_VALUES.flatMap(({ file, values }) => {
    const text = readFileSync(join(root, file), 'utf8');
    return values
      .filter((value) => !text.includes(value))
      .map((value) => `${file}: has no "${value}"`);
  });

export const runEnglishCheck = (
  root: string,
  source: readonly SourceFile[] = readAppSource(root)
): string[] => {
  const catalogues = readCatalogues(root);
  const widgetIds = Object.keys(catalogues)
    .filter((namespace) => namespace.startsWith('widgets/'))
    .map((namespace) => namespace.replace('widgets/', ''));
  return [
    ...checkSimValues(root),
    ...checkEnglish(catalogues, source, {
      translatedWidgets: readTranslatedWidgets(root, widgetIds),
    }),
  ];
};

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const problems = runEnglishCheck(process.cwd());
  problems.forEach((problem) => console.error(problem));
  console.log(
    problems.length === 0
      ? 'The English files match the wording in the app.'
      : `${problems.length} problems. Change the English files and the app together.`
  );
  process.exitCode = problems.length === 0 ? 0 : 1;
}
