import { expect, it } from 'vitest';
import { dateLocale } from './dateLocale';

it('keeps the regional order of a computer in the same language', () => {
  expect(dateLocale('pt-BR', 'pt-PT')).toBeUndefined();
  expect(dateLocale('de', 'de-AT')).toBeUndefined();
});

it('follows the interface on a computer in another language', () => {
  expect(dateLocale('de', 'en-US')).toBe('de');
});

it('leaves dates of the English interface to the computer', () => {
  expect(dateLocale('en', 'fr-FR')).toBeUndefined();
});
