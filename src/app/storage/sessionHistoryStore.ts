import { readForRebuild, serializeRebuild } from './rebuildArchive';
import * as fsp from 'node:fs/promises';
import path from 'node:path';
import logger from '../logger';
import { writeFileAtomically } from './atomicFile';
import { createDebouncedWrite } from './debouncedAtomicWriter';

interface SessionHistoryOptions<T> {
  filePath: string;
  fallbackFilePath?: string;
  version: number;
  maxBytes: number;
  maxSessions: number;
  debounceMs: number;
  sanitize(value: unknown): T[] | null;
  sameSession(a: T, b: T): boolean;
}

export function createSessionHistoryStore<T>({
  filePath,
  fallbackFilePath,
  version,
  maxBytes,
  maxSessions,
  debounceMs,
  sanitize,
  sameSession,
}: SessionHistoryOptions<T>) {
  const fileName = path.basename(filePath);
  let records: T[] = [];
  let loaded: Promise<boolean> | undefined;
  const describeError = (error: unknown) =>
    error instanceof Error
      ? error.message.replaceAll(filePath, fileName)
      : String(error);

  async function readFile(source: string): Promise<T[] | null> {
    try {
      if ((await fsp.stat(source)).size > maxBytes)
        throw new Error('File too large');
      const stored = sanitize(JSON.parse(await fsp.readFile(source, 'utf8')));
      if (!stored) throw new Error('Invalid session history');
      return stored;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  }

  async function read(): Promise<boolean> {
    try {
      const stored =
        (await readFile(filePath)) ??
        (fallbackFilePath ? await readFile(fallbackFilePath) : null) ??
        [];
      records = [
        ...records,
        ...stored.filter(
          (record) => !records.some((saved) => sameSession(saved, record))
        ),
      ].slice(0, maxSessions);
      return true;
    } catch (error) {
      logger.warn(
        'Failed to read session history',
        fileName,
        describeError(error)
      );
      return false;
    }
  }

  const load = () =>
    (loaded ??= read().then((readable) => {
      if (!readable) loaded = undefined;
      return readable;
    }));
  const writer = createDebouncedWrite(
    debounceMs,
    async () => {
      if (!(await load()))
        throw new Error('Existing session history could not be read');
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
        if (!(await load())) throw new Error('Unreadable history');
        await writer.flush();
        await writer.pause();
        try {
          if (writer.isDirty())
            throw new Error('Pending session history write');
          const raw = await readForRebuild(filePath);
          const next = merge(
            raw === undefined && fallbackFilePath
              ? await readForRebuild(fallbackFilePath)
              : raw
          );
          if (!next) return;
          const payload = JSON.stringify({ version, sessions: next });
          if (
            next.length > maxSessions ||
            Buffer.byteLength(payload) > maxBytes
          )
            throw new Error('Session history full');
          if (writer.isDirty())
            throw new Error('Session history changed during rebuild');
          const validated = sanitize({ version, sessions: next });
          if (!validated || validated.length !== next.length)
            throw new Error('Invalid merged history');
          const before = records;
          await fsp.mkdir(path.dirname(filePath), { recursive: true });
          await writeFileAtomically(filePath, payload);
          if (writer.isDirty()) {
            // Keep newer live sessions queued during the atomic write.
            const newer = records.filter((item) => !before.includes(item));
            const combined = [
              ...newer,
              ...validated.filter(
                (row) => !newer.some((item) => sameSession(item, row))
              ),
            ].slice(0, maxSessions);
            // Reapply the additions to same-session saves queued during I/O.
            // The callback may mutate its input, so detach the memory view.
            const updated =
              merge({ version, sessions: structuredClone(combined) }) ??
              combined;
            if (updated.length > maxSessions)
              throw new Error('Session history full');
            records = updated;
          } else records = validated;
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
