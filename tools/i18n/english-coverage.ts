import { pathToFileURL } from 'node:url';
import {
  isGeneratedKey,
  readCatalogues,
  type Catalogues,
} from './english-catalogue';
import { keyTexts, matchTemplate } from './english-check';
import { DERIVED, type Derived } from './english-derived';
import { normalizeValue } from './english-extract';
import { IGNORE, ignoreReason, type IgnoreRule } from './english-ignore';
import { readAppSource, type SourceFile } from './english-source';

/**
 * Lists the visible text in the source that has no key in the English files of
 * its place, or in `common`. Text that is never translated is on the reviewed
 * list in `english-ignore.ts`, with a reason for each rule.
 */
export interface CoverageReport {
  covered: number;
  /** Ignored texts per rule, in the order of the list. */
  ignored: ReadonlyMap<IgnoreRule, number>;
  missing: { file: string; line: number; usage: string; text: string }[];
}

export const coverage = (
  catalogues: Catalogues,
  source: readonly SourceFile[],
  derived: readonly Derived[] = DERIVED,
  rules: readonly IgnoreRule[] = IGNORE
): CoverageReport => {
  const texts = new Map(
    Object.entries(catalogues).map(([namespace, catalogue]) => [
      namespace,
      new Set(Object.values(catalogue).map(normalizeValue)),
    ])
  );
  // Widget names and categories are shown all over the app.
  const everywhere = new Set([
    ...(texts.get('common') ?? []),
    ...Object.entries(catalogues.settings ?? {})
      .filter(([key]) => isGeneratedKey('settings', key))
      .map(([, value]) => normalizeValue(value)),
  ]);
  // A key of these files, wherever the source holds it until it is looked up.
  const isKey = (text: string, namespaces: readonly string[]) => {
    const [key, name] = text.split(':').reverse();
    return (name ? [name] : namespaces).some((namespace) => {
      const catalogue = catalogues[namespace] ?? {};
      return key in catalogue || `${key}_other` in catalogue;
    });
  };
  const ignored = new Map(rules.map((rule) => [rule, 0]));
  const missing: CoverageReport['missing'] = [];
  let covered = 0;
  for (const entry of source) {
    const places = entry.namespaces.map((name) => texts.get(name));
    const has = (text: string) =>
      everywhere.has(text) || places.some((place) => place?.has(text));
    // A derived text counts when each of its sentences has a key.
    const known = derived.filter(
      (item) => item.file === entry.file && keyTexts(item).every(has)
    );
    const templates = new Set(
      known
        .flatMap(({ template, texts: outer, inner }) => [
          ...(template ? [template] : []),
          ...(inner ?? []).flatMap((part) =>
            outer.map((text) => text.replace('{{inner}}', part))
          ),
        ])
        .map(normalizeValue)
    );
    // The words that fill a template of this file, or of another one.
    const words = new Set(
      derived
        .filter((item) => (item.words ?? item.file) === entry.file)
        .flatMap(({ template, texts: filled }) =>
          template
            ? filled.flatMap((text) => matchTemplate(template, text) ?? [])
            : []
        )
        .map(normalizeValue)
    );
    // A constant can hold a sentence that a longer text ends with.
    const isPart = (value: string) =>
      value.split(' ').length >= 5 &&
      places.some((place) => [...(place ?? [])].some((t) => t.includes(value)));
    const pieces = known
      .filter(({ template, inner }) => !template && !inner)
      .flatMap(keyTexts);
    const isDerived = (value: string) =>
      templates.has(value) ||
      words.has(value) ||
      isPart(value) ||
      pieces.some((piece) => piece.includes(value)) ||
      (pieces.length > 0 &&
        !/\p{L}/u.test(
          pieces.reduce((rest, piece) => rest.replace(piece, ''), value)
        ));
    for (const text of entry.visible)
      for (const variant of text.shown) {
        const value = normalizeValue(variant);
        const rule = ignoreReason(text, variant, rules);
        if (has(value) || isDerived(value) || isKey(variant, entry.namespaces))
          covered++;
        else if (rule) ignored.set(rule, (ignored.get(rule) ?? 0) + 1);
        else
          missing.push({
            file: entry.file,
            line: text.line,
            usage: text.usage,
            text: variant,
          });
      }
  }
  return { covered, ignored, missing };
};

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const root = process.cwd();
  const report = coverage(readCatalogues(root), readAppSource(root));
  for (const { file, line, usage, text } of report.missing)
    console.error(`${file}:${line} [${usage}] ${text}`);
  const reasons = new Map<string, number>();
  for (const [rule, count] of report.ignored)
    reasons.set(rule.reason, (reasons.get(rule.reason) ?? 0) + count);
  for (const [reason, count] of [...reasons].sort((a, b) => b[1] - a[1]))
    console.log(`${String(count).padStart(5)} ignored: ${reason}`);
  const unused = [...report.ignored].filter(([, count]) => count === 0);
  for (const [{ reason, file, usage, text }] of unused)
    console.error(
      `Rule matches nothing: ${reason} ${[file, usage, text].filter(Boolean).join(' ')}`
    );
  console.log(
    `${report.covered} texts have a key, ${report.missing.length} have none.`
  );
  process.exitCode = report.missing.length + unused.length === 0 ? 0 : 1;
}
