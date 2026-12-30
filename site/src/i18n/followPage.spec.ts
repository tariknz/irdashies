import { afterEach, expect, it, vi } from 'vitest';
import { windowLanguage } from '@irdashies/frontend/i18n/windowLanguage';
import { followPage } from './followPage';
import { siteLanguage } from './siteLanguage';

vi.mock('@irdashies/frontend/i18n/previewLanguage', () => ({
  startPreviewLanguage: () => windowLanguage.setLanguage('de'),
}));

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('shows the frame in English while its texts are slow, then translates it', async () => {
  vi.spyOn(window, 'parent', 'get').mockReturnValue({} as Window);
  // The app's texts are there already, so only the site's file is slow.
  await windowLanguage.translations.load('de', new Set(['common']));
  vi.useFakeTimers();
  let arrive = (): void => undefined;
  const load = siteLanguage.translations.load;
  vi.spyOn(siteLanguage.translations, 'load').mockImplementation(
    async (...args) => {
      await new Promise<void>((resolve) => (arrive = resolve));
      await load(...args);
    }
  );
  const shown = vi.fn();
  void followPage().then(shown);

  await vi.advanceTimersByTimeAsync(1900);
  expect(shown).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(200);
  expect(shown).toHaveBeenCalledOnce();
  expect(siteLanguage.getSnapshot().language).toBe('en');

  vi.useRealTimers();
  arrive();
  await vi.waitFor(() =>
    expect(siteLanguage.getSnapshot().language).toBe('de')
  );
});
