import { app, ipcMain } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import { getActiveSimulator } from './iracingSdk/setup';
import { isLiveHistorySource } from './iracingSdk/telemetrySource';
import { getCommunityConsumption } from '../storage/pitTimingCatalogue';
import type { FuelDatabase } from '../storage/fuelDatabase';
import type { FuelLapData } from '@irdashies/types';
import logger from '../logger';

export const setupFuelCalculatorBridge = (
  fuelDb: FuelDatabase,
  isReplayFile: () => boolean
) => {
  const liveSimulator = () =>
    isLiveHistorySource() && !isReplayFile() ? getActiveSimulator() : undefined;
  ipcMain.handle(
    'fuel:getCommunityConsumption',
    (_, track: unknown, car: unknown) => {
      const sim = liveSimulator();
      if (
        !sim ||
        (typeof track !== 'string' && typeof track !== 'number') ||
        typeof car !== 'string' ||
        !track ||
        !car
      )
        return;
      return getCommunityConsumption(sim, String(track) + ':' + car);
    }
  );

  ipcMain.handle(
    'fuel:getHistoricalLaps',
    (_, trackId: string | number, carName: string) => {
      logger.info(
        `[Main] Fetching historical laps for ${carName} at track ${trackId}`
      );
      return fuelDb.getLaps(trackId, carName);
    }
  );

  ipcMain.handle(
    'fuel:saveLap',
    (_, trackId: string | number, carName: string, lap: FuelLapData) => {
      logger.info(
        `[Main] Saving lap ${lap.lapNumber} for ${carName} at track ${trackId}`
      );
      return fuelDb.saveLap(trackId, carName, lap, liveSimulator());
    }
  );

  ipcMain.handle(
    'fuel:clearHistory',
    (_, trackId: string | number, carName: string) => {
      logger.info(`[Main] Clearing history for ${carName} at track ${trackId}`);
      return fuelDb.clearLaps(trackId, carName);
    }
  );

  ipcMain.handle('fuel:clearAllHistory', () => {
    logger.info('[Main] Received fuel:clearAllHistory request');
    try {
      fuelDb.clearAllLaps();
      logger.info('[Main] fuel:clearAllHistory successful');
      return true;
    } catch (e) {
      logger.error('[Main] fuel:clearAllHistory failed:', e);
      throw e;
    }
  });

  ipcMain.handle(
    'fuel:getQualifyMax',
    (_, trackId: string | number, carName: string) => {
      logger.info(
        `[Main] Fetching QualifyMax for ${carName} at track ${trackId}`
      );
      return fuelDb.getQualifyMax(trackId, carName);
    }
  );

  ipcMain.handle(
    'fuel:saveQualifyMax',
    (_, trackId: string | number, carName: string, val: number | null) => {
      logger.info(
        `[Main] Saving QualifyMax (${val}) for ${carName} at track ${trackId}`
      );
      return fuelDb.saveQualifyMax(trackId, carName, val);
    }
  );

  let currentLogPath: string | null = null;

  ipcMain.handle('fuel:startNewLog', () => {
    currentLogPath = null;
    logger.info(
      '[Main] Log rotation requested. Next log will be in a new file.'
    );
    return Promise.resolve();
  });

  ipcMain.handle('fuel:logData', (_, data: unknown) => {
    if (!currentLogPath) {
      const logsDir = path.join(app.getPath('userData'), 'logs');
      if (!fs.existsSync(logsDir)) {
        try {
          fs.mkdirSync(logsDir, { recursive: true });
        } catch (e) {
          logger.error('[Main] Failed to create logs dir:', e);
          return;
        }
      }

      const now = new Date();
      // Format: fuel_YYYY-MM-DD_HH-mm-ss-ms.log
      const dateStr =
        now.getFullYear() +
        '-' +
        String(now.getMonth() + 1).padStart(2, '0') +
        '-' +
        String(now.getDate()).padStart(2, '0') +
        '_' +
        String(now.getHours()).padStart(2, '0') +
        '-' +
        String(now.getMinutes()).padStart(2, '0') +
        '-' +
        String(now.getSeconds()).padStart(2, '0') +
        '-' +
        String(now.getMilliseconds()).padStart(3, '0');

      let potentialPath = path.join(logsDir, `fuel_${dateStr}.log`);

      // Ensure uniqueness (though ms precision makes collision extremely unlikely)
      let counter = 1;
      while (fs.existsSync(potentialPath)) {
        potentialPath = path.join(logsDir, `fuel_${dateStr}_${counter}.log`);
        counter++;
      }

      currentLogPath = potentialPath;
      logger.info(`[Main] Starting new fuel log: ${currentLogPath}`);
    }

    const timestamp = new Date().toISOString();
    const logEntry = `[${timestamp}] ${JSON.stringify(data)}\n`;

    try {
      fs.appendFileSync(currentLogPath, logEntry);
    } catch (err) {
      logger.error('Failed to write to fuel log:', err);
    }
  });
  return fuelDb;
};
