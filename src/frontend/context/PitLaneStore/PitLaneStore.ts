import { create } from 'zustand';
import type { PitLaneTrackData } from '@irdashies/types';

interface PitLaneState {
  currentTrackId: string | null;
  calibrationRevision: number;
  calibrationSourceId: string | null;
  pitEntryPct: number | null;
  pitExitPct: number | null;

  setCurrentTrack: (
    trackId: string,
    data: PitLaneTrackData | null,
    revision?: number,
    sourceId?: string | null
  ) => void;
  reset: () => void;
}

const initialState = {
  currentTrackId: null,
  calibrationRevision: -1,
  calibrationSourceId: null,
  pitEntryPct: null,
  pitExitPct: null,
};

export const usePitLaneStore = create<PitLaneState>((set) => ({
  ...initialState,

  setCurrentTrack: (trackId, data, revision = 0, sourceId = null) => {
    set({
      currentTrackId: trackId,
      calibrationRevision: revision,
      calibrationSourceId: sourceId,
      pitEntryPct: data?.pitEntryPct ?? null,
      pitExitPct: data?.pitExitPct ?? null,
    });
  },

  reset: () => set(initialState),
}));
