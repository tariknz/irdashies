import { isLanguageMessage, MESSAGE_TYPE } from './servePreviewLanguage';
import { followLanguage } from './startWindowLanguage';

/** In the preview frame: resolves once the overlay language is on. */
export const startPreviewLanguage = (): Promise<void> =>
  followLanguage((callback) => {
    const receive = (event: MessageEvent<unknown>) => {
      if (event.source !== window.parent || !isLanguageMessage(event.data))
        return;
      if (typeof event.data.language === 'string')
        callback(event.data.language);
    };
    window.addEventListener('message', receive);
    window.parent.postMessage({ type: MESSAGE_TYPE }, '*');
    return () => window.removeEventListener('message', receive);
  });
