import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { WIDGET_MANIFESTS } from '@irdashies/types';
import { TRANSLATED_WIDGETS } from '../../src/locales/translatedWidgets';
import { checkCatalogues, displayLength } from './check-catalogues';

const options = { widgetIds: ['fuel', 'wind'], translatedWidgets: ['fuel'] };

const ENGLISH = {
  title: 'Fuel',
  greeting: 'Hello {{name}}',
  laps_one: '{{count}} lap',
  laps_other: '{{count}} laps',
  'last.short': 'Last',
};

/** Checks one German-like file against ENGLISH. */
const check = (
  texts: Record<string, unknown>,
  { language = 'de', file = 'common.json', limits = {} } = {}
) =>
  checkCatalogues(
    {
      'en/language.json': '{"name":"English"}',
      'en/common.json': JSON.stringify(ENGLISH),
      'en/widgets/fuel.json': '{"title":"Fuel"}',
      'en/widgets/wind.json': '{"title":"Wind"}',
      [`${language}/language.json`]: '{"name":"Its name"}',
      [`${language}/${file}`]: JSON.stringify(texts),
      'limits.json': JSON.stringify({ 'common:last.short': 6, ...limits }),
    },
    options
  );

describe('the files in src/locales', () => {
  const root = path.resolve('src/locales');
  const files = Object.fromEntries(
    readdirSync(root, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.json'))
      .map((file) => [
        file.replaceAll('\\', '/'),
        readFileSync(path.join(root, file), 'utf8'),
      ])
  );

  it('have no mistakes', () => {
    const { errors, missing } = checkCatalogues(files, {
      widgetIds: WIDGET_MANIFESTS.map(({ id }) => id),
      translatedWidgets: TRANSLATED_WIDGETS,
    });
    for (const [language, keys] of Object.entries(missing))
      console.info(
        `${language}: ${keys.length} texts still in English\n  ${keys.join('\n  ')}`
      );
    expect(errors).toEqual([]);
  });

  it('are where the app looks for them', () => {
    expect(existsSync(path.join(root, 'en/language.json'))).toBe(true);
  });
});

describe('checkCatalogues', () => {
  it('accepts a correct translation and reports what is missing', () => {
    expect(
      check({
        title: 'Kraftstoff',
        greeting: 'Hallo {{name}}',
        laps_one: 'Eine Runde',
        laps_other: '{{count}} Runden',
      })
    ).toEqual({
      errors: [],
      missing: { de: ['common:last.short', 'widgets/fuel:title'] },
    });
  });

  it('reports only American words as missing in British English', () => {
    const files = {
      'en/language.json': '{"name":"English"}',
      'en/common.json':
        '{"a":"Tire color","b":"Resize 4 sizes","c":"Customize","d":"On pit road"}',
      'en-GB/language.json': '{"name":"English (UK)"}',
      'en-GB/common.json': '{"a":"Tyre colour"}',
    };
    expect(checkCatalogues(files, options)).toEqual({
      errors: [],
      missing: { 'en-GB': ['common:c', 'common:d'] },
    });
  });

  it.each<[string, Record<string, unknown>, string]>([
    ['a value that is not a text', { title: 4 }, 'title: not a text'],
    ['an empty text', { title: ' ' }, 'title: empty'],
    ['a bad key', { 'tit le': 'x' }, 'tit le: not a valid key'],
    ['an unknown key', { titel: 'x' }, 'titel: not a key in English'],
    ['a lost placeholder', { greeting: 'Hallo' }, 'differ from English: name'],
    [
      'a renamed placeholder',
      { greeting: 'Hallo {{nome}}' },
      'differ from English: name, nome',
    ],
    ['a broken placeholder', { title: 'a {{b}' }, 'title: broken placeholder'],
    ['nesting', { title: '$t(greeting)' }, 'title: contains $t('],
    ['a lost plural', { laps: '{{count}}' }, 'laps: must be plural'],
    [
      'a missing plural form',
      { laps_other: '{{count}} Runden' },
      'laps: needs the plural one',
    ],
    [
      'a plural form the language lacks',
      { laps_one: 'x', laps_few: '{{count}}', laps_other: '{{count}}' },
      'laps_few: de has no such plural',
    ],
    [
      'a plural that English does not have',
      { title_one: 'x', title_other: 'x' },
      'title: is not plural in English',
    ],
    [
      'the number missing where it varies',
      { laps_one: 'Eine Runde', laps_other: 'Runden' },
      'laps_other: placeholders differ from English: count',
    ],
    ['a text over its limit', { 'last.short': 'Letzte.' }, '7 characters'],
  ])('rejects %s', (_name, texts, message) => {
    const { errors } = check(texts);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain(message);
  });

  it('asks for the plural forms of the language itself', () => {
    const russian = {
      laps_one: '{{count}} круг',
      laps_few: '{{count}} круга',
      laps_many: '{{count}} кругов',
      laps_other: '{{count}} круга',
    };
    expect(check(russian, { language: 'ru' }).errors).toEqual([]);
    const { laps_one, laps_few, laps_other } = russian;
    expect(
      check({ laps_one, laps_few, laps_other }, { language: 'ru' }).errors
    ).toEqual(['ru/common.json: laps: needs the plural many']);
    const single = { laps_other: '{{count}}周' };
    expect(check(single, { language: 'ja' }).errors).toEqual([]);
    // Its form for whole millions may be left out.
    const spanish = {
      laps_one: '{{count}} vuelta',
      laps_other: '{{count}} vueltas',
    };
    expect(check(spanish, { language: 'es' }).errors).toEqual([]);
  });

  it.each([
    ['ru', 'many', 'кругов'],
    ['ru', 'one', 'круг'],
    ['fr', 'one', 'tour'],
    ['pt-BR', 'one', 'volta'],
    ['es', 'many', 'de vueltas'],
  ])('needs the number in %s "%s", which is several numbers', (...row) => {
    const [language, form, text] = row;
    const { errors } = check({ [`laps_${form}`]: text }, { language });
    expect(errors).toContain(
      `${language}/common.json: laps_${form}: placeholders differ from English: count`
    );
  });

  it.each(['de', 'es', 'pt-PT'])(
    'lets %s leave the number out of "one", which is only 1',
    (language) => {
      const texts = { laps_one: 'x', laps_other: '{{count}} x' };
      expect(check(texts, { language }).errors).toEqual([]);
    }
  );

  it('counts wide characters double', () => {
    expect(displayLength('上一圈')).toBe(6);
    expect(displayLength('ラップ')).toBe(6);
    expect(displayLength('Vorh.')).toBe(5);
    expect(
      check({ 'last.short': '上一圈' }, { language: 'zh-CN' }).errors
    ).toEqual([]);
    expect(
      check({ 'last.short': '上一圈速' }, { language: 'zh-CN' }).errors
    ).toEqual(['zh-CN/common.json: last.short: 8 characters, limit 6']);
  });

  it('rejects files that the app would not read', () => {
    expect(check({ title: 'x' }, { file: 'widgets/wind.json' }).errors).toEqual(
      [
        'de/widgets/wind.json: has no effect until translatedWidgets.ts lists the widget',
      ]
    );
    expect(check({ title: 'x' }, { file: 'widgets/fuel.json' }).errors).toEqual(
      []
    );
    expect(check({}, { file: 'widgets/feul.json' }).errors).toEqual([
      'de/widgets/feul.json: unknown file',
    ]);
    expect(check({}, { language: 'pt-br' }).errors).toEqual([
      'pt-br: not a language code such as pt-BR',
    ]);
  });

  it('finds a key written twice however the file is laid out', () => {
    const twice = (content: string) =>
      checkCatalogues({ 'en/settings.json': content }, options).errors.includes(
        'en/settings.json: the same key twice'
      );
    expect(twice('{"a": "x", "a": "y"}')).toBe(true);
    expect(twice('{"a": "x", "\\u0061": "y"}')).toBe(true);
    // A quote and a colon inside a text are not a key.
    expect(twice('{"a": "say \\"a\\": now", "b": "a"}')).toBe(false);
  });

  it('rejects broken files', () => {
    const { errors } = checkCatalogues(
      {
        'en/common.json': '{"a": "x",}',
        'en/main.json': '["x"]',
        'en/settings.json': '{\n  "a": "x",\n  "a": "y"\n}',
      },
      options
    );
    expect(errors).toEqual([
      'en/common.json: not valid JSON',
      'en/main.json: not an object',
      'en/settings.json: the same key twice',
      'en/language.json: has no name',
    ]);
  });

  it('keeps the limits in step with English', () => {
    expect(
      check({}, { limits: { 'common:gone.short': 4, 'common:title': 9 } })
        .errors
    ).toEqual([
      'limits.json: common:gone.short: not a key in English',
      'limits.json: common:title: only .short keys have a limit',
    ]);
    expect(
      checkCatalogues(
        {
          'en/language.json': '{"name":"English"}',
          'en/common.json': '{"a.short":"A"}',
          'limits.json': '{}',
        },
        options
      ).errors
    ).toEqual(['limits.json: no limit for common:a.short']);
  });
});
