import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { WidgetManifest } from '../../src/types';
import { optionValueKey, simValueKey } from '../../src/locales/valueKey';
import {
  cataloguePath,
  formatCatalogue,
  isGeneratedKey,
  readCatalogue,
  readCatalogues,
  writeCatalogue,
  type Catalogue,
  type Catalogues,
} from './english-catalogue';

/**
 * Writes the English text that comes from the widget manifests: every setting
 * label, description and option, and the widget names and categories. Run
 * `npm run i18n:english` after changing a manifest. Keys written by hand are
 * kept. It also gives each new `.short` key a limit in `limits.json`.
 */

/** `Car & Controls` becomes `carControls`. */
export const categoryKey = (category: string): string =>
  `category.${simValueKey(category)}`;

const widgetText = (manifest: WidgetManifest): Catalogue => {
  const text: Catalogue = {};
  for (const [path, spec] of Object.entries(manifest.properties ?? {})) {
    if (!spec) continue;
    text[`manifest.${path}.label`] = spec.label;
    if (spec.description)
      text[`manifest.${path}.description`] = spec.description;
    if (spec.type !== 'enum') continue;
    for (const option of spec.options)
      text[`manifest.${path}.options.${optionValueKey(option.value)}.label`] =
        option.label;
  }
  return text;
};

/** The generated part of each namespace. */
export const generatedText = (
  manifests: readonly WidgetManifest[]
): Catalogues => {
  const settings: Catalogue = {};
  const catalogues: Catalogues = { settings };
  for (const manifest of manifests) {
    settings[`widget.${manifest.id}.name`] = manifest.name;
    if (manifest.menuLabel)
      settings[`widget.${manifest.id}.menuLabel`] = manifest.menuLabel;
    settings[categoryKey(manifest.category)] = manifest.category;
    catalogues[`widgets/${manifest.id}`] = widgetText(manifest);
  }
  return catalogues;
};

/** The file with its generated keys replaced and its other keys kept. */
export const mergeGenerated = (
  namespace: string,
  current: Catalogue,
  generated: Catalogue
): Catalogue => ({
  ...Object.fromEntries(
    Object.entries(current).filter(([key]) => !isGeneratedKey(namespace, key))
  ),
  ...generated,
});

/** Longest text allowed for each `<namespace>:<key>` that ends in `.short`. */
export type Limits = Record<string, number>;

/**
 * Room for a translation of a short text: a third longer than English, and two
 * characters at least. A single letter stays one. Placeholders count as they
 * are written, because the catalogue check measures the whole text.
 */
export const defaultLimit = (english: string): number => {
  const letters = english.replace(/\{\{\w+\}\}/g, '').trim().length;
  if (english.length === 1) return 1;
  return english.length + Math.max(2, Math.ceil(letters / 3));
};

/** A limit for exactly every `.short` key; numbers set by hand are kept. */
export const mergeLimits = (
  catalogues: Catalogues,
  current: Limits = {}
): Limits =>
  Object.fromEntries(
    Object.entries(catalogues).flatMap(([namespace, catalogue]) =>
      Object.entries(catalogue)
        .filter(([key]) => key.endsWith('.short'))
        .map(([key, text]) => {
          const name = `${namespace}:${key}`;
          return [name, current[name] ?? defaultLimit(text)];
        })
    )
  );

const LIMITS = ['src', 'locales', 'limits.json'];

export const readLimits = (root: string): Limits =>
  JSON.parse(readFileSync(join(root, ...LIMITS), 'utf8')) as Limits;

/**
 * The manifests, without `src/types/widgets/index.ts`: that module finds them
 * with Vite, which is not there when a script runs with tsx.
 */
const loadManifests = async (root: string): Promise<WidgetManifest[]> => {
  const folder = join(root, 'src', 'types', 'widgets');
  const files = readdirSync(folder).filter(
    (file) =>
      file.endsWith('.ts') &&
      !file.endsWith('.spec.ts') &&
      !['index.ts', 'types.ts', 'properties.ts'].includes(file)
  );
  const modules = await Promise.all(
    files.map(
      (file) =>
        import(pathToFileURL(join(folder, file)).href) as Promise<{
          default?: WidgetManifest;
        }>
    )
  );
  return modules
    .map((module) => module.default)
    .filter((manifest) => manifest !== undefined);
};

const run = async () => {
  const root = process.cwd();
  const catalogues = generatedText(await loadManifests(root));
  let keys = 0;
  for (const [namespace, generated] of Object.entries(catalogues)) {
    const current = existsSync(cataloguePath(root, namespace))
      ? readCatalogue(root, namespace)
      : {};
    writeCatalogue(
      root,
      namespace,
      mergeGenerated(namespace, current, generated)
    );
    keys += Object.keys(generated).length;
  }
  const limits = mergeLimits(
    readCatalogues(root),
    existsSync(join(root, ...LIMITS)) ? readLimits(root) : {}
  );
  writeFileSync(join(root, ...LIMITS), formatCatalogue(limits));
  console.log(
    `Wrote ${keys} keys from the widget manifests to ${Object.keys(catalogues).length} files.`
  );
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  void run();
