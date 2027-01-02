import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** One translation file: a flat object of key to English text. */
export type Catalogue = Record<string, string>;

/** Catalogues by namespace, such as `common` or `widgets/fuel`. */
export type Catalogues = Record<string, Catalogue>;

const EN = ['src', 'locales', 'en'];

export const cataloguePath = (root: string, namespace: string): string =>
  join(root, ...EN, `${namespace}.json`);

/** `language.json` describes the language and holds no text of the app. */
export const listNamespaces = (root: string): string[] => {
  const names = (folder: string) =>
    readdirSync(join(root, ...EN, folder))
      .filter((file) => file.endsWith('.json') && file !== 'language.json')
      .map((file) => file.replace(/\.json$/, ''))
      .sort();
  return [...names(''), ...names('widgets').map((name) => `widgets/${name}`)];
};

export const readCatalogue = (root: string, namespace: string): Catalogue =>
  JSON.parse(readFileSync(cataloguePath(root, namespace), 'utf8')) as Catalogue;

export const readCatalogues = (root: string): Catalogues =>
  Object.fromEntries(
    listNamespaces(root).map((name) => [name, readCatalogue(root, name)])
  );

/** Keys in plain character order, so a file never depends on who wrote it. */
export const formatCatalogue = (catalogue: Record<string, unknown>): string =>
  `${JSON.stringify(
    Object.fromEntries(
      Object.entries(catalogue).sort(([a], [b]) => (a < b ? -1 : 1))
    ),
    null,
    2
  )}\n`;

export const writeCatalogue = (
  root: string,
  namespace: string,
  catalogue: Catalogue
): void => {
  const file = cataloguePath(root, namespace);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, formatCatalogue(catalogue));
};

/** Keys the generator owns: it writes them from the widget manifests. */
export const isGeneratedKey = (namespace: string, key: string): boolean =>
  namespace.startsWith('widgets/')
    ? key.startsWith('manifest.')
    : namespace === 'settings' && /^(widget|category)\./.test(key);
