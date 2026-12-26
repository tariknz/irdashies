import { createSessionHistoryStore } from './sessionHistoryStore';
import path from 'node:path';
import type {
  PitStopArchive,
  PitStopTyreArchive,
  TyreSet,
  PitStopRecord,
  PitStopSessionKey,
} from '@irdashies/types';
import { PIT_STOP_CAPACITY } from '@irdashies/types';

/**
 * Finished pit stops per session, so a restart mid-race keeps the stops made
 * before it. Cap: the 5 most recently saved sessions, each with at most
 * PIT_STOP_CAPACITY stops.
 */
const LEGACY_FILE_NAME = 'pit-stop-history.json';
const FILE_NAME = 'pit-stop-history-v2.json';
const FILE_VERSION = 2;
export const MAX_PIT_STOP_HISTORY_SESSIONS = 5;
const MAX_FILE_BYTES = 10_000_000;
// A busy field stops every few seconds; the file is rewritten whole.
const WRITE_DEBOUNCE_MS = 2000;

interface StoredRecord extends PitStopSessionKey, PitStopArchive {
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

const sanitizeStop = (
  value: unknown,
  legacy: boolean
): PitStopRecord | null => {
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
    ...(raw.endedWithSession === true ? { endedWithSession: true } : {}),
    // Version 1 used the same close path for interrupted visits, leaving
    // class position out at zero. Keep the log, but don't count those exits.
    ...(raw.completionUnknown === true ||
    (legacy && raw.stallTime !== null && raw.classPositionOut <= 0)
      ? { completionUnknown: true }
      : {}),
    fastRepairs: raw.fastRepairs,
  };
};

const isTyreSet = (value: unknown): value is TyreSet =>
  (isInt(value) && value >= -1) ||
  (isWheelSet(value) && value.every((wheel) => wheel >= -1));

const isRecentTyreHistory = (value: unknown): value is TyreSet[] =>
  Array.isArray(value) && value.length <= 4 && value.every(isTyreSet);

const sanitizeTyres = (value: unknown): PitStopTyreArchive | undefined => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const cars: Record<number, PitStopTyreArchive[number]> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (!/^(0|[1-9]\d*)$/.test(key) || !Number.isSafeInteger(Number(key)))
      continue;
    if (!entry || typeof entry !== 'object') continue;
    const { count, all, changes, lastExit } = entry as Record<string, unknown>;
    if (
      isId(count) &&
      isRecentTyreHistory(all) &&
      isRecentTyreHistory(changes) &&
      all.length <= count &&
      changes.length <= count &&
      isTyreSet(lastExit)
    ) {
      cars[Number(key)] = { count, all, changes, lastExit };
    }
  }
  return cars;
};

const sanitizeRecord = (
  value: unknown,
  legacy: boolean
): StoredRecord | null => {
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
    const stop = sanitizeStop(entry, legacy);
    if (!stop) return null;
    stops.push(stop);
  }
  return {
    subSessionId: raw.subSessionId,
    sessionNum: raw.sessionNum,
    savedAt: raw.savedAt,
    stops,
    tyres: legacy ? undefined : sanitizeTyres(raw.tyres),
  };
};

const sameKey = (a: PitStopSessionKey, b: PitStopSessionKey) =>
  a.subSessionId === b.subSessionId && a.sessionNum === b.sessionNum;

/** Valid records, newest first, without duplicates; null for a bad file. */
export function sanitizePitStopHistory(value: unknown): StoredRecord[] | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Partial<Record<keyof StoredFile, unknown>>;
  if (
    (raw.version !== FILE_VERSION && raw.version !== 1) ||
    !Array.isArray(raw.sessions)
  )
    return null;
  const records = raw.sessions
    .map((record) => sanitizeRecord(record, raw.version === 1))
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
  /** True if the previous file was readable or absent. */
  load(): Promise<boolean>;
  /** The finished stops and counts saved for a session, from memory. */
  get(key: PitStopSessionKey): PitStopArchive | null;
  /** Replaces the session's archive. Writes are debounced. */
  save(key: PitStopSessionKey, archive: PitStopArchive): void;
  merge(key: PitStopSessionKey, stops: readonly PitStopRecord[]): Promise<void>;
  /** Writes any pending change now. */
  flush(): Promise<void>;
}

export function createPitStopHistoryStore(
  filePath: string,
  now: () => number = Date.now,
  fallbackFilePath?: string
): PitStopHistoryStore {
  const history = createSessionHistoryStore<StoredRecord>({
    filePath,
    fallbackFilePath,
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
      return record
        ? {
            stops: record.stops.map((stop) => ({ ...stop })),
            ...(record.tyres && { tyres: record.tyres }),
          }
        : null;
    },
    merge(key, stops) {
      if (
        !isId(key.subSessionId) ||
        !isInt(key.sessionNum) ||
        key.sessionNum < 0
      )
        throw new Error('Invalid pit session');
      return history.mergeForRebuild((raw) => {
        const file = raw as StoredFile | undefined;
        const sessions = file === undefined ? [] : sanitizePitStopHistory(file);
        if (
          !sessions ||
          (file &&
            (sessions.length !== file.sessions.length ||
              file.sessions.some(
                (record) => record.stops.length > PIT_STOP_CAPACITY
              )))
        )
          throw new Error('Invalid pit history');
        // Keep original objects, including any optional fields unknown to this version.
        const records = file?.version === 1 ? sessions : (file?.sessions ?? []);
        const existing = records.find((row) => sameKey(row, key));
        const merged = [...(existing?.stops ?? [])];
        let id = merged.reduce((max, stop) => Math.max(max, stop.id), 0);
        for (const stop of stops) {
          const exit = stop.exitTime;
          if (exit === null) continue;
          // IDs are local to a scan. Match the same car's overlapping pit visit.
          if (
            merged.some(
              (old) =>
                old.carIdx === stop.carIdx &&
                old.exitTime !== null &&
                old.entryTime <= exit &&
                stop.entryTime <= old.exitTime
            )
          )
            continue;
          const addition = sanitizeStop({ ...stop, id: ++id }, false);
          if (!addition) throw new Error('Invalid rebuilt stop');
          if (merged.length >= PIT_STOP_CAPACITY)
            throw new Error('Pit history full');
          merged.push(addition);
        }
        if (merged.length === (existing?.stops.length ?? 0)) return null;
        merged.sort((a, b) => a.entryTime - b.entryTime);
        if (existing) existing.stops = merged;
        else records.unshift({ ...key, savedAt: now(), stops: merged });
        return records;
      });
    },
    save(key, { stops, tyres }) {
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
        tyres,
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
    const folder = app.getPath('userData');
    defaultStore = createPitStopHistoryStore(
      path.join(folder, FILE_NAME),
      Date.now,
      path.join(folder, LEGACY_FILE_NAME)
    );
  }
  return defaultStore;
}

export const flushPitStopHistoryOnShutdown = (): Promise<void> =>
  defaultStore?.flush() ?? Promise.resolve();
