import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LanguageState } from '@irdashies/types';
import { startPreviewLanguage } from './previewLanguage';
import { servePreviewLanguage } from './servePreviewLanguage';
import {
  startBrowserLanguage,
  startWindowLanguage,
  windowLanguageRole,
} from './startWindowLanguage';
import { windowLanguage } from './windowLanguage';

const state = (app: string, overlay: string): LanguageState => ({
  preference: { app: null, overlay: null },
  app,
  overlay,
  saveFailed: false,
});

/** The preload's bridge, as a window sees it. */
function installBridge() {
  const callbacks = new Set<(value: LanguageState) => void>();
  window.languageBridge = {
    get: vi.fn(),
    set: vi.fn(),
    onChanged: (callback) => {
      callbacks.add(callback);
      return () => callbacks.delete(callback);
    },
  };
  return {
    callbacks,
    send: (value: LanguageState) => callbacks.forEach((cb) => cb(value)),
  };
}

beforeEach(async () => {
  await windowLanguage.setLanguage('en');
  document.documentElement.lang = 'en';
});
afterEach(() => {
  delete window.languageBridge;
  vi.useRealTimers();
});

it('gives Settings the app language and widget windows the overlay one', () => {
  expect(windowLanguageRole('#/settings')).toBe('app');
  expect(windowLanguageRole('#/settings/fuel')).toBe('app');
  expect(windowLanguageRole('#/tape-replay')).toBe('app');
  expect(windowLanguageRole('')).toBe('overlay');
  expect(windowLanguageRole('#/overlay-widget')).toBe('overlay');
  expect(windowLanguageRole('#/gantry')).toBe('overlay');
});

it('waits for the first language, then follows its own part', async () => {
  const bridge = installBridge();
  const started = vi.fn();
  const start = startWindowLanguage('overlay').then(started);
  await Promise.resolve();
  expect(started).not.toHaveBeenCalled();
  bridge.send(state('en', 'en-XA'));
  await start;
  expect(document.documentElement.lang).toBe('en-XA');
  bridge.send(state('en-XA', 'en'));
  await vi.waitFor(() => expect(document.documentElement.lang).toBe('en'));
});

it('opens in English when no language arrives', async () => {
  vi.useFakeTimers();
  installBridge();
  const start = startWindowLanguage('app');
  await vi.advanceTimersByTimeAsync(2000);
  await start;
  expect(windowLanguage.getSnapshot().language).toBe('en');
});

it('does not wait outside Electron', async () => {
  await startWindowLanguage('app');
  expect(windowLanguage.getSnapshot().language).toBe('en');
});

it('lets ?lang= override the overlay language of a browser view', async () => {
  const source = vi.fn((callback: (language: string) => void) => {
    callback('en');
    return () => undefined;
  });
  await startBrowserLanguage(source, '?profile=a&lang=en-XA');
  expect(document.documentElement.lang).toBe('en-XA');
  expect(source).not.toHaveBeenCalled();
});

it.each(['?lang=xx', '?lang=', '?lang=../en', ''])(
  'ignores an unknown language in "%s"',
  async (search) => {
    const source = vi.fn((callback: (language: string) => void) => {
      callback('en-XA');
      return () => undefined;
    });
    await startBrowserLanguage(source, search);
    expect(source).toHaveBeenCalledOnce();
    expect(document.documentElement.lang).toBe('en-XA');
  }
);

it('gives a preview frame the overlay language, now and later', async () => {
  const bridge = installBridge();
  const stop = servePreviewLanguage();
  bridge.send(state('en', 'de'));
  const frame = document.createElement('iframe');
  document.body.append(frame);
  const child = frame.contentWindow as Window;
  const post = vi
    .spyOn(child, 'postMessage')
    .mockImplementation(() => undefined);
  const ask = (source: Window) =>
    window.dispatchEvent(
      new MessageEvent('message', {
        source,
        data: { type: 'preview:language' },
      })
    );
  ask(window);
  ask(child);
  const message = (language: string) => [
    { type: 'preview:language', language },
    '*',
  ];
  expect(post.mock.calls).toEqual([message('de')]);
  bridge.send(state('en', 'ru'));
  expect(post.mock.calls).toEqual([message('de'), message('ru')]);
  // As a browser does once the frame is removed.
  frame.remove();
  Object.defineProperty(child, 'closed', { value: true });
  bridge.send(state('en', 'fr'));
  expect(post).toHaveBeenCalledTimes(2);
  stop();
  expect(bridge.callbacks.size).toBe(0);
});

it('gives a preview frame the language of a page without the preload', () => {
  const listeners = new Set<() => void>();
  let language = 'de';
  const stop = servePreviewLanguage({
    current: () => language,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  });
  const frame = document.createElement('iframe');
  document.body.append(frame);
  const child = frame.contentWindow as Window;
  const post = vi
    .spyOn(child, 'postMessage')
    .mockImplementation(() => undefined);
  const ask = () =>
    window.dispatchEvent(
      new MessageEvent('message', {
        source: child,
        data: { type: 'preview:language' },
      })
    );
  const answers = () =>
    post.mock.calls.map(([data]) => (data as { language: string }).language);
  // At once, so the frame does not wait.
  ask();
  expect(answers()).toEqual(['de']);
  language = 'fr';
  listeners.forEach((listener) => listener());
  expect(answers()).toEqual(['de', 'fr']);
  stop();
  ask();
  expect(answers()).toHaveLength(2);
  expect(listeners.size).toBe(0);
  frame.remove();
});

it('starts a preview frame in the language its host answers', async () => {
  const post = vi
    .spyOn(window.parent, 'postMessage')
    .mockImplementation(() => undefined);
  const start = startPreviewLanguage();
  expect(post).toHaveBeenCalledWith({ type: 'preview:language' }, '*');
  window.dispatchEvent(
    new MessageEvent('message', {
      source: window.parent,
      data: { type: 'preview:language', language: 'en-XA' },
    })
  );
  await start;
  expect(document.documentElement.lang).toBe('en-XA');
  post.mockRestore();
});

it('does not load the texts of the website', async () => {
  const { i18n, ready } = windowLanguage.translations;
  expect(i18n.hasResourceBundle('en', 'site')).toBe(false);
  expect(i18n.hasResourceBundle('en', 'settings')).toBe(true);
  // This waits for the shared `common` only.
  await ready('de', 'site');
  expect(i18n.hasResourceBundle('de', 'site')).toBe(false);
});
