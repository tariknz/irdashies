import { describe, expect, it, vi } from 'vitest';
import { createLanguageStore } from './languageStore';
import { createTranslations, type Catalogue } from './translations';
import { pseudoCatalogue } from './pseudo';

const file = (name: string) => `../../locales/${name}.json`;

function setup(translatedWidgets = ['fuel']) {
  const german: Record<string, Catalogue> = {
    'de/common': { 'units.laps_one': 'Runde', 'units.laps_other': 'Runden' },
    'de/settings': { 'page.title': 'Einstellungen' },
    'de/widgets/fuel': { title: 'Kraftstoff' },
    'de/widgets/wind': { title: 'Wind (de)' },
    'ru/common': {
      'units.laps_one': '{{count}} круг',
      'units.laps_few': '{{count}} круга',
      'units.laps_many': '{{count}} кругов',
      'units.laps_other': '{{count}} круга',
    },
  };
  const loaders = Object.fromEntries(
    Object.entries(german).map(([name, texts]) => [
      file(name),
      vi.fn(() => Promise.resolve(texts)),
    ])
  );
  const onLoadError = vi.fn();
  const translations = createTranslations({
    english: {
      [file('en/common')]: {
        'units.laps_one': 'lap',
        'units.laps_other': 'laps',
        close: 'Close',
      },
      [file('en/settings')]: { 'page.title': 'Settings', hi: 'Hi {{name}}' },
      [file('en/widgets/fuel')]: { title: 'Fuel', 'pit.window': 'Window' },
      [file('en/widgets/wind')]: { title: 'Wind' },
    },
    loaders,
    onLoadError,
    translatedWidgets,
  });
  return { translations, loaders, onLoadError };
}

