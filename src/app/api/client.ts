import { app, safeStorage } from 'electron';
import { parseEnv } from 'node:util';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, writeFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { ActiveSimulator } from '@irdashies/types';
import type { ReplayContextRuntime } from '../processors/replayContextRuntime';
import {
  API_ORIGIN,
  ApiAccessDenied,
  MAX_SUMMARY_BYTES,
  Installation,
  type Vault,
  type ApiConfig,
} from './installation';
import { readPitLaneMarkers } from './pitLaneMarkers';
import { validPublishableKey } from './releaseSettings';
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
} from '../processors/pitStop/pitTimingCatalogue';

declare const IRDASHIES_API_PUBLISHABLE_KEY: string;

export async function config(
  packaged: boolean,
  keyFile = '.env.api.local'
): Promise<(Omit<ApiConfig, 'release'> & { mode: string }) | undefined> {
  if (
    process.env.IRDASHIES_TELEMETRY_REPLAY ||
    process.env.IRDASHIES_LMU_REPLAY ||
    process.env.IRDASHIES_IRSDK_REPLAY === '1'
  )
    return;
  if (!packaged) {
    const mode = process.env.IRDASHIES_API_MODE;
    if (mode === 'local' && process.env.IRDASHIES_DEV_PUBLISHABLE_KEY)
      return {
        mode,
        base: 'http://127.0.0.1:54321',
        publishableKey: process.env.IRDASHIES_DEV_PUBLISHABLE_KEY,
      };
    if (mode && mode !== 'developer') return;
    // Load credentials only in the unpackaged main process. A checkout
    // without a registered key runs offline, without anonymous enrolment.
    try {
      const env = parseEnv(await readFile(keyFile, 'utf8'));
      const id = env.IRDASHIES_DEV_ID;
      const encoded = env.IRDASHIES_DEV_KEY;
      if (
        !id ||
        !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id) ||
        !encoded
      )
        return;
      const key = JSON.parse(Buffer.from(encoded, 'base64url').toString());
      if (
        key?.kty !== 'EC' ||
        key.crv !== 'P-256' ||
        !key.d ||
        !key.x ||
        !key.y
      )
        return;
      return {
        mode: 'developer',
        base: API_ORIGIN,
        publishableKey: '',
        developer: {
          id,
          canWrite: env.IRDASHIES_DEV_WRITE === '1',
          loadKey: async () => key,
        },
      };
    } catch {
      return;
    }
  }
  const publishableKey = IRDASHIES_API_PUBLISHABLE_KEY;
  if (!validPublishableKey(publishableKey)) {
    logger.warn(
      'Pit timing downloads and sharing disabled. This build was packaged without a valid IRDASHIES_API_PUBLISHABLE_KEY.'
    );
    return;
  }
  return { mode: 'production', base: API_ORIGIN, publishableKey };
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

type ConsumptionSource = () => Record<string, number>;
export async function syncSummary(
  client: Installation,
  consumption?: ConsumptionSource
) {
  const allowed = async () =>
    !getAnalyticsOptOut() &&
    (await getPitTimingSharing()) &&
    !getAnalyticsOptOut();
  if (!(await allowed())) return client.sync(undefined, allowed);
  const markers = await readPitLaneMarkers(app.getPath('userData'));
  if (!(await allowed())) return client.sync(undefined, allowed);
  const model = await getPitStopModelStore().readForSharing();
  if (!(await allowed())) return client.sync(undefined, allowed);
  return client.sync(
    encodeSummary(
      summarizeTiming(model, true),
      summarizeObservations(model),
      markers,
      MAX_SUMMARY_BYTES,
      consumption?.()
    ),
    allowed
  );
}

export function encodeSummary(
  timings: ReturnType<typeof summarizeTiming>,
  observations: ReturnType<typeof summarizeObservations>,
  markers: Awaited<ReturnType<typeof readPitLaneMarkers>>,
  maxBytes = MAX_SUMMARY_BYTES,
  consumption: Record<string, number> = {}
) {
  // Reserve at most a quarter of the signed snapshot for consumption,
  // leaving room for pit timing data even on high-mileage installations.
  const usage: Record<string, number> = {};
  let space = Math.floor(maxBytes / 4);
  for (const [key, value] of Object.entries(consumption)) {
    space -= Buffer.byteLength(JSON.stringify({ [key]: value }));
    if (space < 0) break;
    usage[key] = value;
  }
  const hasUsage = Object.keys(usage).length > 0;
  const entries = Object.entries(timings);
  if (
    !entries.length &&
    !observations.length &&
    !Object.keys(markers).length &&
    !hasUsage
  )
    return undefined;

  const selected: typeof timings = {};
  const races: typeof observations = [];
  const summary = {
    schema: 2,
    timings: selected,
    consumption: hasUsage ? usage : undefined,
    observations: observations.length ? races : undefined,
  };
  let remaining = maxBytes - Buffer.byteLength(JSON.stringify(summary));
  // Alternate the two sorted sources so neither can crowd out the other.
  // Count complete JSON rows and separators, keeping retry digests stable.
  let selectedCount = 0;
  for (let i = 0; i < entries.length || i < observations.length; i++) {
    if (i < entries.length) {
      const [key, row] = entries[i];
      const size =
        Buffer.byteLength(JSON.stringify({ [key]: row })) -
        2 +
        (selectedCount ? 1 : 0);
      if (size <= remaining) {
        remaining -= size;
        selected[key] = row;
        selectedCount++;
      }
    }
    if (i < observations.length) {
      const size =
        Buffer.byteLength(JSON.stringify(observations[i])) +
        (races.length ? 1 : 0);
      if (size <= remaining) {
        remaining -= size;
        races.push(observations[i]);
      }
    }
  }

  // Markers use only the space left after timings and observations.
  remaining -= ',"markers":{}'.length;
  const included: typeof markers = {};
  let count = 0;
  for (const [id, row] of Object.entries(markers)) {
    const size =
      Buffer.byteLength(JSON.stringify({ [id]: row })) - 2 + (count ? 1 : 0);
    if (size > remaining) continue;
    remaining -= size;
    included[id] = row;
    count++;
  }
  return JSON.stringify(count ? { ...summary, markers: included } : summary);
}

