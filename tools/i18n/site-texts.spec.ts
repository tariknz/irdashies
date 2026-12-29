// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  addAlternates,
  addTexts,
  pageLanguages,
  readTexts,
  translatePage,
} from '../../site/languagePages';
import {
  availableLanguages,
  languageCodes,
} from '../../src/shared/i18n/languages';

const root = path.resolve(import.meta.dirname, '../..');
const read = (file: string) => readFileSync(path.join(root, file), 'utf8');
const localePath = (language: string, file: string) =>
  path.join(root, 'src/locales', language, `${file}.json`);
const texts = (language: string, file: string) =>
  JSON.parse(readFileSync(localePath(language, file), 'utf8')) as Record<
    string,
    string
  >;

it('has the English title and description of index.html', () => {
  const page = read('site/index.html');
  const site = texts('en', 'site');
  expect(page).toContain(`<title>${site['page.title']}</title>`);
  expect(page.split(`content="${site['page.description']}"`)).toHaveLength(3);
});

it('builds a page for each language of the app', () => {
  expect(pageLanguages().sort()).toEqual(
    languageCodes(availableLanguages).sort()
  );
});

it('links the pages of all languages, and the one that picks', () => {
  const page = addAlternates(read('site/index.html'), ['en', 'pt-BR']);
  expect(page.match(/<link rel="alternate"[^>]*>/g)).toEqual([
    '<link rel="alternate" hreflang="en" href="https://www.irdashies.com/en/" />',
    '<link rel="alternate" hreflang="pt-BR" href="https://www.irdashies.com/pt-br/" />',
    '<link rel="alternate" hreflang="x-default" href="https://www.irdashies.com/" />',
  ]);
});

it('escapes the texts of a page', () => {
  const page = translatePage(
    read('site/index.html'),
    'fr',
    texts('en', 'site'),
    { 'page.title': '$& <b> "é"', 'page.description': 'A & B' }
  );
  expect(page).toContain('<html lang="fr">');
  expect(page).toContain('<title>$&amp; &lt;b> &quot;é&quot;</title>');
  expect(page.split('content="A &amp; B"')).toHaveLength(3);
});

it('puts the texts in the page, whatever they contain', () => {
  const texts = { a: '</script><b> $&', b: '日本語' };
  const page = addTexts(read('site/index.html'), 'ja', texts);
  const [, json] = /data-texts="ja">(.*?)<\/script>/.exec(page) ?? [];
  expect(JSON.parse(json)).toEqual(texts);
});

it('builds a page for a language that has no site.json yet', () => {
  expect(readTexts('xx')).toEqual({});
  const english = readTexts('en');
  const page = translatePage(read('site/index.html'), 'xx', english, {});
  expect(page).toContain('<html lang="xx">');
  expect(page).toContain(`<title>${english['page.title']}</title>`);
});

describe.each(languageCodes(availableLanguages))('%s', (language) => {
  // What a visitor reads: English where a text is not translated.
  const translated = readTexts(language);
  const site = { ...readTexts('en'), ...translated };

  // A visitor looks for these words in the app.
  it.each([
    ['openKneeboard.help.description', 'settings', 'Enable Web Server'],
    ['openKneeboard.help.description', 'settings', 'General'],
    ['openKneeboard.help.description', 'settings', 'Profiles'],
    ['openKneeboard.step.copyLink', 'main', 'Single widgets'],
    ['features.obs.alt', 'settings', 'Copy for OBS'],
  ])('%s quotes the %s text "%s"', (key, file, label) => {
    const english = texts('en', file);
    // An English text quotes the English label.
    const app =
      key in translated && existsSync(localePath(language, file))
        ? texts(language, file)
        : {};
    const labels = Object.keys(english)
      .filter((name) => english[name] === label)
      .map((name) => app[name] ?? label);
    expect(labels).not.toHaveLength(0);
    expect(labels.some((text) => site[key].includes(text))).toBe(true);
  });

  it('keeps the names of OpenKneeboard’s own menus', () => {
    expect(site['openKneeboard.step.addTab']).toContain('Settings → Tabs');
    expect(site['openKneeboard.step.addTab']).toContain('Web Dashboard');
    expect(site['openKneeboard.step.position']).toContain('Settings → VR');
  });
});
