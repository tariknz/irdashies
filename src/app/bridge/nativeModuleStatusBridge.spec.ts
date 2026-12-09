import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, value?: unknown) => unknown>(),
  send: vi.fn(),
  hiddenSend: vi.fn(),
}));
vi.mock('electron', () => ({
  app: { on: vi.fn(), removeListener: vi.fn() },
  ipcMain: {
    handle: (
      name: string,
      handler: (event: unknown, value?: unknown) => unknown
    ) => mocks.handlers.set(name, handler),
    removeHandler: (name: string) => mocks.handlers.delete(name),
  },
  contextBridge: {},
  ipcRenderer: {},
  BrowserWindow: {
    getAllWindows: () => [
      {
        isDestroyed: () => false,
        isVisible: () => true,
        webContents: { id: 1, send: mocks.send },
      },
      {
        isDestroyed: () => false,
        isVisible: () => false,
        webContents: { id: 2, send: mocks.hiddenSend },
      },
    ],
  },
}));
vi.mock('node:child_process', () => ({
  execFile: (
    _file: string,
    _args: string[],
    _options: unknown,
    cb: (error: Error | null, stdout: string) => void
  ) => cb(new Error('no registry'), ''),
}));
vi.mock('../logger', () => ({ default: { warn: vi.fn(), error: vi.fn() } }));
import {
  reportNativeModuleError,
  resetNativeModuleStatus,
} from './iracingSdk/nativeModuleStatus';
import { setupNativeModuleStatusBridge } from './nativeModuleStatusBridge';

beforeEach(() => {
  resetNativeModuleStatus();
  vi.clearAllMocks();
  mocks.handlers.clear();
});

const senderFor = (id: number, send: typeof mocks.send) => ({
  id,
  send,
  on: vi.fn(),
  once: vi.fn(),
  removeListener: vi.fn(),
});

it('validates subscriptions, sends the current status and pushes changes to visible subscribers', async () => {
  const dispose = setupNativeModuleStatusBridge();
  const subscribe =
    mocks.handlers.get('nativeModuleStatus:subscribe') ??
    (() => {
      throw new Error('Missing subscribe handler');
    });
  const sender = senderFor(1, mocks.send);
  expect(() => subscribe({ sender }, '../bad')).toThrow('Invalid');
  subscribe({ sender }, 'status');
  subscribe({ sender: senderFor(2, mocks.hiddenSend) }, 'status');
  expect(mocks.send).toHaveBeenLastCalledWith('nativeModuleStatus:changed', {
    problems: {},
  });
  mocks.hiddenSend.mockClear();

  await reportNativeModuleError(
    'iracing',
    Object.assign(new Error('error: 4551'), { code: 'ERR_DLOPEN_FAILED' })
  );

  expect(mocks.send).toHaveBeenLastCalledWith('nativeModuleStatus:changed', {
    problems: { iracing: 'blocked' },
  });
  expect(mocks.hiddenSend).not.toHaveBeenCalled();
  dispose();
  expect(mocks.handlers.has('nativeModuleStatus:subscribe')).toBe(false);
});