export function cachedExecutableDigest(read = executableDigest) {
  // Installation serialises requests. Cache only a successful read.
  let digest: string | undefined;
  return async () => (digest ??= await read());
}

export function startSummarySync(
  client: Installation,
  consumption?: ConsumptionSource
) {
  const retryDelay = 5 * 60_000;
  let deniedDelay = retryDelay;
  let pending = Promise.resolve();
  let retry: NodeJS.Timeout | undefined;
  let stopped = false;
  function reconcile() {
    if (stopped) return;
    pending = pending.then(async () => {
      clearTimeout(retry);
      try {
        await syncSummary(client, consumption);
        deniedDelay = retryDelay;
      } catch (error) {
        let delay = retryDelay;
        if (error instanceof ApiAccessDenied) {
          if (deniedDelay === retryDelay)
            logger.error(
              `[irDashies API] Access denied (HTTP ${error.status}). Retrying pit timing sync. Any pending withdrawal remains unconfirmed.`
            );
          delay = deniedDelay;
          deniedDelay = Math.min(2 * deniedDelay, 60 * 60_000);
        }
        // Re-read consent on retry. Never replay a previously built payload.
        if (!stopped) retry = setTimeout(reconcile, delay).unref();
      }
    });
  }
  const stopAnalytics = onAnalyticsOptOutChanged(reconcile);
  const stopSharing = onPitTimingSharingChanged(reconcile);
  reconcile();

  let stopSessions: (() => void) | undefined;
  return {
    watchSessions(
      onConnectedSimulatorChanged: (
        listener: (simulator: ActiveSimulator | undefined) => void
      ) => () => void,
      replay: Pick<ReplayContextRuntime, 'watchReplayFile'>
    ) {
      if (stopped || stopSessions) return;
      let live = false;
      let replayFile = false;
      let disconnect: NodeJS.Timeout | undefined;
      // The connection feed excludes demos and telemetry tapes. A native
      // iRacing replay still connects, so exclude it separately below.
      const offConnection = onConnectedSimulatorChanged((simulator) => {
        if (simulator === 'iracing' || simulator === 'lmu') {
          clearTimeout(disconnect);
          live = !replayFile;
        } else if (live) {
          live = false;
          // Allow a temporary SDK dropout to reconnect and marker writes to settle.
          disconnect = setTimeout(reconcile, 30_000).unref();
        }
      });
      const offReplay = replay.watchReplayFile((isFile) => {
        replayFile = isFile;
        if (isFile) live = false;
      });
      stopSessions = () => {
        clearTimeout(disconnect);
        offConnection();
        offReplay();
      };
    },
    stop() {
      stopped = true;
      clearTimeout(retry);
      stopSessions?.();
      stopAnalytics();
      stopSharing();
      return pending;
    },
  };
}

export async function createApiClient(
  directory: string,
  consumption?: ConsumptionSource
) {
  const options = await config(app.isPackaged);
  if (!options) return;
  const scope = options.mode + '-' + new URL(options.base).hostname;
  const owner = options.developer ? '-' + options.developer.id : '';
  const vault = encryptedVault(
    join(directory, 'api-' + scope + owner + '.bin')
  );
  // Share the executable digest between catalogue reads and summary sync.
  const client = new Installation(
    {
      ...options,
      release:
        options.mode === 'production' ? cachedExecutableDigest() : options.mode,
    },
    vault
  );
  // Unpackaged builds also need a separate server-side write grant.
  const sync =
    app.isPackaged || options.developer?.canWrite
      ? startSummarySync(client, consumption)
      : undefined;
  return {
    watchSessions: sync?.watchSessions,
    cacheName: app.isPackaged
      ? 'pit-timing.json'
      : 'pit-timing-' + scope + '.json',
    download: client.download,
    stop: async () => {
      await Promise.all([sync?.stop(), client.stopDownloads()]);
    },
  };
}
