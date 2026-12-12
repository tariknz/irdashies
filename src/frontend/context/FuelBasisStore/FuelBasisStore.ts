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
});

interface FuelBasisState {
  /** Worked out by one Fuel Calculator per window; holds no history of its own. */
  basis: FuelBasis | null;
  isRaceFinished: boolean;
  engine: FuelEngineMemory;
  setBasis: (basis: FuelBasis | null) => void;
  setRaceFinished: (isRaceFinished: boolean) => void;
  reset: () => void;
}

export const useFuelBasisStore = create<FuelBasisState>()((set) => ({
  basis: null,
  isRaceFinished: false,
  engine: freshEngineMemory(),
  setBasis: (basis) => set({ basis }),
  setRaceFinished: (isRaceFinished) => set({ isRaceFinished }),
  reset: () =>
    set({ basis: null, isRaceFinished: false, engine: freshEngineMemory() }),
}));

export const useFuelBasis = () => useFuelBasisStore((state) => state.basis);

export const useFuelRaceFinished = () =>
  useFuelBasisStore((state) => state.isRaceFinished);
