import { create } from 'zustand';
import type { PersonalBestLapBridge } from '@irdashies/types';
import logger from '@irdashies/utils/logger';

declare global {
  interface Window {
    personalBestBridge?: PersonalBestLapBridge;
  }
}

export interface PersonalBestStore {
  personalBests: Record<string, number>; // key: "${trackId}:${carName}", value: time

  getPersonalBest: (
    trackId: string | number,
    carName: string
  ) => number | undefined;
  loadPersonalBest: (
    trackId: string | number,
    carName: string
  ) => Promise<void>;
  setPersonalBest: (
    trackId: string | number,
    carName: string,
    time: number
  ) => Promise<void>;
  rememberPersonalBest: (
    trackId: string | number,
    carName: string,
    time: number
  ) => void;
}

/**
 * The best time already sent to disk for each track and car. Every Lap Time
 * Log in a window sees a new best in the same moment; only the first saves it.
 */
const sentBests = new Map<string, number>();

const generateKey = (trackId: string | number, carName: string): string => {
  return `${trackId}:${carName}`;
};

const pendingPersonalBestLoads = new Set<string>();
const loadedPersonalBestKeys = new Set<string>();

export const usePersonalBestStore = create<PersonalBestStore>((set, get) => {
  const ensurePersonalBestLoaded = async (
    trackId: string | number,
    carName: string,
    key: string
  ) => {
    let shouldMarkLoaded = false;
    try {
      if (!window.personalBestBridge) {
        return;
      }
      const time = await window.personalBestBridge.getPersonalBest(
        trackId,
        carName
      );
      shouldMarkLoaded = true;
      if (typeof time === 'number' && Number.isFinite(time)) {
        set({
          personalBests: {
            ...get().personalBests,
            [key]: time,
          },
        });
      }
    } catch (error) {
      logger.error(
        `[PersonalBestStore] Failed to load personal best for ${carName} at track ${trackId}:`,
        error
      );
    } finally {
      pendingPersonalBestLoads.delete(key);
      if (shouldMarkLoaded) loadedPersonalBestKeys.add(key);
    }
  };

  return {
    personalBests: {},

    getPersonalBest: (trackId, carName) => {
      const key = generateKey(trackId, carName);
      const bests = get().personalBests;
      const currentBest = bests[key];
      if (currentBest != null) {
        return currentBest;
      }

      if (
        !pendingPersonalBestLoads.has(key) &&
        !loadedPersonalBestKeys.has(key) &&
        window.personalBestBridge
      ) {
        pendingPersonalBestLoads.add(key);
        void Promise.resolve().then(() =>
          ensurePersonalBestLoaded(trackId, carName, key)
        );
      }

      return undefined;
    },

    loadPersonalBest: async (trackId, carName) => {
      const key = generateKey(trackId, carName);
      if (loadedPersonalBestKeys.has(key)) {
        return;
      }
      if (pendingPersonalBestLoads.has(key)) {
        return;
      }
      pendingPersonalBestLoads.add(key);
      await ensurePersonalBestLoaded(trackId, carName, key);
    },

    rememberPersonalBest: (trackId, carName, time) => {
      if (!Number.isFinite(time) || time <= 0) return;
      const key = generateKey(trackId, carName);
      set((state) => {
        const currentBest = state.personalBests[key];
        if (currentBest != null && currentBest <= time) return state;
        return { personalBests: { ...state.personalBests, [key]: time } };
      });
    },

    setPersonalBest: async (trackId, carName, time) => {
      const key = generateKey(trackId, carName);
      const sent = sentBests.get(key);
      if (sent !== undefined && sent <= time) return;
      sentBests.set(key, time);
      try {
        if (!window.personalBestBridge) {
          throw new Error('Personal best bridge not available');
        }
        await window.personalBestBridge.setPersonalBest(trackId, carName, time);
        const persistedBest = await window.personalBestBridge.getPersonalBest(
          trackId,
          carName
        );
        if (
          typeof persistedBest !== 'number' ||
          !Number.isFinite(persistedBest)
        ) {
          return;
        }
        set((state) => {
          const currentBest = state.personalBests[key];
          if (currentBest == null || persistedBest < currentBest) {
            return {
              personalBests: {
                ...state.personalBests,
                [key]: persistedBest,
              },
            };
          }
          return state;
        });
      } catch (error) {
        if (sentBests.get(key) === time) sentBests.delete(key);
        logger.error(
          `[PersonalBestStore] Failed to set personal best for ${carName} at track ${trackId}:`,
          error
        );
        throw error;
      }
    },
  };
});
