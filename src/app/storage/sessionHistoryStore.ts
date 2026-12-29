import {
  stageRebuild,
  serializeRebuild,
  type RebuildBatch,
} from './rebuildArchive';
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
  let liveRevision = 0;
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

  // A fresh reader must wait for the whole rebuild to commit or roll back
  // before caching the file. Already loaded stores publish only on commit.
  async function readCommitted() {
    let readable = false;
    await serializeRebuild(filePath, async () => {
      readable = await read();
    });
    return readable;
  }

  const load = () =>
    (loaded ??= readCommitted().then((readable) => {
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
    liveRevision: () => liveRevision,
    async replaceWhere(
      matches: (record: T) => boolean,
      replacement: T[],
      batch?: RebuildBatch,
      expectedRevision = liveRevision
    ): Promise<void> {
      if (!(await load())) throw new Error('Unreadable session history');
      await stageRebuild(batch, (target) =>
        serializeRebuild(
          filePath,
          async () => {
            await writer.flush();
            await writer.pause();
            target.hold(writer.resume);
            if (replacement.length > maxSessions)
              throw new Error('Session history full');
            const next = [
              ...replacement,
              ...records.filter((record) => !matches(record)),
            ].slice(0, maxSessions);
            const payload = JSON.stringify({ version, sessions: next });
            if (Buffer.byteLength(payload) > maxBytes)
              throw new Error('Session history full');
            target.stage(
              filePath,
              payload,
              () => {
                records = next;
              },
              () => liveRevision === expectedRevision && !writer.isDirty()
            );
          },
          target
        )
      );
    },
    filter: (predicate: (record: T) => boolean) => records.filter(predicate),
    find: (predicate: (record: T) => boolean) => records.find(predicate),
    save(record: T) {
      liveRevision++;
      records = [
        record,
        ...records.filter((saved) => !sameSession(saved, record)),
      ].slice(0, maxSessions);
      writer.schedule();
    },
  };
}
