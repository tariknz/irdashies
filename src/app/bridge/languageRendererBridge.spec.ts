import { expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
  listeners: new Set<(event: unknown, value: unknown) => void>(),
  expose: vi.fn(),
  invoke: vi.fn(async () => undefined),
}));
vi.mock('electron', () => ({
  contextBridge: { exposeInMainWorld: mock.expose },
  ipcMain: {},
  ipcRenderer: {
    on: (
      _channel: string,
      callback: (event: unknown, value: unknown) => void
    ) => mock.listeners.add(callback),
    removeListener: (
      _channel: string,
      callback: (event: unknown, value: unknown) => void
    ) => mock.listeners.delete(callback),
    invoke: mock.invoke,
    send: vi.fn(),
  },
}));
import { exposeLanguageBridge } from './languageRendererBridge';

it('exposes get, set and a checked subscription', async () => {
  const bridge = exposeLanguageBridge();
  expect(mock.expose).toHaveBeenCalledWith('languageBridge', bridge);
  await bridge.get();
  await bridge.set({ app: 'de' });
  expect(mock.invoke.mock.calls).toEqual([
    ['language:get'],
    ['language:set', { app: 'de' }],
  ]);

  const callback = vi.fn();
  const stop = bridge.onChanged(callback);
  expect(mock.invoke).toHaveBeenLastCalledWith('language:subscribe', 'state');
  const state = {
    preference: { app: 'de', overlay: null },
    app: 'de',
    overlay: 'de',
    saveFailed: false,
  };
  for (const listener of mock.listeners) {
    listener({}, null);
    listener({}, { app: 'de', overlay: 'de' });
    listener({}, { ...state, app: 1 });
    listener({}, state);
  }
  expect(callback).toHaveBeenCalledExactlyOnceWith(state);
  stop();
  expect(mock.listeners.size).toBe(0);
});
