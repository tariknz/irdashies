import { startPreviewLanguage } from '@irdashies/frontend/i18n/previewLanguage';
import { windowLanguage } from '@irdashies/frontend/i18n/windowLanguage';
import { siteLanguage, startLanguage } from './siteLanguage';

const pageLanguage = () => windowLanguage.getSnapshot().language;

/**
 * In a frame of the website: the page that holds it gives the language, now
 * and later. Resolves when the frame can be shown, in English if the texts
 * are slow; they still apply when they arrive.
 */
export async function followPage(): Promise<void> {
  if (window.parent === window) return;
  // First, so a change while the texts load is not missed.
  windowLanguage.subscribe(() => void siteLanguage.setLanguage(pageLanguage()));
  await startPreviewLanguage();
  await startLanguage(pageLanguage());
}
