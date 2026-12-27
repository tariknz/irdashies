import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { PitLaneTrackData } from '@irdashies/types';

const MAX_TRACKS = 10_000;
const MAX_FILE_BYTES = 2 * 1024 * 1024;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isPosition = (value: unknown): value is number | null =>
  value === null ||
  (typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= 1);

/** Only the calibration schema may leave the installation, never raw file data. */
const calibrationFrom = (
  value: unknown
): Record<string, PitLaneTrackData> | undefined => {
  if (!isRecord(value)) return undefined;
  const entries = Object.entries(value);
  if (entries.length > MAX_TRACKS) return undefined;

  const tracks: Record<string, PitLaneTrackData> = {};
  for (const [trackId, calibration] of entries) {
    if (
      !/^[1-9]\d{0,9}$/.test(trackId) ||
      !isRecord(calibration) ||
      !isPosition(calibration.pitEntryPct) ||
      !isPosition(calibration.pitExitPct)
    ) {
      return undefined;
    }
    const road: Partial<PitLaneTrackData> = {};
    for (const key of ['pitRoadEntryPct', 'pitRoadExitPct'] as const) {
      const pct = calibration[key];
      if (pct === undefined) continue;
      if (!isPosition(pct)) return undefined;
      if (pct !== null) road[key] = pct;
    }
    if (
      calibration.pitEntryPct === null &&
      calibration.pitExitPct === null &&
      !Object.keys(road).length
    )
      continue;
    tracks[trackId] = {
      ...road,
      pitEntryPct: calibration.pitEntryPct,
      pitExitPct: calibration.pitExitPct,
    };
  }
  return tracks;
};

/** A bounded, asynchronous startup read; this never writes or repairs the file. */
export const readPitLaneMarkers = async (
  directory: string
): Promise<Record<string, PitLaneTrackData>> => {
  try {
    const handle = await fs.open(path.join(directory, 'pitLaneData.json'), 'r');
    try {
      // Read one byte beyond the cap to distinguish an oversized file from a
      // complete one, without trusting stat() while the file might be edited.
      const buffer = Buffer.alloc(MAX_FILE_BYTES + 1);
      let length = 0;
      while (length < buffer.length) {
        const { bytesRead } = await handle.read(
          buffer,
          length,
          buffer.length - length,
          null
        );
        if (bytesRead === 0) break;
        length += bytesRead;
      }
      if (length > MAX_FILE_BYTES) throw Error();
      const tracks = calibrationFrom(
        JSON.parse(buffer.toString('utf8', 0, length))
      );
      if (!tracks) throw Error();
      return tracks;
    } finally {
      await handle.close();
    }
  } catch (error: unknown) {
    if (isRecord(error) && error.code === 'ENOENT') return {};
  }
  // Retry without replacing the last upload or forwarding paths and raw JSON.
  throw Error('Could not read pit lane markers');
};
