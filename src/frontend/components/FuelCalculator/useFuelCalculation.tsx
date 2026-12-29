/**
 * Hook for calculating fuel metrics from telemetry data
 * Applies renderer settings to the main-process fuel projection snapshot.
 */

import { useEffect, useMemo, useState } from 'react';
import {
  selectLapHistorySize,
  useFuelBasis,
  useFuelBasisStore,
  useFuelProjectionSnapshot,
  useFuelRaceFinished,
  useFuelStore,
} from '@irdashies/context';
import type { FuelBasis } from '@irdashies/types';
import type { FuelCalculation, FuelCalculatorSettings } from './types';
import { useFuelLogger } from './useFuelLogger';
import { isCheckeredFlag } from './fuelCalculations';
import { applyFuelSettings, buildFuelBasis, finishedRace } from './fuelBasis';
import { useFuelEngineLease, type FuelEnginePolicy } from './fuelEngineLease';
import logger from '@irdashies/utils/logger';
import { demoable } from '@irdashies/frontend/widgetDemo/demoable';

/** Enable debug logging (set to true for testing/troubleshooting) */
const DEBUG_LOGGING = false;

const MAX_READ_FAILURES = 3;
const READ_RETRY_DELAY_MS = 2000;

const fuelEngineMemory = () => useFuelBasisStore.getState().engine;

const settle = (
  basis: FuelBasis | null,
  safetyMargin: number,
  settings: FuelCalculatorSettings | undefined,
  isRaceFinished: boolean
): FuelCalculation | null => {
  const base = basis ? applyFuelSettings(basis, safetyMargin, settings) : null;
  if (!base) return null;
  return isRaceFinished ? finishedRace(base) : base;
};

