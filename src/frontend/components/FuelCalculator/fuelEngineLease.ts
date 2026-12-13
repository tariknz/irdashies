import { useEffect, useState, useSyncExternalStore } from 'react';
import { useFuelBasisStore } from '@irdashies/context';
import type { FuelCalculatorSettings } from './types';

export interface FuelEnginePolicy {
  loadHistory: boolean;
  saveHistory: boolean;
  writeLog: boolean;
}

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
  const logWriter = [...leases].find(
    ([, lease]) => !lease.embedded && lease.enableLogging
  )?.[0];
  const nextLeader = logWriter ?? leases.keys().next().value;
  const policyChanged =
    next.loadHistory !== policy.loadHistory ||
    next.saveHistory !== policy.saveHistory ||
    next.writeLog !== policy.writeLog;
  if (policyChanged) policy = next;
  if (nextLeader === leader && !policyChanged) return;
  leader = nextLeader;
  if (!leader) useFuelBasisStore.getState().reset();
  listeners.forEach((listener) => listener());
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

const getPolicy = () => policy;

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
