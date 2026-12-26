import { ipcMain } from 'electron';
import type { ReplayRebuildRuntime } from '../processors/replayRebuildRuntime';
import logger from '../logger';

export function setupReplayRebuildBridge(runtime: ReplayRebuildRuntime): void {
  ipcMain.handle(
    'replayRebuild:start',
    async (_event, sessionNums: unknown) => {
      try {
        if (
          !Array.isArray(sessionNums) ||
          sessionNums.length === 0 ||
          sessionNums.length > 128 ||
          !sessionNums.every(
            (sessionNum) =>
              typeof sessionNum === 'number' &&
              Number.isInteger(sessionNum) &&
              sessionNum >= 0
          ) ||
          new Set(sessionNums).size !== sessionNums.length
        ) {
          throw new Error('Invalid replay sessions');
        }
        await runtime.start(sessionNums);
      } catch (err) {
        logger.error('[ReplayRebuildBridge] start failed:', err);
        throw err;
      }
    }
  );

  ipcMain.handle('replayRebuild:resume', async () => {
    try {
      await runtime.resume();
    } catch (err) {
      logger.error('[ReplayRebuildBridge] resume failed:', err);
      throw err;
    }
  });

  ipcMain.handle('replayRebuild:cancel', async () => {
    try {
      await runtime.cancel();
    } catch (err) {
      logger.error('[ReplayRebuildBridge] cancel failed:', err);
      throw err;
    }
  });
  ipcMain.handle('replayRebuild:finishScan', () => runtime.finishScan());
}
