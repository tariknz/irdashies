import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LanguageBridge } from '@irdashies/types';
import { toLanguages } from '@irdashies/shared/i18n/languages';
import { mockLanguageBridge } from '../mockLanguageBridge';
import { LanguageSettings } from './LanguageSettings';

const LANGUAGES = toLanguages({
  'locales/en/language.json': { name: 'English' },
  'locales/de/language.json': { name: 'Deutsch' },
});

let bridge: LanguageBridge;
beforeEach(() => {
  bridge = mockLanguageBridge();
  window.languageBridge = bridge;
});
afterEach(() => {
  window.languageBridge = undefined;
});

const picker = (name: string) =>
  screen.getByRole<HTMLSelectElement>('combobox', { name });
const choicesOf = (name: string) =>
  [...picker(name).options].map(({ text }) => text);

it('lists the languages by their own names', () => {
  render(<LanguageSettings languages={LANGUAGES} />);
  expect(choicesOf('App language')).toEqual([
    'Automatic',
    'Deutsch',
    'English',
  ]);
  expect(choicesOf('Overlay language')).toEqual([
    'Same as the app',
    'Deutsch',
    'English',
  ]);
});

it('saves each language apart, and clears one again', async () => {
  const set = vi.spyOn(bridge, 'set');
  render(<LanguageSettings languages={LANGUAGES} />);
  const choose = (name: string, value: string) =>
    act(async () => {
      fireEvent.change(picker(name), { target: { value } });
    });

  await choose('Overlay language', 'de');
  expect(set).toHaveBeenLastCalledWith({ overlay: 'de' });
  expect(picker('Overlay language')).toHaveValue('de');
  expect(picker('App language')).toHaveValue('');

  await choose('App language', 'en');
  expect(set).toHaveBeenLastCalledWith({ app: 'en' });
  await choose('Overlay language', '');
  expect(set).toHaveBeenLastCalledWith({ overlay: null });
  expect(picker('Overlay language')).toHaveValue('');
});

it('keeps the language and says so when a change fails', async () => {
  vi.spyOn(bridge, 'set').mockRejectedValueOnce(new Error('disk'));
  render(<LanguageSettings languages={LANGUAGES} />);
  await act(async () => {
    fireEvent.change(picker('App language'), { target: { value: 'de' } });
  });
  expect(screen.getByRole('alert')).toHaveTextContent(
    'The language could not be changed. Try again.'
  );
  expect(picker('App language')).toHaveValue('');
});

it('warns when the language could not be saved', () => {
  const onChanged = bridge.onChanged;
  bridge.onChanged = (listener) =>
    onChanged((state) => listener({ ...state, saveFailed: true }));
  render(<LanguageSettings languages={LANGUAGES} />);
  expect(screen.getByRole('alert')).toHaveTextContent(
    'Could not save the language. It may reset the next time irDashies starts.'
  );
});

it('is not shown on a page without the app', () => {
  window.languageBridge = undefined;
  const { container } = render(<LanguageSettings />);
  expect(container).toBeEmptyDOMElement();
});
