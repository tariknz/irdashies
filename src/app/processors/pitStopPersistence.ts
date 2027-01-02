import type { PitStopSessionKey } from '@irdashies/types';
import type { PitStopHistoryStore } from '../storage/pitStopHistory';
import type { PitStopPersistence } from './pitStopRuntime';

interface Binding {
  isMock: boolean;
  loading: boolean;
  grace: boolean;
}

const keyId = (key: PitStopSessionKey) =>
  `${key.subSessionId}:${key.sessionNum}`;

export type SourceBoundPitStopPersistence = PitStopPersistence & {
  sourceChanged(isMock: boolean): void;
};

export const createPitStopPersistence = (
  getStore: () => Pick<PitStopHistoryStore, 'load' | 'get' | 'save'>,
  isMockSource: () => boolean
): SourceBoundPitStopPersistence => {
  const bindings = new Map<string, Binding>();
  const endGrace = (binding: Binding) => {
    binding.grace = false;
    binding.isMock = binding.isMock || isMockSource();
  };
  return {
    load: async (key) => {
      const binding = { isMock: isMockSource(), loading: true, grace: false };
      bindings.set(keyId(key), binding);
      if (binding.isMock) {
        binding.loading = false;
        return null;
      }
      try {
        const store = getStore();
        if (!(await store.load()))
          throw new Error('Pit stop history could not be read');
        return store.get(key);
      } finally {
        binding.loading = false;
        if (binding.grace) {
          setTimeout(() => {
            if (binding.grace) endGrace(binding);
          }, 0);
        }
      }
    },
    save: (key, archive) => {
      const binding = bindings.get(keyId(key));
      const isMock = binding ? binding.isMock : isMockSource();
      if (binding?.grace) endGrace(binding);
      if (isMock) return;
      getStore().save(key, archive);
    },
    sourceChanged: (isMock) => {
      for (const binding of bindings.values()) {
        if (!isMock) {
          binding.grace = false;
        } else if (binding.loading && !binding.isMock) {
          binding.grace = true;
        } else {
          binding.grace = false;
          binding.isMock = true;
        }
      }
    },
  };
};
