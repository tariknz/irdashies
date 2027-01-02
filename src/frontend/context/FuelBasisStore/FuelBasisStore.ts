import { create } from 'zustand';
import type { FuelBasis, FuelEngineMemory } from '@irdashies/types';

const freshEngineMemory = (): FuelEngineMemory => ({
  loadedContext: null,
  lapsRead: null,
  qualifyRead: null,
  readFailures: 0,
  savedQualify: null,
  savedLapKeys: new Set(),
  pendingLapKeys: new Set(),
  checkFlagLap: null,
  wasOnTrack: undefined,
});

interface FuelBasisState {
  /** Worked out by one Fuel Calculator per window; holds no history of its own. */
  basis: FuelBasis | null;
  isRaceFinished: boolean;
  engine: FuelEngineMemory;
  readRetry: number;
  setBasis: (basis: FuelBasis | null) => void;
  setRaceFinished: (isRaceFinished: boolean) => void;
  retryReads: () => void;
  reset: () => void;
}

export const useFuelBasisStore = create<FuelBasisState>()((set) => ({
  basis: null,
  isRaceFinished: false,
  engine: freshEngineMemory(),
  readRetry: 0,
  setBasis: (basis) => set({ basis }),
  setRaceFinished: (isRaceFinished) => set({ isRaceFinished }),
  retryReads: () => set((state) => ({ readRetry: state.readRetry + 1 })),
  reset: () =>
    set({ basis: null, isRaceFinished: false, engine: freshEngineMemory() }),
}));

export const useFuelBasis = () => useFuelBasisStore((state) => state.basis);

export const useFuelRaceFinished = () =>
  useFuelBasisStore((state) => state.isRaceFinished);
