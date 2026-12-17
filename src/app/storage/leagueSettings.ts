import { app } from 'electron';
import path from 'node:path';
import {
  normalizeLeagueSettings,
  type League,
  type ProfileLeague,
} from '@irdashies/types';
import { openCachedJsonFile } from './cachedJsonFile';
import logger from '../logger';

interface LeagueLibrary {
  leagues: League[];
  legacySelection?: ProfileLeague;
}

const EMPTY_LIBRARY: LeagueLibrary = { leagues: [] };

const getFilePath = () => path.join(app.getPath('userData'), 'leagues.json');

const decodeLibrary = (value: unknown): LeagueLibrary => {
  const settings = normalizeLeagueSettings(value);
  if (!settings) return EMPTY_LIBRARY;
  const hasSelection =
    typeof value === 'object' &&
    value !== null &&
    ('enabled' in value || 'activeLeagueId' in value);
  return {
    leagues: settings.leagues,
    ...(hasSelection
      ? {
          legacySelection: {
            enabled: settings.enabled,
            leagueId: settings.activeLeagueId,
          },
        }
      : {}),
  };
};

let file: ReturnType<typeof openCachedJsonFile<LeagueLibrary>> | undefined;

const leagueFile = () =>
  (file ??= openCachedJsonFile<LeagueLibrary>(
    getFilePath(),
    EMPTY_LIBRARY,
    decodeLibrary
  ));

export const initializeLeagueSettings = () => leagueFile().ready;

export const getLeagueLibrary = (): League[] =>
  structuredClone(leagueFile().get().leagues);

export const takeLegacyLeagueSelection = (): ProfileLeague | undefined => {
  const selection = leagueFile().get().legacySelection;
  if (!selection) return undefined;
  delete leagueFile().get().legacySelection;
  // Rewritten without it, or the next launch would hand it over again, to
  // whichever profile is current then.
  leagueFile()
    .update((current) => ({ leagues: current.leagues }))
    .catch((error: unknown) =>
      logger.warn('[League] Could not rewrite leagues.json', error)
    );
  return { ...selection };
};

export const saveLeagueLibrary = async (value: unknown): Promise<League[]> => {
  const normalized = normalizeLeagueSettings({ leagues: value });
  if (!normalized || !Array.isArray(value))
    throw new TypeError('Invalid league settings');
  await leagueFile().update(() => ({ leagues: normalized.leagues }));
  return getLeagueLibrary();
};

export const flushLeagueSettings = () => file?.flush();
