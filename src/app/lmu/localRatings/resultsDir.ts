import { execFile } from 'node:child_process';
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import logger from '../../logger';

/**
 * Finds LMU's results directory, where the sim writes one XML per session.
 *
 * No setting exists for the install path -- the app has never needed one,
 * reading the sim only through shared memory and its loopback REST API -- so
 * the location is discovered from Steam the way every Steam-aware tool does:
 * the registry names the Steam install, that install's libraryfolders.vdf
 * names every library, and each library is probed for the game. If none of
 * that answers, ratings are simply absent; nothing is configured and nothing
 * is asked of the user.
 */

/** Read as UTF-8 by fsp; VDF is ASCII in practice. */
const VDF_PATH_PATTERN = /"path"\s+"([^"]+)"/g;

/** Registry value that names the Steam install. Executed, not parsed here. */
const REG_ARGS = ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath'];

const LMU_RESULTS_RELATIVE = path.join(
  'steamapps',
  'common',
  'Le Mans Ultimate',
  'UserData',
  'Log',
  'Results'
);

const readSteamPath = (): Promise<string | undefined> =>
  new Promise((resolve) => {
    // Callback form rather than promisified: one call, once per app run, and
    // reg's non-zero exit (no Steam installed) must resolve undefined rather
    // than reject -- there is nothing to recover and no one to tell.
    execFile('reg', REG_ARGS, { windowsHide: true }, (error, stdout) => {
      if (error) return resolve(undefined);
      const match = /SteamPath\s+REG_SZ\s+(.*)/i.exec(stdout);
      resolve(match?.[1]?.trim() || undefined);
    });
  });

/** Every Steam library, the install itself first. */
const readLibraries = async (steamPath: string): Promise<readonly string[]> => {
  const libraries = [steamPath];
  try {
    const vdf = await fsp.readFile(
      path.join(steamPath, 'steamapps', 'libraryfolders.vdf'),
      'utf8'
    );
    for (const match of vdf.matchAll(VDF_PATH_PATTERN)) {
      if (match[1]) libraries.push(match[1].replace(/\\\\/g, '\\'));
    }
  } catch {
    // A Steam install without a readable VDF still has its own library.
  }
  return libraries;
};

const firstExisting = async (
  candidates: readonly string[]
): Promise<string | undefined> => {
  for (const candidate of candidates) {
    try {
      const stat = await fsp.stat(candidate);
      if (stat.isDirectory()) return candidate;
    } catch {
      // Not this library's job to report a miss; the next one may have it.
    }
  }
  return undefined;
};

let cached: string | undefined;
let cachedResolved = false;

/**
 * The results directory, or undefined when LMU (or Steam) cannot be found.
 *
 * Memoised: the registry is queried at most once per process, and a caller
 * polling this -- the rating client, at most every half minute -- never
 * repeats it.
 */
export async function findLmuResultsDir(): Promise<string | undefined> {
  if (cachedResolved) return cached;
  const steamPath = await readSteamPath();
  if (!steamPath) {
    cachedResolved = true;
    logger.info(
      '[localRatings] No Steam install found in the registry; no LMU results to read'
    );
    return undefined;
  }
  const libraries = await readLibraries(steamPath);
  cached = await firstExisting(
    libraries.map((library) => path.join(library, LMU_RESULTS_RELATIVE))
  );
  cachedResolved = true;
  if (!cached) {
    logger.info(
      '[localRatings] No Le Mans Ultimate install found in any Steam library'
    );
  }
  return cached;
}
