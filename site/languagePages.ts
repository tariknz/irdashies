import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';
import { languagePath } from './src/i18n/languagePath.ts';

const SITE = 'https://www.irdashies.com';
const LOCALES = path.resolve(import.meta.dirname, '../src/locales');

type Texts = Record<string, string>;

const readTexts = (language: string) =>
  JSON.parse(
    readFileSync(path.join(LOCALES, language, 'site.json'), 'utf8')
  ) as Texts;

/** The folders with a `language.json`, as in the app. */
export const pageLanguages = (): string[] =>
  readdirSync(LOCALES).filter((folder) => {
    try {
      readFileSync(path.join(LOCALES, folder, 'language.json'));
      return true;
    } catch {
      return false;
    }
  });

const escapeHtml = (text: string) =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;');

/** Tells search engines which addresses are the same page. */
export function addAlternates(html: string, languages: string[]): string {
  const link = (language: string, address: string) =>
    `    <link rel="alternate" hreflang="${language}" href="${SITE}${address}" />\n`;
  const links = [
    ...languages.map((language) => link(language, languagePath(language))),
    // The bare address picks the visitor's language.
    link('x-default', '/'),
  ].join('');
  return html.replace('  </head>', () => links + '  </head>');
}

/** The English page with the language, title and description of another. */
export function translatePage(
  html: string,
  language: string,
  english: Texts,
  texts: Texts
): string {
  let page = html.replace('<html lang="en">', `<html lang="${language}">`);
  for (const key of ['page.title', 'page.description']) {
    const from = escapeHtml(english[key]);
    if (!page.includes(from))
      throw new Error(`index.html does not have the English ${key}`);
    page = page.replaceAll(from, () => escapeHtml(texts[key] ?? english[key]));
  }
  return page;
}

/**
 * GitHub Pages only answers an address that has a file, so the build writes
 * one per language: `de/index.html` and so on. The script in it is the same.
 * The dev server answers every address with index.html.
 */
export function languagePages(): Plugin {
  return {
    name: 'language-pages',
    apply: 'build',
    // After Vite has written index.html.
    enforce: 'post',
    generateBundle(_options, bundle) {
      const index = bundle['index.html'];
      if (index?.type !== 'asset') this.error('index.html is missing');
      const languages = pageLanguages();
      const html = addAlternates(String(index.source), languages);
      index.source = html;
      const english = readTexts('en');
      for (const language of languages)
        this.emitFile({
          type: 'asset',
          fileName: `${languagePath(language).slice(1)}index.html`,
          source: translatePage(html, language, english, readTexts(language)),
        });
    },
  };
}
