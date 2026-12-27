import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReplayDirectorRuntime } from '../processors/replayDirectorRuntime';

const handlers = new Map<
  string,
  (event: unknown, cutId: unknown) => Promise<void> | undefined
>();
vi.mock('electron', () => ({
  ipcMain: { handle: vi.fn((name, handler) => handlers.set(name, handler)) },
}));

import { setupReplayDirectorBridge } from './replayDirectorBridge';

describe('replayDirectorBridge', () => {
  beforeEach(() => handlers.clear());

  it.each(['backToProgram', 'resumeAtCut', 'stayHere'] as const)(
    'delegates %s through its registered IPC handler',
    async (method) => {
      const promise = Promise.resolve();
      const runtime = {
        backToProgram: vi.fn(() => promise),
        resumeAtCut: vi.fn(() => promise),
        stayHere: vi.fn(() => promise),
      };
      setupReplayDirectorBridge(runtime as unknown as ReplayDirectorRuntime);

      expect(handlers.size).toBe(3);
      const handler = handlers.get(`replayDirector:${method}`);
      expect(handler).toBeDefined();
      for (const invalid of [undefined, null, 0, -1, 1.2, '4', Infinity]) {
        expect(handler?.({}, invalid)).toBeUndefined();
      }
      expect(handler?.({}, 4)).toBe(promise);
      expect(runtime[method]).toHaveBeenCalledWith(4);
      await promise;
      for (const name of [
        'backToProgram',
        'resumeAtCut',
        'stayHere',
      ] as const) {
        expect(runtime[name]).toHaveBeenCalledTimes(name === method ? 1 : 0);
      }
    }
  );
});