function useFuelEngine(
  policy: FuelEnginePolicy | null,
  safetyMargin: number,
  settings: FuelCalculatorSettings | undefined
) {
  const active = policy !== null;
  const loadHistory = policy?.loadHistory ?? false;
  const saveHistory = policy?.saveHistory ?? false;
  const writeLog = policy?.writeLog ?? false;

  const projection = useFuelProjectionSnapshot(undefined, active);
  const fuelLevel = projection?.fuelLevel;
  const fuelLevelPct = projection?.fuelLevelPct;
  const lap = projection?.currentLap;
  const lapDistPct = projection?.lapDistPct;
  const sessionLapsRemain = projection?.sessionLapsRemain;
  const sessionTimeRemain = projection?.sessionTimeRemain;
  const sessionFlags = projection?.sessionFlags;
  const sessionNum = projection?.sessionNum;
  const sessionState = projection?.sessionState;
  const sessionLaps = projection?.sessionLaps;
  const isOnTrack = projection?.isOnTrack;
  const isRace = projection?.sessionType === 'Race';
  const trackId = projection?.trackId;

  const car = projection?.carName;
  const replay = projection?.isReplay;
  const [baseline, setBaseline] = useState<{
    track: string | number;
    car: string;
    value: FuelBasis['community'];
  }>();
  useEffect(() => {
    const read = window.fuelCalculatorBridge?.getCommunityConsumption;
    if (!loadHistory || replay || trackId === undefined || !car || !read)
      return;
    let current = true;
    read(trackId, car)
      .then((value) => {
        if (current) setBaseline({ track: trackId, car, value });
      })
      .catch(logger.error);
    return () => {
      current = false;
    };
  }, [loadHistory, replay, trackId, car]);
  const community =
    loadHistory &&
    !replay &&
    baseline &&
    baseline.track === trackId &&
    baseline.car === car
      ? baseline.value
      : undefined;

  // Store actions (stable references)
  const updateSessionInfo = useFuelStore((state) => state.updateSessionInfo);
  const clearAllData = useFuelStore((state) => state.clearAllData);
  const setContextInfo = useFuelStore((state) => state.setContextInfo);
  const storedTrackId = useFuelStore((state) => state.trackId);
  const storedCarName = useFuelStore((state) => state.carName);

  // Persistent qualify store
  const qualifyConsumption = useFuelStore((state) => state.qualifyConsumption);
  const setQualifyConsumption = useFuelStore(
    (state) => state.setQualifyConsumption
  );

  // Subscribe to lap history size to trigger recalculation when laps are added
  const lapHistorySize = useFuelStore(selectLapHistorySize);

  const setBasis = useFuelBasisStore((state) => state.setBasis);
  const setRaceFinished = useFuelBasisStore((state) => state.setRaceFinished);
  const isRaceFinished = useFuelRaceFinished();
  const readRetry = useFuelBasisStore((state) => state.readRetry);
  const engineMemory = useFuelBasisStore((state) => state.engine);

  // --------------------------------------------------------------------------
  // Main Telemetry Processing
  // --------------------------------------------------------------------------

  // Track current session number (preserves data across session changes)
  useEffect(() => {
    if (active && sessionNum !== undefined) {
      updateSessionInfo(sessionNum);
    }
  }, [active, sessionNum, updateSessionInfo]);

  // Detect when car goes to track to start a new log file
  useEffect(() => {
    if (!active || isOnTrack === undefined) return;
    const memory = fuelEngineMemory();
    const enteredCar = isOnTrack && !memory.wasOnTrack;

    if (enteredCar && writeLog) {
      logger.info(
        `[FuelCalculator] Log Rotation Triggered: EnteredCar=${enteredCar}`
      );
      window.fuelCalculatorBridge.startNewLog().catch(logger.error);
    }

    memory.wasOnTrack = isOnTrack;
  }, [active, isOnTrack, writeLog]);

  useEffect(() => {
    if (!active) return;
    const memory = engineMemory;
    const currentCarName = projection?.carName;

    const storageContext =
      trackId !== undefined && currentCarName !== undefined
        ? `${trackId}:${currentCarName}`
        : null;
    const currentContext = storageContext
      ? `${projection?.isReplay ? 'replay' : 'live'}:${storageContext}`
      : null;

    const contextChanged =
      currentContext !== null && currentContext !== memory.loadedContext;

    if (contextChanged) {
      if (DEBUG_LOGGING) {
        logger.info(
          `[FuelCalculator] Context changed to ${currentContext}. Purging current session volatile data and loading history from DB.`
        );
      }

      memory.loadedContext = currentContext;
      memory.lapsRead = null;
      memory.qualifyRead = null;
      memory.readFailures = 0;
      memory.savedQualify = null;
      memory.savedLapKeys.clear();
      memory.pendingLapKeys.clear();

      // ALWAYS clear current volatile data ONLY when context really changes to prevent leakage
      // This ONLY clears browser memory for the current session, NOT the database historical array.
      clearAllData();
      setQualifyConsumption(null);
    }

    if (
      currentContext !== null &&
      storageContext !== null &&
      loadHistory &&
      !projection?.isReplay &&
      memory.readFailures < MAX_READ_FAILURES
    ) {
      const isCurrent = () =>
        fuelEngineMemory() === memory &&
        memory.loadedContext === currentContext;
      const failed = (read: 'lapsRead' | 'qualifyRead') => (error: unknown) => {
        logger.error('[FuelCalculator] Failed to read stored fuel data', error);
        if (!isCurrent() || memory[read] !== currentContext) return;
        memory[read] = null;
        memory.readFailures += 1;
        if (memory.readFailures < MAX_READ_FAILURES) {
          setTimeout(
            () => useFuelBasisStore.getState().retryReads(),
            READ_RETRY_DELAY_MS
          );
        }
      };
      const [tId, cName] = storageContext.split(':');

      if (memory.lapsRead !== currentContext) {
        memory.lapsRead = currentContext;
        logger.info(
          `[FuelCalculator] Loading historical data for: Track=${tId}, Car=${cName}`
        );
        window.fuelCalculatorBridge
          .getHistoricalLaps(tId, cName)
          .then((laps) => {
            if (!isCurrent()) return;
            logger.info(
              `[FuelCalculator] Historical laps received: ${laps.length} laps for ${currentContext}`
            );
            if (laps.length > 0) {
              logger.info(
                `[FuelCalculator] First historical lap: fuelUsed=${laps[0].fuelUsed.toFixed(3)}L`
              );
            } else {
              logger.info(
                `[FuelCalculator] No historical data found for this combination in DB. Starting fresh.`
              );
            }
            const store = useFuelStore.getState();
            store.setLapHistory(laps);
            store.setProjectionLaps(store.projectionLaps);
          })
          .catch(failed('lapsRead'));
      }

      if (memory.qualifyRead !== currentContext) {
        memory.qualifyRead = currentContext;
        window.fuelCalculatorBridge
          .getQualifyMax(tId, cName)
          .then((val) => {
            if (val === null || !isCurrent()) return;
            logger.info(`[FuelCalculator] Loaded QualifyMax (${val}) from DB`);
            memory.savedQualify = { context: storageContext, value: val };
            setQualifyConsumption(val);
          })
          .catch(failed('qualifyRead'));
      }
    }

    if (trackId !== undefined || currentCarName !== undefined) {
      if (trackId !== storedTrackId || currentCarName !== storedCarName) {
        setContextInfo(trackId, currentCarName);
      }
    }
  }, [
    active,
    sessionState,
    trackId,
    storedTrackId,
    storedCarName,
    clearAllData,
    setContextInfo,
    setQualifyConsumption,
    loadHistory,
    projection?.carName,
    projection?.isReplay,
    readRetry,
    engineMemory,
  ]);

  useEffect(() => {
    if (!active || !projection) return;
    const state = useFuelStore.getState();
    state.setProjectionLaps(projection.completedLaps);
    useFuelStore.setState(projection.engine);
  }, [active, projection]);

  useEffect(() => {
    const persistence = window.fuelCalculatorBridge;
    if (
      !saveHistory ||
      !persistence ||
      projection?.isReplay ||
      projection?.trackId === undefined ||
      projection.carName === undefined ||
      storedTrackId !== projection.trackId ||
      storedCarName !== projection.carName
    ) {
      return;
    }
    for (const completed of projection?.completedLaps ?? []) {
      const key = `${projection.trackId}:${projection.carName}:${completed.sessionNum ?? -1}:${completed.lapNumber}:${completed.timestamp ?? 0}`;
      const memory = fuelEngineMemory();
      if (memory.savedLapKeys.has(key) || memory.pendingLapKeys.has(key)) {
        continue;
      }
      memory.pendingLapKeys.add(key);
      persistence
        .saveLap(projection.trackId, projection.carName, completed)
        .then(() => memory.savedLapKeys.add(key))
        .catch(logger.error)
        .finally(() => memory.pendingLapKeys.delete(key));
    }
  }, [
    projection?.completedLaps,
    projection?.carName,
    projection?.isReplay,
    projection?.trackId,
    saveHistory,
    storedCarName,
    storedTrackId,
  ]);

  // Track Max Qualifying Consumption
  useEffect(() => {
    if (!active) return;
    const currentSessionType = projection?.sessionType;

    const isQualifying =
      currentSessionType && currentSessionType.includes('Qualify');

    if (isQualifying) {
      const lapHistory = useFuelStore.getState().getLapHistory();

      const allCandidates = lapHistory.filter((l) => !l.wasTowed);
      const fullLaps = allCandidates.filter((l) => !l.isOutLap);

      const lapsToUse = fullLaps.length > 0 ? fullLaps : allCandidates;

      const sessionLaps = allCandidates.filter(
        (l) => !l.isHistorical && l.sessionNum === sessionNum
      );
      const qualifyLapsToUse =
        sessionLaps.length > 0
          ? sessionLaps.filter((l) => !l.isOutLap).length > 0
            ? sessionLaps.filter((l) => !l.isOutLap)
            : sessionLaps
          : lapsToUse;

      if (qualifyLapsToUse.length > 0) {
        const maxFuelUsed = Math.max(
          ...qualifyLapsToUse.map((l) => l.fuelUsed)
        );

        if (qualifyConsumption === null || maxFuelUsed !== qualifyConsumption) {
          if (DEBUG_LOGGING)
            logger.info(
              `[FuelCalculator] Updating Qualify Max: ${qualifyConsumption} -> ${maxFuelUsed}`
            );
          setQualifyConsumption(maxFuelUsed);
        }

        const memory = fuelEngineMemory();
        const context = `${storedTrackId}:${storedCarName}`;
        if (
          storedTrackId !== undefined &&
          storedCarName !== undefined &&
          saveHistory &&
          !projection?.isReplay &&
          (memory.savedQualify?.context !== context ||
            memory.savedQualify.value !== maxFuelUsed)
        ) {
          const saved = { context, value: maxFuelUsed };
          memory.savedQualify = saved;
          window.fuelCalculatorBridge
            .saveQualifyMax(storedTrackId, storedCarName, maxFuelUsed)
            .catch((error: unknown) => {
              logger.error('[FuelCalculator] Failed to save QualifyMax', error);
              if (memory.savedQualify === saved) memory.savedQualify = null;
            });
        }
      }
    }
  }, [
    active,
    sessionNum,
    lapHistorySize,
    qualifyConsumption,
    setQualifyConsumption,
    storedTrackId,
    storedCarName,
    saveHistory,
    projection?.sessionType,
    projection?.isReplay,
  ]);

  // Monitor for Race Finish
  useEffect(() => {
    if (
      !active ||
      sessionFlags === undefined ||
      lap === undefined ||
      lapDistPct === undefined
    )
      return;

    // Determine if we are in a "Post-Race" context
    const isCheckered = isCheckeredFlag(sessionFlags);
    // Also consider State 5 (Checkered) or 6 (Cooldown) as definitive finish states
    const isPostRaceState = sessionState !== undefined && sessionState >= 5;
    const memory = fuelEngineMemory();

    if (isCheckered || isPostRaceState) {
      if (memory.checkFlagLap === null) {
        // First time seeing Checkered Flag/State
        memory.checkFlagLap = lap;

        // If we see the flag at the very start of a lap (< 5%), it implies we
        // just crossed the line to trigger it (or crossed while it was waving).
        const isLongCooldown =
          sessionTimeRemain !== undefined &&
          sessionTimeRemain > 300 &&
          isPostRaceState;

        if (lapDistPct < 0.05 || isLongCooldown) {
          setRaceFinished(true);
          if (DEBUG_LOGGING)
            logger.info('[FuelCalculator] Race Finished detected (Immediate)');
        }
      } else {
        // Already tracking checkered state
        // If we incremented lap since first seeing checkered flag, we are definitely done
        if (lap > memory.checkFlagLap) {
          setRaceFinished(true);
          if (DEBUG_LOGGING)
            logger.info(
              '[FuelCalculator] Race Finished detected (Lap Crossed)'
            );
        }
      }
    } else {
      // Reset if flags clear (new session, restart)
      if (memory.checkFlagLap !== null) {
        setRaceFinished(false);
        memory.checkFlagLap = null;
      }
    }
  }, [
    active,
    sessionFlags,
    sessionState,
    lap,
    lapDistPct,
    sessionTimeRemain,
    setRaceFinished,
  ]);

  // lapHistorySize is an intentional cache-invalidation dep: the history is
  // read via getState() for performance, and lapHistorySize is the reactive
  // signal that invalidates this memo whenever laps are added or removed.
  const basis = useMemo(
    () =>
      active
        ? buildFuelBasis(
            projection,
            useFuelStore.getState().getLapHistory(),
            qualifyConsumption,
            community
          )
        : null,
    // eslint-disable-next-line @eslint-react/exhaustive-deps
    [active, projection, qualifyConsumption, lapHistorySize, community]
  );

  useEffect(() => {
    if (active) setBasis(basis);
  }, [active, basis, setBasis]);

  const loggedCalculation = useMemo(
    () =>
      writeLog ? settle(basis, safetyMargin, settings, isRaceFinished) : null,
    [writeLog, basis, safetyMargin, settings, isRaceFinished]
  );

  // LOGGING
  const debugData = useMemo(
    () =>
      writeLog && {
        inputs: {
          fuelLevel,
          fuelLevelPct,
          lap,
          lapDistPct,
          sessionLapsRemain,
          sessionTimeRemain,
          sessionLaps,
          sessionFlags,
          sessionState,
        },
        internal: {
          lapStartFuel: useFuelStore.getState().lapStartFuel,
          lapHistorySize,
          storedTrackId,
          storedCarName,
          qualifyConsumption,
          lapDistPctResetDetected:
            projection?.engine.isLapDistPctReset ?? false,
        },
        calculation: loggedCalculation,
      },
    [
      writeLog,
      fuelLevel,
      fuelLevelPct,
      lap,
      lapDistPct,
      sessionLapsRemain,
      sessionTimeRemain,
      sessionLaps,
      sessionFlags,
      sessionState,
      lapHistorySize,
      storedTrackId,
      storedCarName,
      qualifyConsumption,
      projection,
      loggedCalculation,
    ]
  );

  useFuelLogger(debugData && isRace && isOnTrack ? debugData : null);
}

/**
 * `embedded` turns off every disk write (lap history, qualify max, logs) so a
 * second copy, such as the one docked in the Gantry, never saves a lap twice.
 */
function useLiveFuelCalculation(
  safetyMargin = 0.3,
  settings?: FuelCalculatorSettings,
  embedded = false
): FuelCalculation | null {
  const policy = useFuelEngineLease(settings, embedded);
  const basis = useFuelBasis();
  const isRaceFinished = useFuelRaceFinished();

  const calculation = useMemo(
    () => settle(basis, safetyMargin, settings, isRaceFinished),
    [basis, safetyMargin, settings, isRaceFinished]
  );

  useFuelEngine(policy, safetyMargin, settings);

  return calculation;
}

export const useFuelCalculation = demoable(useLiveFuelCalculation);
