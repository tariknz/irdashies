import logger from '../logger';
import { openCachedJsonFile } from './cachedJsonFile';

interface PersonalBestData {
  version: number;
  bests: Record<string, number>;
}

export function openPersonalBestDatabase(filePath: string) {
  const empty: PersonalBestData = { version: 1, bests: {} };
  const file = openCachedJsonFile(filePath, empty, (value) => {
    const data = value as Partial<PersonalBestData> | null;
    if (
      data?.version === empty.version &&
      data.bests &&
      typeof data.bests === 'object' &&
      !Array.isArray(data.bests)
    ) {
      return { version: empty.version, bests: data.bests };
    }
    logger.warn('[PersonalBestDatabase] Invalid or mismatched data, resetting');
    return empty;
  });
  return {
    flush: file.flush,
    async getPersonalBest(trackId: string | number, carName: string) {
      await file.flush();
      return file.get().bests[`${trackId}:${carName}`] ?? null;
    },
    setPersonalBest(trackId: string | number, carName: string, time: number) {
      const key = `${trackId}:${carName}`;
      return file.update((data) => {
        const previous = data.bests[key];
        if (previous != null && time >= previous) return data;
        return { ...data, bests: { ...data.bests, [key]: time } };
      });
    },
  };
}
