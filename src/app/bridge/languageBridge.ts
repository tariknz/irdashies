import { app, BrowserWindow, ipcMain } from 'electron';
import path from 'node:path';
import type { LanguagePreference } from '@irdashies/types';
type LanguageRole = keyof LanguagePreference;
import {
  languageCodes,
  selectableLanguages,
} from '@irdashies/shared/i18n/languages';
import { mainLanguage } from '../i18n/mainLanguage';
import {
  applyLanguagePreference,
  getLanguageState,
  mergeLanguageChange,
  onLanguageChanged,
  setLanguageSaveFailed,
} from '../services/language';
import { openLanguagePreference } from '../storage/languagePreference';
import { defineRendererSubscriptionBridge } from './defineBridge';

/** Await before any window opens: windows ask for their language to render. */
export async function setupLanguageBridge() {
  const available = languageCodes(selectableLanguages);
  const systemLanguages = app.getPreferredSystemLanguages();
  const apply = (next: LanguagePreference) =>
    applyLanguagePreference(next, systemLanguages, available);
  const preference = await openLanguagePreference(
    path.join(app.getPath('userData'), 'language.json'),
    (language) => available.includes(language),
    // A file read late keeps the language the user did not change.
    (recovered) => apply(recovered),
    setLanguageSaveFailed
  );
  await mainLanguage.setLanguage(apply(preference.value).app);

  const subscriptions = defineRendererSubscriptionBridge({
    name: 'language',
    isValidKey: (value: unknown): value is 'state' => value === 'state',
    onSubscribe: (sender) =>
      sender.send('language:changed', getLanguageState()),
  });
  const unsubscribe = onLanguageChanged((state) => {
    void mainLanguage.setLanguage(state.app);
    // Hidden windows too: the Gantry and Settings are kept, not reloaded, and
    // a change is one small message when the user picks a language.
    for (const window of BrowserWindow.getAllWindows()) {
      if (
        !window.isDestroyed() &&
        subscriptions.registry.has(window.webContents.id, 'state')
      )
        window.webContents.send('language:changed', state);
    }
  });
  ipcMain.handle('language:get', () => getLanguageState());
  ipcMain.handle('language:set', (_event, change: unknown) => {
    const next = mergeLanguageChange(preference.value, change, available);
    // Validated above: the keys of the change are the roles the user chose.
    preference.save(next, Object.keys(change as object) as LanguageRole[]);
    return apply(next);
  });

  return {
    dispose: () => {
      unsubscribe();
      subscriptions.dispose();
      ipcMain.removeHandler('language:get');
      ipcMain.removeHandler('language:set');
    },
    flush: preference.flush,
  };
}
