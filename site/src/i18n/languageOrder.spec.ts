import { expect, it } from 'vitest';
import {
  availableLanguages,
  languageCodes,
} from '@irdashies/shared/i18n/languages';
import { LANGUAGE_ORDER, menuLanguages, orderLanguages } from './languageOrder';

it('lists every language of the app once, in the chosen order', () => {
  const codes = languageCodes(menuLanguages);
  const known = LANGUAGE_ORDER.filter((code) => codes.includes(code));
  // A misspelled code would silently lose its place.
  expect(known).toEqual(LANGUAGE_ORDER);
  expect(codes.slice(0, known.length)).toEqual(known);
  expect([...codes].sort()).toEqual(languageCodes(availableLanguages).sort());
});

it('puts a language without a place last, by name', () => {
  const languages = ['de', 'en', 'it', 'pl'].map((code) => ({
    code,
    name: code,
  }));
  expect(languageCodes(orderLanguages(languages, ['en', 'de']))).toEqual([
    'en',
    'de',
    'it',
    'pl',
  ]);
});
