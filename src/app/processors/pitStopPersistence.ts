import type { PitStopSessionKey } from '@irdashies/types';
import type { PitStopHistoryStore } from '../storage/pitStopHistory';
import type { PitStopPersistence } from './pitStopRuntime';

const keyId = (key: PitStopSessionKey) =>
  `${key.subSessionId}:${key.sessionNum}`;

export const createPitStopPersistence = (
  getStore: () => Pick<PitStopHistoryStore, 'load' | 'get' | 'save'>,
  isMockSource: () => boolean
): PitStopPersistence => {
  const boundToMock = new Map<string, boolean>();
  return {
    load: async (key) => {
      const isMock = isMockSource();
      boundToMock.set(keyId(key), isMock);
      if (isMock) return null;
      const store = getStore();
      await store.load();
      return store.get(key);
    },
    save: (key, stops) => {
      if (boundToMock.get(keyId(key)) ?? isMockSource()) return;
      getStore().save(key, stops);
    },
  };
};
