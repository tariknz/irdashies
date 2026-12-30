import { describe, expect, it } from 'vitest';
import {
  availableLanguages,
  closestLanguage,
  languageCodes,
  matchLanguage,
  selectableLanguages,
  toLanguages,
} from './languages';
import { PSEUDO_LANGUAGE } from './pseudo';

const ALL = 'de en en-GB es fr ja ko pt-BR pt-PT ru zh-CN'.split(' ');

describe('matchLanguage', () => {
  it.each([
    ['de', 'de'],
    ['de-AT', 'de'],
    ['DE-at', 'de'],
    ['es-419', 'es'],
    ['en', 'en'],
    ['en-US', 'en'],
    ['en-CA', 'en'],
    ['en-GB', 'en-GB'],
    ['en-gb', 'en-GB'],
    ['en-AU', 'en-GB'],
    ['en-NZ', 'en-GB'],
    ['en-Latn-GB', 'en-GB'],
    ['en-Shaw', undefined],
    ['en-Shaw-GB', undefined],
    ['pt-PT', 'pt-PT'],
    ['pt-AO', 'pt-PT'],
    ['pt-MZ', 'pt-PT'],
    ['pt-BR', 'pt-BR'],
    ['pt', 'pt-BR'],
    ['pt-CH', 'pt-BR'],
    ['zh', 'zh-CN'],
    ['zh-CN', 'zh-CN'],
    ['zh-SG', 'zh-CN'],
    ['zh-Hans', 'zh-CN'],
    ['zh-Hans-HK', 'zh-CN'],
    ['zh-TW', undefined],
    ['zh-HK', undefined],
    ['zh-Hant', undefined],
    ['zh-Hant-CN', undefined],
    ['sv-SE', undefined],
    ['', undefined],
    ['../en', undefined],
    ['de_DE', undefined],
  ])('%s gives %s', (requested, expected) => {
    expect(matchLanguage(requested, ALL)).toBe(expected);
  });

  it('finds the Chinese folder under any of its names', () => {
    for (const folder of ['zh', 'zh-CN', 'zh-Hans']) {
      expect(matchLanguage('zh-SG', ['en', folder])).toBe(folder);
      expect(matchLanguage('zh-TW', ['en', folder])).toBeUndefined();
    }
    expect(matchLanguage('zh-HK', ['zh-CN', 'zh-Hant'])).toBe('zh-Hant');
    // Any language whose folder names a script or region.
    expect(matchLanguage('sr-Latn-RS', ['en', 'sr-Latn'])).toBe('sr-Latn');
    expect(matchLanguage('sr-RS', ['en', 'sr-Latn'])).toBeUndefined();
    expect(matchLanguage('es-MX', ['en', 'es-ES'])).toBe('es-ES');
  });

  it('never returns a language that is not there', () => {
    expect(matchLanguage('pt-PT', ['en', 'pt-BR'])).toBeUndefined();
    expect(matchLanguage('pt-BR', ['en', 'pt-PT'])).toBeUndefined();
    expect(matchLanguage('de-DE', ['en'])).toBeUndefined();
    expect(matchLanguage('en-GB', ['de', 'en'])).toBe('en');
  });
});

describe('closestLanguage', () => {
  it('follows the order of the system languages, then English', () => {
    expect(closestLanguage(['sv-SE', 'fr-CA', 'de'], ALL)).toBe('fr');
    expect(closestLanguage(['zh-TW', 'ja-JP'], ALL)).toBe('ja');
    expect(closestLanguage(['zh-TW'], ALL)).toBe('en');
    expect(closestLanguage(['en-Shaw-GB', 'de'], ALL)).toBe('de');
    expect(closestLanguage([], ALL)).toBe('en');
    expect(closestLanguage(['de-DE'], ['en'])).toBe('en');
  });
});

describe('the language list', () => {
  it('is made from the folders', () => {
    expect(
      toLanguages({
        '../../locales/en/language.json': { name: 'English' },
        '../../locales/de/language.json': { name: 'Deutsch' },
        '../../locales/xx/language.json': {},
      })
    ).toEqual([
      { code: 'de', name: 'Deutsch' },
      { code: 'en', name: 'English' },
    ]);
    expect(availableLanguages).toContainEqual({ code: 'en', name: 'English' });
  });

  it('has the pseudo-language outside production only', () => {
    expect(languageCodes(availableLanguages)).not.toContain(
      PSEUDO_LANGUAGE.code
    );
    expect(selectableLanguages).toContain(PSEUDO_LANGUAGE);
  });
});
