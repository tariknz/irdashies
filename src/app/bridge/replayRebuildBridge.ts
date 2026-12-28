import type { ReplayRebuildBridge } from '@irdashies/types';
import { ipcMain } from 'electron';
import type { ReplayRebuildRuntime } from '../processors/replayRebuildRuntime';
import logger from '../logger';

export function setupReplayRebuildBridge(
  runtime: ReplayRebuildRuntime,
  history: Pick<ReplayRebuildBridge, 'selectCapture' | 'getStops'>
): void {
  ipcMain.handle('replayRebuild:selectCapture', (_, version, rebuilt) => {
    if (
      !Number.isSafeInteger(version) ||
      typeof rebuilt !== 'boolean' ||
      !['idle', 'done'].includes(runtime.getSnapshot().status.kind)
    )
      throw new Error('Cannot change replay capture');
    return history.selectCapture(version, rebuilt);
  });
  ipcMain.handle('replayRebuild:getStops', (_, version, num) =>
    Number.isSafeInteger(version) && Number.isSafeInteger(num) && num >= 0
      ? history.getStops(version, num)
      : null
  );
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
