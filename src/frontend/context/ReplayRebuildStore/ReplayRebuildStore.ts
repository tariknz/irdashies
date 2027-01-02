import { create } from 'zustand';
import type { ReplayRebuildSnapshot } from '@irdashies/types';

const INITIAL_REBUILD: ReplayRebuildSnapshot = {
  status: { kind: 'idle' },
  version: 0,
};

interface ReplayRebuildState {
  completedVersion: number;
  snapshot: ReplayRebuildSnapshot;
  reset: () => void;
  setSnapshot: (snapshot: ReplayRebuildSnapshot) => void;
}

export const useReplayRebuildStore = create<ReplayRebuildState>((set) => ({
  snapshot: INITIAL_REBUILD,
  completedVersion: 0,
  reset: () => set({ snapshot: INITIAL_REBUILD, completedVersion: 0 }),
  setSnapshot: (snapshot) =>
    set(
      snapshot.status.kind === 'done'
        ? { snapshot, completedVersion: snapshot.version }
        : { snapshot }
    ),
}));

export const useReplayRebuildSnapshot = (): ReplayRebuildSnapshot =>
  useReplayRebuildStore((state) => state.snapshot);
