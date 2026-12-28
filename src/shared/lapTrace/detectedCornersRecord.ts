import {
  DETECTED_CORNERS_SCHEMA_VERSION,
  type DetectedCornersRecord,
} from '@irdashies/types';

/** More corners than any track has; a list past it is bad data. */
export const MAX_DETECTED_CORNERS = 256;

const isDistance = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

const isLapCount = (value: unknown): value is number =>
  Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 3;

const isCorner = (value: unknown): boolean => {
  if (!value || typeof value !== 'object') return false;
  const { brakeM, slowestM, laps } = value as Record<string, unknown>;
  return (
    isDistance(brakeM) && isDistance(slowestM) && isLapCount(laps) && laps > 0
  );
};

/** Checked where a list crosses IPC and where it is read from disk. */
export const isDetectedCornersRecord = (
  value: unknown
): value is DetectedCornersRecord => {
  if (!value || typeof value !== 'object') return false;
  const record = value as Partial<DetectedCornersRecord>;
  return (
    record.schemaVersion === DETECTED_CORNERS_SCHEMA_VERSION &&
    typeof record.trackConfigName === 'string' &&
    isDistance(record.trackLengthM) &&
    record.trackLengthM > 0 &&
    isLapCount(record.laps) &&
    Array.isArray(record.corners) &&
    record.corners.length <= MAX_DETECTED_CORNERS &&
    record.corners.every(isCorner)
  );
};