describe('createTranslations', () => {
  it('has English at once, with dotted keys, plurals and other files', () => {
    const { translations } = setup();
    expect(translations.ready('en', 'settings')).toBeUndefined();
    const t = translations.translator('en', 'settings');
    expect(t('page.title')).toBe('Settings');
    expect(t('hi', { name: '<b>{{x}} & $t(close)' })).toBe(
      'Hi <b>{{x}} & $t(close)'
    );
    expect(t('common:units.laps', { count: 1 })).toBe('lap');
    expect(t('common:units.laps', { count: 3 })).toBe('laps');
  });

  it('works without any files', () => {
    const translations = createTranslations({
      english: {},
      loaders: {},
      onLoadError: vi.fn(),
    });
    expect(translations.ready('en', 'common')).toBeUndefined();
    expect(translations.translator('en', 'common')('some.key')).toBe(
      'some.key'
    );
  });

  it('loads only the files asked for, once', async () => {
    const { translations, loaders } = setup();
    const loading = translations.ready('de', 'settings');
    expect(translations.ready('de', 'settings')).toBe(loading);
    await loading;
    await translations.load('de', ['settings']);
    expect(translations.ready('de', 'settings')?.status).toBe('fulfilled');
    expect(loaders[file('de/settings')]).toHaveBeenCalledOnce();
    expect(loaders[file('de/common')]).toHaveBeenCalledOnce();
    expect(loaders[file('de/widgets/fuel')]).not.toHaveBeenCalled();
    const t = translations.translator('de', 'settings');
    expect(t('page.title')).toBe('Einstellungen');
    expect(t('common:units.laps', { count: 2 })).toBe('Runden');
  });

  it('falls back to English key by key', async () => {
    const { translations } = setup();
    await translations.load('de', ['widgets/fuel']);
    const t = translations.translator('de', 'widgets/fuel');
    expect(t('title')).toBe('Kraftstoff');
    expect(t('pit.window')).toBe('Window');
    expect(t('common:close')).toBe('Close');
  });

  it("uses the language's own plurals", async () => {
    const { translations } = setup();
    await translations.load('ru', ['common']);
    const t = translations.translator('ru', 'common');
    expect([1, 2, 5, 21].map((count) => t('units.laps', { count }))).toEqual([
      '1 круг',
      '2 круга',
      '5 кругов',
      '21 круг',
    ]);
  });

  it('keeps a whole widget in English when it is not translated', async () => {
    const { translations, loaders } = setup();
    // Not on the list, although a file exists.
    expect(translations.ready('de', 'widgets/wind')).toBeUndefined();
    await translations.load('de', ['widgets/wind', 'settings']);
    const wind = translations.translator('de', 'widgets/wind');
    expect(wind('title')).toBe('Wind');
    // Shared words too, even though German has them.
    expect(wind('common:units.laps', { count: 2 })).toBe('laps');
    expect(loaders[file('de/widgets/wind')]).not.toHaveBeenCalled();
    // On the list, but this language has no file for it.
    const fuel = translations.translator('ru', 'widgets/fuel');
    expect(fuel('common:units.laps', { count: 2 })).toBe('laps');
  });

  it('shows English and reports a file that does not load', async () => {
    const { translations, loaders, onLoadError } = setup();
    loaders[file('de/settings')].mockRejectedValue(new Error('gone'));
    await translations.load('de', ['settings']);
    expect(onLoadError).toHaveBeenCalledExactlyOnceWith(
      'de/settings',
      expect.any(Error)
    );
    expect(translations.ready('de', 'settings')?.status).toBe('fulfilled');
    expect(translations.translator('de', 'settings')('page.title')).toBe(
      'Settings'
    );
  });

  it('makes a generated language from English, without loading', () => {
    const { translations } = setup();
    translations.addGeneratedLanguage('en-XA', pseudoCatalogue);
    expect(translations.ready('en-XA', 'settings')).toBeUndefined();
    expect(translations.translator('en-XA', 'settings')('page.title')).toMatch(
      /^\[Šéţţîñĝš/
    );
    expect(translations.translator('en-XA', 'widgets/wind')('title')).toBe(
      'Wind'
    );
  });
});

describe('createLanguageStore', () => {
  it('switches once the files in use have loaded, and tells listeners', async () => {
    const { translations, loaders } = setup();
    const applied = vi.fn();
    const store = createLanguageStore(translations, applied);
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);
    const english = store.getSnapshot().translator('settings');
    expect(store.getSnapshot().translator('settings')).toBe(english);

    const change = store.setLanguage('de');
    expect(store.getSnapshot().language).toBe('en');
    await change;
    expect(applied).toHaveBeenCalledExactlyOnceWith('de');
    expect(listener).toHaveBeenCalledOnce();
    const snapshot = store.getSnapshot();
    expect(snapshot.ready('settings')?.status).toBe('fulfilled');
    expect(snapshot.translator('settings')('page.title')).toBe('Einstellungen');
    expect(loaders[file('de/widgets/fuel')]).not.toHaveBeenCalled();

    await store.setLanguage('de');
    expect(listener).toHaveBeenCalledOnce();
    unsubscribe();
    await store.setLanguage('en');
    expect(listener).toHaveBeenCalledOnce();
  });

  it('also loads a file first used while the others load', async () => {
    const { translations } = setup();
    const store = createLanguageStore(translations);
    store.getSnapshot().translator('settings');
    const change = store.setLanguage('de');
    store.getSnapshot().translator('widgets/fuel');
    await change;
    expect(store.getSnapshot().ready('widgets/fuel')?.status).toBe('fulfilled');
  });

  it('lets the last of several quick changes win', async () => {
    const { translations } = setup();
    const store = createLanguageStore(translations);
    store.getSnapshot().translator('settings');
    await Promise.all([store.setLanguage('de'), store.setLanguage('en')]);
    expect(store.getSnapshot().language).toBe('en');
    await Promise.all([store.setLanguage('de'), store.setLanguage('ru')]);
    expect(store.getSnapshot().language).toBe('ru');
  });
});
