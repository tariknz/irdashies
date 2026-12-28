import { app } from 'electron';
import path from 'node:path';
import type { DetectedCornersRecord } from '@irdashies/types';
import { isDetectedCornersRecord } from '@irdashies/shared/lapTrace/detectedCornersRecord';
import { openCachedJsonFile } from './cachedJsonFile';

/** About 1 KB each; past this the least recently saved list is dropped. */
const MAX_LISTS = 200;

type Lists = Readonly<Record<string, DetectedCornersRecord>>;

const decode = (value: unknown): Lists =>
  value && typeof value === 'object'
    ? Object.fromEntries(
        Object.entries(value).filter(([, record]) =>
          isDetectedCornersRecord(record)
        )
      )
    : {};

const open = () =>
  openCachedJsonFile<Lists>(
    path.join(app.getPath('userData'), 'detectedCorners.json'),
    {},
    decode
  );
let file: ReturnType<typeof open> | undefined;

// Never a bare number, so the file keeps the order the lists were saved in.
const keyOf = (trackId: number, carPath: string) => `${trackId}:${carPath}`;

/** Throws when the file could not be read; the next call reads it again. */
const checkRead = (opened: ReturnType<typeof open>) => {
  if (!opened.readFailed()) return;
  if (file === opened) file = undefined;
  throw new Error('The detected corners file could not be read');
};

/**
 * The corners detected on a track with a car, or null when there are none.
 * Rejects when the file could not be read, so nothing is saved over it.
 */
export const getDetectedCorners = async (
  trackId: number,
  carPath: string
): Promise<DetectedCornersRecord | null> => {
  const opened = (file ??= open());
  await opened.flush();
  checkRead(opened);
  const lists = opened.get();
  const key = keyOf(trackId, carPath);
  return Object.hasOwn(lists, key) ? lists[key] : null;
};

export const saveDetectedCorners = (
  trackId: number,
  carPath: string,
  record: DetectedCornersRecord
): Promise<void> => {
  const opened = (file ??= open());
  return opened.update((lists) => {
    checkRead(opened);
    const key = keyOf(trackId, carPath);
    const others = Object.entries(lists).filter(([other]) => other !== key);
    return Object.fromEntries([
      ...others.slice(-(MAX_LISTS - 1)),
      [key, record],
    ]);
  });
};

export const flushDetectedCornersOnShutdown = async (): Promise<void> => {
  await file?.flush();
};

/** Testing helper: forget the open file, as a restart would. */
export const __resetDetectedCornersForTests = (): void => {
  file = undefined;
};
