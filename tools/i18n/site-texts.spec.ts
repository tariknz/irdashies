// @vitest-environment node
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  availableLanguages,
  languageCodes,
} from '../../src/shared/i18n/languages';

const root = path.resolve(import.meta.dirname, '../..');
const read = (file: string) => readFileSync(path.join(root, file), 'utf8');
const texts = (language: string, file: string) =>
  JSON.parse(read(`src/locales/${language}/${file}.json`)) as Record<
    string,
    string
  >;

it('has the English title and description of index.html', () => {
  const page = read('site/index.html');
  const site = texts('en', 'site');
  expect(page).toContain(`<title>${site['page.title']}</title>`);
  expect(page.split(`content="${site['page.description']}"`)).toHaveLength(3);
});

describe.each(languageCodes(availableLanguages))('%s', (language) => {
  const site = texts(language, 'site');

  // A visitor looks for these words in the app.
  it.each([
    ['openKneeboard.help.description', 'settings', 'Enable Web Server'],
    ['openKneeboard.help.description', 'settings', 'General'],
    ['openKneeboard.help.description', 'settings', 'Profiles'],
    ['openKneeboard.step.copyLink', 'main', 'Single widgets'],
    ['features.obs.alt', 'settings', 'Copy for OBS'],
  ])('%s quotes the %s text "%s"', (key, file, label) => {
    const english = texts('en', file);
    const app = texts(language, file);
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
