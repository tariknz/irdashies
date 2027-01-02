import { Suspense, useEffect } from 'react';
import { act, render, screen } from '@testing-library/react';
import { Trans } from 'react-i18next';
import { expect, it, vi } from 'vitest';
import { createLanguageStore } from '@irdashies/shared/i18n/languageStore';
import {
  createTranslations,
  type Catalogue,
} from '@irdashies/shared/i18n/translations';
import { TRANSLATED_WIDGETS } from '../../locales/translatedWidgets';
import { LanguageProvider, useLanguage, useT, WidgetLanguageOwner } from '.';
import { windowLanguage } from './windowLanguage';

function setup() {
  let finish: (() => void) | undefined;
  const german: Catalogue = {
    title: 'Einstellungen',
    help: 'Lies <b>das</b>',
  };
  const translations = createTranslations({
    english: {
      '/locales/en/settings.json': {
        title: 'Settings',
        help: 'Read <b>it</b>',
      },
      '/locales/en/common.json': { close: 'Close' },
    },
    loaders: {
      '/locales/de/settings.json': () =>
        new Promise((resolve) => {
          finish = () => resolve(german);
        }),
      '/locales/de/common.json': () => Promise.resolve({ close: 'Schließen' }),
    },
    onLoadError: vi.fn(),
  });
  return {
    store: createLanguageStore(translations),
    finishLoading: () => act(async () => finish?.()),
  };
}

const Title = ({ onRender = () => undefined, onMount = () => undefined }) => {
  const t = useT('settings');
  onRender();
  useEffect(onMount, [onMount]);
  return <p>{`${useLanguage()}: ${t('title')}`}</p>;
};

it('is English without a provider or any waiting', () => {
  const Language = () => <p>{useLanguage()}</p>;
  render(<Language />);
  expect(screen.getByText('en')).toBeInTheDocument();
});

it('changes language without remounting, and redraws only text users', async () => {
  const { store, finishLoading } = setup();
  const counts = { title: 0, plain: 0, mounts: 0 };
  const onMount = () => void counts.mounts++;
  const Plain = () => {
    counts.plain++;
    return null;
  };
  render(
    <LanguageProvider store={store}>
      <Suspense fallback="loading">
        <Title onRender={() => void counts.title++} onMount={onMount} />
        <Plain />
      </Suspense>
    </LanguageProvider>
  );
  expect(screen.getByText('en: Settings')).toBeInTheDocument();
  expect(counts).toEqual({ title: 1, plain: 1, mounts: 1 });

  let change: Promise<void> | undefined;
  act(() => {
    change = store.setLanguage('de');
  });
  // The old language stays on screen until the new one is complete.
  expect(screen.getByText('en: Settings')).toBeVisible();
  await finishLoading();
  await act(async () => change);
  expect(screen.getByText('de: Einstellungen')).toBeVisible();
  expect(counts).toEqual({ title: 2, plain: 1, mounts: 1 });
});

it('waits for a file instead of showing English first', async () => {
  const { store, finishLoading } = setup();
  await store.setLanguage('de');
  await act(async () => {
    render(
      <LanguageProvider store={store}>
        <Suspense fallback="loading">
          <Title />
        </Suspense>
      </LanguageProvider>
    );
  });
  expect(screen.getByText('loading')).toBeInTheDocument();
  await finishLoading();
  expect(await screen.findByText('de: Einstellungen')).toBeVisible();
});

it('adds one listener per window, however many texts there are', () => {
  const { store } = setup();
  const subscribe = vi.spyOn(store, 'subscribe');
  const on = vi.spyOn(store.translations.i18n, 'on');
  render(
    <LanguageProvider store={store}>
      {Array.from({ length: 60 }, (_, row) => (
        <Title key={row} />
      ))}
    </LanguageProvider>
  );
  expect(subscribe).toHaveBeenCalledOnce();
  expect(on).not.toHaveBeenCalled();
});

it('draws a sentence with elements through Trans', async () => {
  const { store, finishLoading } = setup();
  const Help = () => (
    <p>
      <Trans
        t={useT('settings')}
        i18nKey="help"
        components={{ b: <strong /> }}
      />
    </p>
  );
  const { container } = render(
    <LanguageProvider store={store}>
      <Help />
    </LanguageProvider>
  );
  expect(container.innerHTML).toBe('<p>Read <strong>it</strong></p>');
  let change: Promise<void> | undefined;
  act(() => {
    change = store.setLanguage('de');
  });
  await finishLoading();
  await act(async () => change);
  expect(container.innerHTML).toBe('<p>Lies <strong>das</strong></p>');
});

it('bundles the English file of every widget a window can show translated', () => {
  const { i18n } = windowLanguage.translations;
  for (const namespace of [
    'common',
    'settings',
    ...TRANSLATED_WIDGETS.map((id) => `widgets/${id}`),
  ])
    expect(i18n.hasResourceBundle('en', namespace), namespace).toBe(true);
});

it('shows a widget without a British file in British English', async () => {
  const translations = createTranslations({
    english: {
      '/locales/en/common.json': { tire: 'Tire', laps: 'Laps' },
      '/locales/en/widgets/relative.json': { position: 'Position' },
    },
    loaders: {
      '/locales/en-GB/common.json': () => Promise.resolve({ tire: 'Tyre' }),
    },
    onLoadError: vi.fn(),
    translatedWidgets: ['relative'],
  });
  await translations.load('en-GB', ['widgets/relative']);
  expect(translations.widgetLanguage('en-GB', 'relative')).toBe('en-GB');
  const t = translations.translator('en-GB', 'widgets/relative');
  expect([t('position'), t('common:tire'), t('common:laps')]).toEqual([
    'Position',
    'Tyre',
    'Laps',
  ]);
});

it('keeps a widget that is not translated in English, shared parts too', async () => {
  // German has Standings and common only, not Relative or the Information Bar.
  const translations = createTranslations({
    english: {
      '/locales/en/common.json': { laps: 'Laps' },
      '/locales/en/widgets/standings.json': { position: 'Position' },
      '/locales/en/widgets/relative.json': {},
      '/locales/en/widgets/infobar.json': {},
    },
    loaders: {
      '/locales/de/common.json': () => Promise.resolve({ laps: 'Runden' }),
      '/locales/de/widgets/standings.json': () =>
        Promise.resolve({ position: 'Platz' }),
    },
    onLoadError: vi.fn(),
    translatedWidgets: ['standings', 'relative', 'infobar'],
  });
  const store = createLanguageStore(translations);
  // A row or bar item Standings shares with the other two.
  const SharedRow = () => {
    const standings = useT('widgets/standings');
    const common = useT('common');
    return (
      <p>{`${useLanguage()} ${standings('position')} ${common('laps')}`}</p>
    );
  };
  await store.setLanguage('de');
  await act(async () => {
    render(
      <LanguageProvider store={store}>
        <Suspense fallback="loading">
          {['standings', 'relative', 'infobar'].map((widget) => (
            <WidgetLanguageOwner key={widget} value={widget}>
              <SharedRow />
            </WidgetLanguageOwner>
          ))}
        </Suspense>
      </LanguageProvider>
    );
  });
  expect(
    (await screen.findAllByRole('paragraph')).map((row) => row.textContent)
  ).toEqual(['de Platz Runden', 'en Position Laps', 'en Position Laps']);
});
