/**
 * A widget preview is a frame without the preload, so it asks the page that
 * holds it, Settings or the website, for the language. The message is the same
 * type both ways; the answer carries the language.
 */
export const MESSAGE_TYPE = 'preview:language';

export const isLanguageMessage = (
  value: unknown
): value is { language?: unknown } =>
  !!value &&
  typeof value === 'object' &&
  'type' in value &&
  value.type === MESSAGE_TYPE;

/** The language of a page without the preload. */
export interface PageLanguage {
  current(): string;
  subscribe(listener: () => void): () => void;
}

/**
 * In the page that holds the frames: answers them, and keeps them current.
 * Settings follows the overlay language; the website passes its own. Without
 * an answer a frame waits before it starts.
 *
 * Apart from the frame's side, so the website does not load the texts.
 */
export function servePreviewLanguage(page?: PageLanguage): () => void {
  const bridge = window.languageBridge;
  if (!page && !bridge) return () => undefined;
  const frames = new Set<Window>();
  let language = page?.current();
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
  const change = (next: string) => {
    language = next;
    forgetClosed();
    frames.forEach(send);
  };
  window.addEventListener('message', receive);
  const unsubscribe = page
    ? page.subscribe(() => change(page.current()))
    : bridge?.onChanged((state) => change(state.overlay));
  return () => {
    window.removeEventListener('message', receive);
    unsubscribe?.();
  };
}
