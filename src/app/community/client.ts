import { app, safeStorage } from 'electron';
import { parseEnv } from 'node:util';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, writeFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import {
  CommunityAccessDenied,
  Installation,
  type Vault,
  type CommunityConfig,
} from './installation';
import logger from '../logger';
import {
  getAnalyticsOptOut,
  getPitTimingSharing,
  onAnalyticsOptOutChanged,
  onPitTimingSharingChanged,
} from '../storage/analytics';
import { getPitStopModelStore } from '../storage/pitStopModel';
import {
  summarizeTiming,
  summarizeObservations,
} from '../processors/pitStop/communityTiming';

declare const COMMUNITY_PROJECT: string;
declare const COMMUNITY_PUBLISHABLE_KEY: string;

export function config(
  packaged: boolean
): (Omit<CommunityConfig, 'release'> & { mode: string }) | undefined {
  if (
    process.env.IRDASHIES_TELEMETRY_REPLAY ||
    process.env.IRDASHIES_LMU_REPLAY ||
    process.env.IRDASHIES_IRSDK_REPLAY === '1'
  )
    return;
  const mode = packaged ? 'production' : process.env.IRDASHIES_COMMUNITY;
  if (mode !== 'production' && mode !== 'staging' && mode !== 'local') return;
  if (!packaged && mode === 'production') return;
  const project = packaged
    ? COMMUNITY_PROJECT
    : process.env.IRDASHIES_DEV_PROJECT;
  const publishableKey = packaged
    ? COMMUNITY_PUBLISHABLE_KEY
    : process.env.IRDASHIES_DEV_PUBLISHABLE_KEY;
  if (!publishableKey) return;
  if (mode === 'local')
    return { mode, base: 'http://127.0.0.1:54321', publishableKey };
  if (
    !project ||
    !/^[a-z]{20}$/.test(project) ||
    !publishableKey.startsWith('sb_publishable_')
  )
    return;
  const base = 'https://' + project + '.supabase.co';
  if (mode === 'staging') {
    const id = process.env.IRDASHIES_DEV_ID;
    if (!id || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id))
      return;
    return {
      mode,
      base,
      publishableKey,
      developer: {
        id,
        async loadKey() {
          const env = parseEnv(await readFile('.env.staging.local', 'utf8'));
          if (
            env.IRDASHIES_DEV_PROJECT !== project ||
            env.IRDASHIES_DEV_ID !== id ||
            !env.IRDASHIES_DEV_KEY
          )
            throw Error('Staging settings changed');
          try {
            return JSON.parse(
              Buffer.from(env.IRDASHIES_DEV_KEY, 'base64url').toString()
            );
          } catch {
            throw Error('Invalid staging developer key');
          }
        },
      },
    };
  }
  return {
    mode,
    base,
    publishableKey,
  };
}

export function encryptedVault(file: string): Vault {
  return {
    async load() {
      if (
        !(await safeStorage.isAsyncEncryptionAvailable()) ||
        (process.platform === 'linux' &&
          safeStorage.getSelectedStorageBackend() === 'basic_text')
      )
        throw Error('OS credential encryption unavailable');
      try {
        const { result } = await safeStorage.decryptStringAsync(
          await readFile(file)
        );
        return JSON.parse(result);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
    },
    async save(value) {
      const temp = file + '.' + process.pid + '.tmp';
      try {
        await writeFile(
          temp,
          await safeStorage.encryptStringAsync(JSON.stringify(value)),
          { mode: 0o600 }
        );
        await rename(temp, file);
      } finally {
        await rm(temp, { force: true }).catch(() => undefined);
      }
    },
  };
}

async function executableDigest() {
  const digest = createHash('sha256');
  for await (const bytes of createReadStream(process.execPath))
    digest.update(bytes);
  return digest.digest('hex');
}

export async function syncSummary(client: Installation) {
  const allowed = async () =>
    !getAnalyticsOptOut() &&
    (await getPitTimingSharing()) &&
    !getAnalyticsOptOut();
  if (!(await allowed())) return client.sync(undefined, allowed);
  const model = getPitStopModelStore().read();
  const timings = summarizeTiming(model, true);
  const observations = summarizeObservations(model);
  const body =
    Object.keys(timings).length || observations.length
      ? JSON.stringify({
          schema: 2,
          timings,
          ...(observations.length ? { observations } : {}),
        })
      : undefined;
  return client.sync(body, allowed);
}

export function cachedExecutableDigest(read = executableDigest) {
  // Installation serialises requests. Cache only a successful read.
  let digest: string | undefined;
  return async () => (digest ??= await read());
}

export function startSummarySync(client: Installation) {
  let pending = Promise.resolve();
  let retry: NodeJS.Timeout | undefined;
  let stopped = false;
  function reconcile() {
    if (stopped) return;
    pending = pending.then(async () => {
      clearTimeout(retry);
      try {
        await syncSummary(client);
      } catch (error) {
        if (error instanceof CommunityAccessDenied) {
          logger.error(
            `[Community] Access denied (HTTP ${error.status}). Pit timing sync paused. Any pending withdrawal remains unconfirmed.`
          );
          return;
        }
        // Re-read consent on retry. Never replay a previously built payload.
        if (!stopped) retry = setTimeout(reconcile, 5 * 60_000).unref();
      }
    });
  }
  const stopAnalytics = onAnalyticsOptOutChanged(reconcile);
  const stopSharing = onPitTimingSharingChanged(reconcile);
  reconcile();
  return () => {
    stopped = true;
    clearTimeout(retry);
    stopAnalytics();
    stopSharing();
    return pending;
  };
}

export function communityClient(directory: string) {
  const options = config(app.isPackaged);
  if (!options) return;
  const scope = options.mode + '-' + new URL(options.base).hostname;
  const vault = encryptedVault(join(directory, 'community-' + scope + '.bin'));
  // Most launches have an unchanged summary and a fresh cache. Only read
  // the signed executable when an authenticated request is actually due.
  const client = new Installation(
    {
      ...options,
      release:
        options.mode === 'production' ? cachedExecutableDigest() : options.mode,
    },
    vault
  );
  // Development sessions never publish the user's local race history.
  const stopSync = app.isPackaged ? startSummarySync(client) : undefined;
  let fixture: Promise<void> | undefined;
  if (
    options.mode === 'staging' &&
    process.env.IRDASHIES_STAGING_FIXTURE === '1'
  ) {
    fixture = client.testStaging().then(
      () =>
        logger.info('[Staging] Uploaded and removed a synthetic pit timing.'),
      () =>
        logger.error('[Staging] Could not confirm fixture upload and removal.')
    );
  }
  return {
    cacheName: app.isPackaged
      ? 'pit-timing.json'
      : 'pit-timing-' + scope + '.json',
    download: client.download,
    stop: async () => {
      await Promise.all([stopSync?.(), fixture, client.stopDownloads()]);
    },
  };
}
