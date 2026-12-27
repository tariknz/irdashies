import { Suspense } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { LanguageProvider } from '@irdashies/i18n';
import { createLanguageStore } from '@irdashies/shared/i18n/languageStore';
import { createTranslations } from '@irdashies/shared/i18n/translations';
import english from '../../../locales/en/settings.json';
import common from '../../../locales/en/common.json';
import { saveMenuSort } from './menuSort';
import { SettingsMenu } from './SettingsMenu';

vi.mock('@irdashies/context', () => ({
  useDashboard: () => ({ currentDashboard: undefined }),
  useActiveSimulator: () => null,
  useSimWidgetSupport: () => ({ disabledWidgets: {} }),
}));

vi.mock('./ReleaseNotes/ReleaseNotesStatusContext', () => ({
  useReleaseNotesStatus: () => ({ status: undefined }),
}));

// Without a German name, Fuel stays English, as for a text not translated yet.
const german = {
  'widget.standings.name': 'Tabelle',
  'widget.weather.name': 'Ägypten',
  'widget.wind.name': 'Zugluft',
};

async function renderGermanMenu() {
  const store = createLanguageStore(
    createTranslations({
      english: {
        '/locales/en/settings.json': english,
        '/locales/en/common.json': common,
      },
      loaders: {
        '/locales/de/settings.json': async () => german,
        '/locales/de/common.json': async () => ({}),
      },
      onLoadError: (file, error) => {
        throw new Error(file, { cause: error });
      },
    })
  );
  store.getSnapshot().translator('settings');
  await store.setLanguage('de');
  render(
    <MemoryRouter initialEntries={['/settings/standings']}>
      <LanguageProvider store={store}>
        <Suspense>
          <SettingsMenu />
        </Suspense>
      </LanguageProvider>
    </MemoryRouter>
  );
  const search = await screen.findByRole('searchbox');
  return (query: string) => {
    fireEvent.change(search, { target: { value: query } });
    return screen
      .queryAllByRole('list')
      .flatMap((list) => within(list).queryAllByRole('link'))
      .map((link) => link.textContent);
  };
}

it('finds a widget by its translated and its English name', async () => {
  const find = await renderGermanMenu();
  expect(find('tabel')).toEqual(['Tabelle']);
  expect(find('wind')).toContain('Zugluft');
  expect(find('Fuel')).toContain(english['widget.fuel.name']);
});

it('sorts the translated names as the language does', async () => {
  saveMenuSort('alpha');
  const find = await renderGermanMenu();
  const names = find('');
  expect(names).toEqual(
    [...names].sort((a, b) => (a ?? '').localeCompare(b ?? '', 'de'))
  );
  expect(names).toContain('Ägypten');
});
