import { beforeEach, expect, it, vi } from 'vitest';
import type { LanguageState } from '@irdashies/types';

type Handler = (event: unknown, value?: unknown) => unknown;
const mocks = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, value?: unknown) => unknown>(),
  windows: [] as {
    isDestroyed: () => boolean;
    isVisible: () => boolean;
    webContents: { id: number; send: ReturnType<typeof vi.fn> };
  }[],
  onRecovered: undefined as
    ((preference: Record<string, string | null>) => void) | undefined,
  onSaveFailed: undefined as ((failed: boolean) => void) | undefined,
  preference: {
    value: { app: null, overlay: null } as Record<string, string | null>,
    save: vi.fn(),
    flush: vi.fn(),
  },
}));
vi.mock('electron', () => ({
  app: {
    getPath: () => 'userData',
    getPreferredSystemLanguages: () => ['sv-SE', 'en-US'],
  },
  ipcMain: {
    handle: (name: string, handler: Handler) =>
      mocks.handlers.set(name, handler),
    removeHandler: (name: string) => mocks.handlers.delete(name),
  },
  BrowserWindow: { getAllWindows: () => mocks.windows },
  contextBridge: {},
  ipcRenderer: {},
}));
vi.mock('../logger', () => ({ default: { warn: vi.fn(), error: vi.fn() } }));
vi.mock('../storage/languagePreference', () => ({
  openLanguagePreference: async (
    _path: string,
    _isAvailable: unknown,
    onRecovered: (preference: Record<string, string | null>) => void,
    onSaveFailed: (failed: boolean) => void
  ) => {
    mocks.onRecovered = onRecovered;
    mocks.onSaveFailed = onSaveFailed;
    return mocks.preference;
  },
}));
import { mainLanguage } from '../i18n/mainLanguage';
import { setupLanguageBridge } from './languageBridge';

const addWindow = (id: number, visible = true) => {
  const send = vi.fn();
  const sender = { id, send, on: vi.fn(), removeListener: vi.fn() };
  mocks.windows.push({
    isDestroyed: () => false,
    isVisible: () => visible,
    webContents: sender,
  });
  return sender;
};
const call = (name: string, value?: unknown, sender?: unknown) =>
  mocks.handlers.get(name)?.({ sender }, value);

beforeEach(() => {
  mocks.windows.length = 0;
  mocks.preference.save.mockReset();
  mocks.preference.save.mockImplementation((next) => {
    mocks.preference.value = next;
  });
  mocks.preference.value = { app: null, overlay: null };
});

it('answers with the state, validates changes and tells subscribed windows', async () => {
  const bridge = await setupLanguageBridge();
  expect(call('language:get')).toEqual({
    preference: { app: null, overlay: null },
    app: 'en',
    overlay: 'en',
    saveFailed: false,
  });

  const subscribed = addWindow(1);
  const hidden = addWindow(2, false);
  const other = addWindow(3);
  expect(() => call('language:subscribe', 'other', subscribed)).toThrow();
  call('language:subscribe', 'state', subscribed);
  call('language:subscribe', 'state', hidden);
  expect(subscribed.send).toHaveBeenCalledExactlyOnceWith(
    'language:changed',
    call('language:get')
  );

  const changed = call('language:set', { overlay: 'en-XA' }) as LanguageState;
  expect(changed).toMatchObject({ app: 'en', overlay: 'en-XA' });
  expect(mocks.preference.save).toHaveBeenCalledExactlyOnceWith(
    { app: null, overlay: 'en-XA' },
    ['overlay']
  );
  // Hidden windows are kept, so they have to follow too.
  for (const sender of [subscribed, hidden])
    expect(sender.send).toHaveBeenLastCalledWith('language:changed', changed);
  expect(other.send).not.toHaveBeenCalled();

  for (const bad of [{ app: 'xx' }, 'en', null, { theme: 'en' }])
    expect(() => call('language:set', bad)).toThrow(TypeError);
  expect(mocks.preference.save).toHaveBeenCalledOnce();
  expect(subscribed.send).toHaveBeenCalledTimes(2);

  call('language:set', { app: 'en-XA' });
  await vi.waitFor(() =>
    expect(mainLanguage.getSnapshot().language).toBe('en-XA')
  );

  bridge.dispose();
  expect(mocks.handlers.size).toBe(0);
});

it('starts in the saved language, main process included', async () => {
  mocks.preference.value = { app: 'en-XA', overlay: 'en' };
  const bridge = await setupLanguageBridge();
  expect(mainLanguage.getSnapshot().language).toBe('en-XA');
  expect(call('language:get')).toMatchObject({ app: 'en-XA', overlay: 'en' });
  bridge.dispose();
});

it('applies a preference the storage reads late', async () => {
  const bridge = await setupLanguageBridge();
  const subscribed = addWindow(1);
  call('language:subscribe', 'state', subscribed);
  mocks.onRecovered?.({ app: 'en-XA', overlay: null });
  expect(call('language:get')).toMatchObject({
    app: 'en-XA',
    overlay: 'en-XA',
  });
  expect(subscribed.send).toHaveBeenLastCalledWith(
    'language:changed',
    call('language:get')
  );
  // The main process follows too: tray, dialogs and notifications.
  await vi.waitFor(() =>
    expect(mainLanguage.getSnapshot().language).toBe('en-XA')
  );
  bridge.dispose();
});

it('tells windows when the language could not be saved', async () => {
  const bridge = await setupLanguageBridge();
  const subscribed = addWindow(1);
  call('language:subscribe', 'state', subscribed);
  mocks.onSaveFailed?.(true);
  expect(call('language:get')).toMatchObject({ saveFailed: true });
  expect(subscribed.send).toHaveBeenLastCalledWith(
    'language:changed',
    expect.objectContaining({ saveFailed: true })
  );
  mocks.onSaveFailed?.(false);
  expect(call('language:get')).toMatchObject({ saveFailed: false });
  bridge.dispose();
});
