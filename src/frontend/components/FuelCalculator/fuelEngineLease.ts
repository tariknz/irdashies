import { useEffect, useState, useSyncExternalStore } from 'react';
import { useFuelBasisStore } from '@irdashies/context';
import type { FuelCalculatorSettings } from './types';

/** What the one Fuel Calculator running the shared work may do. */
export interface FuelEnginePolicy {
  /** Load lap history from disk. */
  loadHistory: boolean;
  /** Save laps and the qualifying maximum to disk. */
  saveHistory: boolean;
  /** Write the fuel log and start a new one on entering the car. */
  writeLog: boolean;
}

export interface FuelEngineMemory {
  loadedContext: string | null;
  historyContext: string | null;
  savedLapKeys: Set<string>;
  pendingLapKeys: Set<string>;
  checkFlagLap: number | null;
}

const freshMemory = (): FuelEngineMemory => ({
  loadedContext: null,
  historyContext: null,
  savedLapKeys: new Set(),
  pendingLapKeys: new Set(),
  checkFlagLap: null,
});

let memory = freshMemory();

export const fuelEngineMemory = () => memory;

interface Lease {
  embedded: boolean;
  enableStorage: boolean;
  enableLogging: boolean;
}

const leases = new Map<symbol, Lease>();
const listeners = new Set<() => void>();
let leader: symbol | undefined;
let policy: FuelEnginePolicy = {
  loadHistory: false,
  saveHistory: false,
  writeLog: false,
};

const publish = () => {
  const all = [...leases.values()];
  const writers = all.filter((lease) => !lease.embedded);
  const next: FuelEnginePolicy = {
    loadHistory: all.some((lease) => lease.enableStorage),
    saveHistory: writers.some((lease) => lease.enableStorage),
    writeLog: writers.some((lease) => lease.enableLogging),
  };
  const nextLeader = leases.keys().next().value;
  const policyChanged =
    next.loadHistory !== policy.loadHistory ||
    next.saveHistory !== policy.saveHistory ||
    next.writeLog !== policy.writeLog;
  if (policyChanged) policy = next;
  if (nextLeader === leader && !policyChanged) return;
  leader = nextLeader;
  if (!leader) {
    useFuelBasisStore.getState().reset();
    memory = freshMemory();
  }
  listeners.forEach((listener) => listener());
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

const getPolicy = () => policy;

/**
 * Every Fuel Calculator in a window takes part; the first one mounted runs
 * the shared work for all of them and gets its policy back, the others get
 * null. When it goes, the next one takes over. Embedded copies, such as the
 * ones docked in the Gantry, never ask for writes to disk.
 */
export const useFuelEngineLease = (
  settings:
    Pick<FuelCalculatorSettings, 'enableStorage' | 'enableLogging'> | undefined,
  embedded: boolean
): FuelEnginePolicy | null => {
  const [token] = useState(() => Symbol('fuel-calculator'));
  const enableStorage = settings?.enableStorage ?? true;
  const enableLogging = !!settings?.enableLogging;

  useEffect(() => {
    leases.set(token, { embedded, enableStorage, enableLogging });
    publish();
  }, [token, embedded, enableStorage, enableLogging]);

  useEffect(
    () => () => {
      leases.delete(token);
      publish();
    },
    [token]
  );

  const isLeader = useSyncExternalStore(subscribe, () => leader === token);
  const current = useSyncExternalStore(subscribe, getPolicy);
  return isLeader ? current : null;
};
