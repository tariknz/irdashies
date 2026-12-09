import { beforeEach, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({
  listeners: new Set<(event: unknown, value: unknown) => void>(),
  invoke: vi.fn(async () => undefined),
  send: vi.fn(),
}));
vi.mock('electron', () => ({
  contextBridge: { exposeInMainWorld: vi.fn() },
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
    send: mock.send,
  },
}));
import { exposeNativeModuleStatusBridge } from './nativeModuleStatusRendererBridge';

beforeEach(() => {
  mock.listeners.clear();
  vi.clearAllMocks();
});

it('passes only valid status on and unsubscribes after the last consumer', () => {
  const bridge = exposeNativeModuleStatusBridge();
  const received = vi.fn();
  const remove = bridge.onStatus(received);
  for (const callback of mock.listeners) {
    callback({}, null);
    callback({}, { problems: [] });
    callback({}, { problems: { iracing: 'broken' } });
    callback({}, { problems: { acc: 'blocked' } });
    callback({}, { problems: { iracing: 'blocked', lmu: 'failed' } });
  }
  expect(received).toHaveBeenCalledExactlyOnceWith({
    problems: { iracing: 'blocked', lmu: 'failed' },
  });
  mock.invoke.mockClear();
  remove();
  expect(mock.invoke).toHaveBeenCalledExactlyOnceWith(
    'nativeModuleStatus:unsubscribe',
    'status'
  );
  expect(mock.listeners.size).toBe(0);
});
