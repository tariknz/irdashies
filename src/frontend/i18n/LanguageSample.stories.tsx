import type { Meta, StoryObj } from '@storybook/react-vite';
import { Trans } from 'react-i18next';
import {
  createTranslations,
  type Catalogue,
} from '@irdashies/shared/i18n/translations';
import { createLanguageStore } from '@irdashies/shared/i18n/languageStore';
import {
  PSEUDO_LANGUAGE,
  pseudoCatalogue,
} from '@irdashies/shared/i18n/pseudo';
import { LanguageProvider, useT } from '.';

/**
 * Sample texts of its own, not the app's, so the toolbar's language switch,
 * the font fallbacks and the overflow scan can be checked on their own.
 */
const english: Catalogue = {
  laps_one: '{{count}} lap left',
  laps_other: '{{count}} laps left',
  help: 'Read the <b>pit window</b> before you box.',
  fuel: 'Fuel to finish',
  'lastLap.short': 'Last',
};
const samples: Record<string, Catalogue> = {
  ru: { fuel: 'Топливо до финиша' },
  ja: { fuel: '完走に必要な燃料 直' },
  'zh-CN': { fuel: '完赛所需燃油 直' },
  ko: { fuel: '완주에 필요한 연료' },
};
const translations = createTranslations({
  english: { '/locales/en/common.json': english },
  loaders: Object.fromEntries(
    Object.entries(samples).map(([language, catalogue]) => [
      `/locales/${language}/common.json`,
      () => Promise.resolve(catalogue),
    ])
  ),
  onLoadError: () => undefined,
});
translations.addGeneratedLanguage(PSEUDO_LANGUAGE.code, pseudoCatalogue);
const store = createLanguageStore(translations);

const Texts = () => {
  const t = useT('common');
  return (
    <div className="overlay-window overlay-theme-font-face-lato p-4 text-white">
      <p data-testid="fuel">{t('fuel')}</p>
      <p>{t('laps', { count: 1 })}</p>
      <p>{t('laps', { count: 5 })}</p>
      <p>
        <Trans t={t} i18nKey="help" components={{ b: <strong /> }} />
      </p>
      {/* Fits in English only: the overflow scan must report this one. */}
      <div className="w-[90px] truncate" data-testid="tight">
        {t('fuel')}
      </div>
      <table>
        <thead>
          <tr>
            <th>{t('lastLap.short')}</th>
            <th data-testid="wide">{t('fuel')}</th>
          </tr>
        </thead>
      </table>
    </div>
  );
};

const meta: Meta = {
  title: 'Localization/Sample',
  loaders: [
    async ({ globals }) => {
      await store.setLanguage(String(globals.language ?? 'en'));
    },
  ],
  render: () => (
    <LanguageProvider store={store}>
      <Texts />
    </LanguageProvider>
  ),
};
export default meta;

export const Sample: StoryObj = {};
