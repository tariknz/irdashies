import { ipcMain } from 'electron';
import type { ReplayDirectorRuntime } from '../processors/replayDirectorRuntime';

export const setupReplayDirectorBridge = (
  runtime: ReplayDirectorRuntime
): void => {
  for (const action of ['backToProgram', 'resumeAtCut', 'stayHere'] as const) {
    ipcMain.handle('replayDirector:' + action, (_, cutId: unknown) => {
      if (
        typeof cutId !== 'number' ||
        !Number.isSafeInteger(cutId) ||
        cutId <= 0
      )
        return;
      return runtime[action](cutId);
    });
  }
};
