import { windowLanguage } from '@irdashies/frontend/i18n/windowLanguage';
import { siteLanguage } from './siteLanguage';

const follow = () =>
  windowLanguage.setLanguage(siteLanguage.getSnapshot().language);

/**
 * The previews draw the app's own widgets and settings, which read the app's
 * language. It follows the page's from here on. Loaded with the first
 * preview, as it brings the app's English texts; wait for this before
 * showing one, so it does not open in English.
 */
export const previewLanguageReady = follow();
siteLanguage.subscribe(() => void follow());
