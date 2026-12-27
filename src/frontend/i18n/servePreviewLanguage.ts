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

/**
 * In the page that holds the frames: answers them, and keeps them current.
 * Settings follows the overlay language. The website has no language setting,
 * so it passes a fixed one; without an answer a frame waits before it starts.
 *
 * Apart from the frame's side, so the website does not load the texts.
 */
export function servePreviewLanguage(fixed?: string): () => void {
  const bridge = window.languageBridge;
  if (!fixed && !bridge) return () => undefined;
  const frames = new Set<Window>();
  let language = fixed;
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
  const unsubscribe = fixed
    ? undefined
    : bridge?.onChanged((state) => {
        language = state.overlay;
        forgetClosed();
        frames.forEach(send);
      });
  return () => {
    window.removeEventListener('message', receive);
    unsubscribe?.();
  };
}
