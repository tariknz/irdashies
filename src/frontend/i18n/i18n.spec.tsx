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
import { LanguageProvider, useLanguage, useT } from '.';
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
