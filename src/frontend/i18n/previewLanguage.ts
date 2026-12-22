import { followLanguage } from './startWindowLanguage';

/**
 * A widget preview is a frame without the preload, so it asks the settings
 * window that holds it for the overlay language. The message is the same type
 * both ways; the answer carries the language.
 */
const MESSAGE_TYPE = 'preview:language';

const isLanguageMessage = (value: unknown): value is { language?: unknown } =>
  !!value &&
  typeof value === 'object' &&
  'type' in value &&
  value.type === MESSAGE_TYPE;

/** In the settings window: answers its preview frames, and keeps them current. */
export function servePreviewLanguage(): () => void {
  const bridge = window.languageBridge;
  if (!bridge) return () => undefined;
  const frames = new Set<Window>();
  let language: string | undefined;
  const send = (frame: Window) => {
    if (language) frame.postMessage({ type: MESSAGE_TYPE, language }, '*');
  };
  const forgetClosed = () => {
    for (const frame of frames) if (frame.closed) frames.delete(frame);
  };
  const receive = (event: MessageEvent<unknown>) => {
    const frame = event.source as Window | null;
    if (!isLanguageMessage(event.data) || !frame || frame === window) return;
    if (frame.parent !== window) return;
    forgetClosed();
    frames.add(frame);
    send(frame);
  };
  window.addEventListener('message', receive);
  const unsubscribe = bridge.onChanged((state) => {
    language = state.overlay;
    forgetClosed();
    frames.forEach(send);
  });
  return () => {
    window.removeEventListener('message', receive);
    unsubscribe();
  };
}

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
