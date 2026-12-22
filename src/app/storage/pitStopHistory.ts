import { createSessionHistoryStore } from './sessionHistoryStore';
import path from 'node:path';
import type { PitStopRecord, PitStopSessionKey } from '@irdashies/types';
import { PIT_STOP_CAPACITY } from '@irdashies/types';

/**
 * Finished pit stops per session, so a restart mid-race keeps the stops made
 * before it. Cap: the 5 most recently saved sessions, each with at most
 * PIT_STOP_CAPACITY stops.
 */
const FILE_NAME = 'pit-stop-history.json';
const FILE_VERSION = 1;
export const MAX_PIT_STOP_HISTORY_SESSIONS = 5;
const MAX_FILE_BYTES = 10_000_000;
// A busy field stops every few seconds; the file is rewritten whole.
const WRITE_DEBOUNCE_MS = 2000;

interface StoredRecord extends PitStopSessionKey {
  savedAt: number;
  stops: PitStopRecord[];
}

interface StoredFile {
  version: number;
  sessions: StoredRecord[];
}

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

const isInt = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value);

const isId = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

const isWheelSet = (value: unknown): value is number[] =>
  Array.isArray(value) && value.length === 4 && value.every(isInt);

const sanitizeStop = (value: unknown): PitStopRecord | null => {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  const nullableNumber = (field: unknown) =>
    field === null || isFiniteNumber(field);
  const nullableId = (field: unknown) => field === null || isId(field);
  if (
    !isId(raw.id) ||
    !isInt(raw.carIdx) ||
    (raw.kind !== 'pit' && raw.kind !== 'tow') ||
    !isInt(raw.lap) ||
    !isFiniteNumber(raw.entryTime) ||
    !isFiniteNumber(raw.exitTime) ||
    !nullableNumber(raw.stallTime) ||
    !isFiniteNumber(raw.stallSeconds) ||
    !nullableId(raw.driverIdIn) ||
    !nullableId(raw.driverIdOut) ||
    typeof raw.driverNameIn !== 'string' ||
    typeof raw.driverNameOut !== 'string' ||
    !isInt(raw.classPositionIn) ||
    !isInt(raw.classPositionOut) ||
    !isInt(raw.compoundIn) ||
    !isInt(raw.compoundOut) ||
    !isInt(raw.fastRepairs)
  )
    return null;
  // League positions are extra: a bad one is dropped, the stop is kept.
  const leagueValid =
    typeof raw.leagueClass === 'string' &&
    isInt(raw.leagueClassPositionIn) &&
    (raw.leagueClassPositionOut === undefined ||
      isInt(raw.leagueClassPositionOut));
  return {
    id: raw.id,
    carIdx: raw.carIdx,
    kind: raw.kind,
    lap: raw.lap,
    entryTime: raw.entryTime,
    exitTime: raw.exitTime,
    stallTime: raw.stallTime as number | null,
    stallSeconds: raw.stallSeconds,
    stallEnteredAt: null,
    driverIdIn: raw.driverIdIn as number | null,
    driverNameIn: raw.driverNameIn,
    driverIdOut: raw.driverIdOut as number | null,
    driverNameOut: raw.driverNameOut,
    classPositionIn: raw.classPositionIn,
    classPositionOut: raw.classPositionOut,
    ...(leagueValid
      ? {
          leagueClass: raw.leagueClass as string,
          leagueClassPositionIn: raw.leagueClassPositionIn as number,
          ...(isInt(raw.leagueClassPositionOut)
            ? { leagueClassPositionOut: raw.leagueClassPositionOut }
            : {}),
        }
      : {}),
    compoundIn: raw.compoundIn,
    compoundOut: raw.compoundOut,
    ...(isWheelSet(raw.wheelsIn) ? { wheelsIn: raw.wheelsIn } : {}),
    ...(isWheelSet(raw.wheelsOut) ? { wheelsOut: raw.wheelsOut } : {}),
    ...(raw.interrupted === true ? { interrupted: true } : {}),
    fastRepairs: raw.fastRepairs,
  };
};

