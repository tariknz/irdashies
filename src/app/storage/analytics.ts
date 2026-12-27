import logger from '../logger';
import { readData, writeData, readDataAsync, writeDataAsync } from './storage';

const ANALYTICS_OPT_OUT_KEY = 'analyticsOptOut';
let analyticsOptOut: boolean | undefined;
const optOutListeners = new Set<(optOut: boolean) => void>();

export const getAnalyticsOptOut = (): boolean => {
  // Loaded during analytics startup. Log transports must not read config.json
  // synchronously on every warning/error; settings changes update this below.
  analyticsOptOut ??= readData<boolean>(ANALYTICS_OPT_OUT_KEY) ?? false;
  return analyticsOptOut;
};

/** Called with the new value each time the player changes the opt-out. */
export const onAnalyticsOptOutChanged = (
  listener: (optOut: boolean) => void
): (() => void) => {
  optOutListeners.add(listener);
  return () => optOutListeners.delete(listener);
};

export const setAnalyticsOptOut = (optOut: boolean): void => {
  // Unknown until read counts as a change: listeners must not miss one.
  const changed = optOut !== analyticsOptOut;
  // Apply consent immediately, even if persisting it fails.
  analyticsOptOut = optOut;
  try {
    writeData(ANALYTICS_OPT_OUT_KEY, optOut);
  } finally {
    if (changed) {
      optOutListeners.forEach((listener) => {
        try {
          listener(optOut);
        } catch (err) {
          logger.error('Error in analytics opt-out listener:', err);
        }
      });
    }
  }
};

// This is an installation preference, never a dashboard export or profile setting.
const timingListeners = new Set<() => void>();
export function onPitTimingSharingChanged(listener: () => void) {
  timingListeners.add(listener);
  return () => timingListeners.delete(listener);
}
const TIMING_KEY = 'sharePitTimings';
export async function getPitTimingSharing(): Promise<boolean> {
  const value = await readDataAsync<unknown>(TIMING_KEY);
  // A saved preference wins. Keep explicit pilot opt-outs on older installs.
  if (value === undefined)
    return process.env.IRDASHIES_SHARE_PIT_TIMINGS !== '0';
  return value === true;
}

export async function setPitTimingSharing(enabled: unknown): Promise<void> {
  if (typeof enabled !== 'boolean' || (enabled && getAnalyticsOptOut()))
    throw new Error('Invalid pit timing preference');
  await writeDataAsync(TIMING_KEY, enabled);
  timingListeners.forEach((listener) => listener());
}
