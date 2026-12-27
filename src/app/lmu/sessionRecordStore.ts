import { JsonFileStore, type JsonFileStoreLogger } from './jsonFileStore';
import type { LmuSessionRecord } from './sessionIdentity';

const KEY = 'last';

/** Settles once every store closed so far has finished writing. */
let closing: Promise<unknown> = Promise.resolve();

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

/** The stored record, or null for anything that is not a whole one. */
export const parseLmuSessionRecord = (
  value: unknown
): LmuSessionRecord | null => {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  if (
    !Number.isSafeInteger(raw.id) ||
    (raw.id as number) <= 0 ||
    typeof raw.trackName !== 'string' ||
    raw.trackName === '' ||
    !isFiniteNumber(raw.session) ||
    typeof raw.serverName !== 'string' ||
    !isFiniteNumber(raw.clock) ||
    !isFiniteNumber(raw.movedAt) ||
    !isFiniteNumber(raw.seenAt)
  )
    return null;
  return {
    id: raw.id as number,
    trackName: raw.trackName,
    session: raw.session,
    serverName: raw.serverName,
    clock: raw.clock,
    movedAt: raw.movedAt,
    seenAt: raw.seenAt,
    over: raw.over === true,
    // Absent from records written before it was kept.
    endedAt: isFiniteNumber(raw.endedAt) ? raw.endedAt : null,
  };
};

/**
 * The last LMU session seen, so restarting the app mid-session keeps its id
 * and with it the incidents, laps and pit stops stored under it.
 */
export class LmuSessionRecordStore {
  private readonly store: JsonFileStore;

  constructor(filePath: string, log?: JsonFileStoreLogger) {
    this.store = new JsonFileStore(filePath, log);
  }

  async load(): Promise<LmuSessionRecord | null> {
    // A bridge replacing another starts while the old one may still be writing.
    await closing;
    await this.store.restore();
    return parseLmuSessionRecord(this.store.get(KEY));
  }

  /** Written in the background; pending writes are flushed on quit. */
  save(record: LmuSessionRecord): void {
    this.store.set(KEY, record);
  }

  close(): Promise<void> {
    const closed = this.store.close();
    closing = Promise.allSettled([closing, closed]);
    return closed;
  }
}
