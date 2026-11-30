import * as fsp from 'node:fs/promises';
import path from 'node:path';
import logger from '../logger';
import { writeFileAtomically } from './atomicFile';
import { createDebouncedWrite } from './debouncedAtomicWriter';

interface SessionHistoryOptions<T> {
  filePath: string;
  version: number;
  maxBytes: number;
  maxSessions: number;
  debounceMs: number;
  sanitize(value: unknown): T[] | null;
  sameSession(a: T, b: T): boolean;
}

export function createSessionHistoryStore<T>({
  filePath,
  version,
  maxBytes,
  maxSessions,
  debounceMs,
  sanitize,
  sameSession,
}: SessionHistoryOptions<T>) {
  const fileName = path.basename(filePath);
  let records: T[] = [];
  let loaded: Promise<void> | undefined;
  const describeError = (error: unknown) =>
    error instanceof Error
      ? error.message.replaceAll(filePath, fileName)
      : String(error);

  async function read() {
    try {
      if ((await fsp.stat(filePath)).size > maxBytes)
        throw new Error('File too large');
      const stored = sanitize(JSON.parse(await fsp.readFile(filePath, 'utf8')));
      if (!stored) {
        logger.warn('Invalid session history file', fileName);
        return;
      }
      records = [
        ...records,
        ...stored.filter(
          (record) => !records.some((saved) => sameSession(saved, record))
        ),
      ].slice(0, maxSessions);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        logger.warn(
          'Failed to read session history',
          fileName,
          describeError(error)
        );
      }
    }
  }

  const load = () => (loaded ??= read());
  const writer = createDebouncedWrite(
    debounceMs,
    async () => {
      await load();
      await fsp.mkdir(path.dirname(filePath), { recursive: true });
      await writeFileAtomically(
        filePath,
        JSON.stringify({ version, sessions: records })
      );
    },
    (error) =>
      logger.warn(
        'Failed to save session history',
        fileName,
        describeError(error)
      )
  );

  return {
    load,
    flush: writer.flush,
    find: (predicate: (record: T) => boolean) => records.find(predicate),
    save(record: T) {
      records = [
        record,
        ...records.filter((saved) => !sameSession(saved, record)),
      ].slice(0, maxSessions);
      writer.schedule();
    },
  };
}
