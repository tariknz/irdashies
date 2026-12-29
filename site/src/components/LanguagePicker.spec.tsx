import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { windowLanguage } from '@irdashies/frontend/i18n/windowLanguage';
import { previewLanguageReady } from '../i18n/previewLanguage';
import { siteLanguage } from '../i18n/siteLanguage';
import { LanguagePicker } from './LanguagePicker';

beforeEach(async () => {
  localStorage.clear();
  await previewLanguageReady;
  await siteLanguage.setLanguage('en');
});

it('names each language in that language', () => {
  render(<LanguagePicker />);
  const options = screen.getAllByRole<HTMLOptionElement>('option');
  expect(options.map(({ textContent }) => textContent)).toEqual(
    expect.arrayContaining(['English', 'Deutsch', 'Français', '日本語'])
  );
  expect(screen.getByRole('option', { name: 'Deutsch' })).toHaveAttribute(
    'lang',
    'de'
  );
  // The made-up test language is for developers, by `?lang=en-XA` only.
  expect(options.map(({ value }) => value)).not.toContain('en-XA');
});

it('shows the choice at once, then the page and its previews follow', async () => {
  render(<LanguagePicker />);
  const picker = screen.getByRole('combobox', { name: 'Language' });
  fireEvent.change(picker, { target: { value: 'de' } });
  expect(picker).toHaveValue('de');
  expect(await screen.findByRole('combobox', { name: 'Sprache' })).toHaveValue(
    'de'
  );
  await vi.waitFor(() =>
    expect(windowLanguage.getSnapshot().language).toBe('de')
  );
  expect(localStorage.getItem('irdashies:language')).toBe('de');
});
