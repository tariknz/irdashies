import { ipcRenderer } from 'electron';
import { isLanguageState, type LanguageBridge } from '../../types/language';
import { createSharedSubscription, defineBridge } from './defineBridge';

export const exposeLanguageBridge = () =>
  defineBridge<LanguageBridge>('languageBridge', {
    get: () => ipcRenderer.invoke('language:get'),
    set: (change) => ipcRenderer.invoke('language:set', change),
    onChanged: createSharedSubscription({
      name: 'language',
      key: 'state',
      channel: 'language:changed',
      parse: (value) => (isLanguageState(value) ? value : undefined),
      label: '[Language] State',
    }),
  });
