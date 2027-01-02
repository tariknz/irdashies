import { describe, it, expect, beforeEach } from 'vitest';
import { usePitLaneStore } from './PitLaneStore';

describe('PitLaneStore', () => {
  beforeEach(() => {
    usePitLaneStore.getState().reset();
  });

  describe('setCurrentTrack', () => {
    it('should set track ID and load existing pit lane data', () => {
      const trackId = '47'; // Laguna Seca
      const pitData = { pitEntryPct: 0.92, pitExitPct: 0.05 };

      usePitLaneStore.getState().setCurrentTrack(trackId, pitData);

      const state = usePitLaneStore.getState();
      expect(state.currentTrackId).toBe(trackId);
      expect(state.pitEntryPct).toBe(0.92);
      expect(state.pitExitPct).toBe(0.05);
    });

    it('should handle null pit lane data for new track', () => {
      const trackId = '999';

      usePitLaneStore.getState().setCurrentTrack(trackId, null);

      const state = usePitLaneStore.getState();
      expect(state.currentTrackId).toBe(trackId);
      expect(state.pitEntryPct).toBeNull();
      expect(state.pitExitPct).toBeNull();
    });
  });

  it('clears both markers and the revision on disconnect', () => {
    usePitLaneStore
      .getState()
      .setCurrentTrack('47', { pitEntryPct: 0.91, pitExitPct: 0.1 }, 3, 'main');
    usePitLaneStore.getState().reset();
    expect(usePitLaneStore.getState()).toMatchObject({
      currentTrackId: null,
      calibrationRevision: -1,
      calibrationSourceId: null,
      pitEntryPct: null,
      pitExitPct: null,
    });
  });
});