const sanitizeRecord = (value: unknown): StoredRecord | null => {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  if (
    !isId(raw.subSessionId) ||
    !isInt(raw.sessionNum) ||
    raw.sessionNum < 0 ||
    !isFiniteNumber(raw.savedAt) ||
    !Array.isArray(raw.stops)
  )
    return null;
  const stops: PitStopRecord[] = [];
  for (const entry of raw.stops.slice(-PIT_STOP_CAPACITY)) {
    const stop = sanitizeStop(entry);
    if (!stop) return null;
    stops.push(stop);
  }
  return {
    subSessionId: raw.subSessionId,
    sessionNum: raw.sessionNum,
    savedAt: raw.savedAt,
    stops,
  };
};

const sameKey = (a: PitStopSessionKey, b: PitStopSessionKey) =>
  a.subSessionId === b.subSessionId && a.sessionNum === b.sessionNum;

/** Valid records, newest first, without duplicates; null for a bad file. */
export function sanitizePitStopHistory(value: unknown): StoredRecord[] | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Partial<Record<keyof StoredFile, unknown>>;
  if (raw.version !== FILE_VERSION || !Array.isArray(raw.sessions)) return null;
  const records = raw.sessions
    .map(sanitizeRecord)
    .filter((record): record is StoredRecord => record !== null)
    .sort((a, b) => b.savedAt - a.savedAt);
  return records
    .filter(
      (record, index) =>
        records.findIndex((other) => sameKey(other, record)) === index
    )
    .slice(0, MAX_PIT_STOP_HISTORY_SESSIONS);
}

export interface PitStopHistoryStore {
  /** Reads the file once. Resolves with no history on any error. */
  load(): Promise<void>;
  /** The finished stops saved for a session, from memory. */
  get(key: PitStopSessionKey): PitStopRecord[] | null;
  /** Replaces the session's finished stops. Writes are debounced. */
  save(key: PitStopSessionKey, stops: readonly PitStopRecord[]): void;
  /** Writes any pending change now. */
  flush(): Promise<void>;
}

export function createPitStopHistoryStore(
  filePath: string,
  now: () => number = Date.now
): PitStopHistoryStore {
  const history = createSessionHistoryStore<StoredRecord>({
    filePath,
    version: FILE_VERSION,
    maxBytes: MAX_FILE_BYTES,
    maxSessions: MAX_PIT_STOP_HISTORY_SESSIONS,
    debounceMs: WRITE_DEBOUNCE_MS,
    sanitize: sanitizePitStopHistory,
    sameSession: sameKey,
  });
  return {
    load: history.load,
    flush: history.flush,
    get(key) {
      const record = history.find((candidate) => sameKey(candidate, key));
      return record ? record.stops.map((stop) => ({ ...stop })) : null;
    },
    save(key, stops) {
      if (!isId(key.subSessionId) || !isInt(key.sessionNum)) return;
      const finished = stops
        .filter((stop) => stop.exitTime !== null)
        .slice(-PIT_STOP_CAPACITY)
        .map((stop) => ({ ...stop, stallEnteredAt: null }));
      if (finished.length === 0) return;
      const next: StoredRecord = {
        subSessionId: key.subSessionId,
        sessionNum: key.sessionNum,
        savedAt: now(),
        stops: finished,
      };
      history.save(next);
    },
  };
}

let defaultStore: PitStopHistoryStore | undefined;

/** The app's store in `userData`. */
export function getPitStopHistoryStore(): PitStopHistoryStore {
  if (!defaultStore) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { app } = require('electron') as typeof import('electron');
    defaultStore = createPitStopHistoryStore(
      path.join(app.getPath('userData'), FILE_NAME)
    );
  }
  return defaultStore;
}

export const flushPitStopHistoryOnShutdown = (): Promise<void> =>
  defaultStore?.flush() ?? Promise.resolve();
