import {
  createTranslations,
  type Catalogue,
} from '@irdashies/shared/i18n/translations';
import { createLanguageStore } from '@irdashies/shared/i18n/languageStore';
import {
  PSEUDO_LANGUAGE,
  pseudoCatalogue,
} from '@irdashies/shared/i18n/pseudo';
import logger from '../utils/logger';

const translations = createTranslations({
  // Only the English files a window can show: a widget's file joins this
  // list when the widget joins TRANSLATED_WIDGETS. Every window bundles them.
  english: import.meta.glob<Catalogue>(
    [
      '../../locales/en/{common,settings}.json',
      '../../locales/en/widgets/{standings,relative,infobar}.json',
      '../../locales/en/widgets/{battle,deltaspeed,laptimelog,laptrace,sectordelta}.json',
      '../../locales/en/widgets/{fuel,pitlanehelper,stintplan,strategytimeline}.json',
      '../../locales/en/widgets/{input,tachometer,shiftlight,carsystems,damage,tyrepanel,brakepressure,cruiseodometer,frictioncircle,steeringmeter,suspensionposition,stinthistory,trackclock,telemetryinspector}.json',
      '../../locales/en/widgets/{radar,blindspotmonitor,fastercarsfrombehind,flag,rejoin,slowcarahead,map,flatmap,cornername,weather,wind}.json',
      '../../locales/en/widgets/{broadcast,broadcastevents,broadcastpodium,broadcastticker,broadcastweather,startinggrid,streamchat,heartrate,garagecover}.json',
      '../../locales/en/widgets/pitstrategy.json',
      '../../locales/en/widgets/gantry.json',
    ],
    {
      eager: true,
      import: 'default',
    }
  ),
  loaders: import.meta.glob<Catalogue>(
    [
      '../../locales/*/**/*.json',
      '!../../locales/en/**',
      '!**/language.json',
      '!**/main.json',
      '!**/site.json',
    ],
    { import: 'default' }
  ),
  onLoadError: (file, error) =>
    logger.error(`[Language] Could not load ${file}`, error),
});

if (import.meta.env.MODE !== 'production')
  translations.addGeneratedLanguage(PSEUDO_LANGUAGE.code, pseudoCatalogue);

/**
 * The language of this window. Starts in English, synchronously, so specs
 * need no setup. CSS picks the font fallbacks from the `lang` attribute.
 */
export const windowLanguage = createLanguageStore(translations, (language) => {
  document.documentElement.lang = language;
});
