import { readForRebuild, serializeRebuild } from './rebuildArchive';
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
    mergeForRebuild(merge: (raw: unknown) => T[] | null) {
      return serializeRebuild(filePath, async () => {
        await load();
        await writer.flush();
        await writer.pause();
        try {
          if (writer.isDirty())
            throw new Error('Pending session history write');
          const next = merge(await readForRebuild(filePath));
          if (!next) return;
          const payload = JSON.stringify({ version, sessions: next });
          if (
            next.length > maxSessions ||
            Buffer.byteLength(payload) > maxBytes
          )
            throw new Error('Session history full');
          if (writer.isDirty())
            throw new Error('Session history changed during rebuild');
          const before = records;
          await fsp.mkdir(path.dirname(filePath), { recursive: true });
          await writeFileAtomically(filePath, payload);
          if (writer.isDirty()) {
            // Keep newer live sessions queued during the atomic write.
            const newer = records.filter((item) => !before.includes(item));
            records = [
              ...newer,
              ...next.filter(
                (row) => !newer.some((item) => sameSession(item, row))
              ),
            ].slice(0, maxSessions);
          } else records = next;
        } finally {
          writer.resume();
        }
      });
    },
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
