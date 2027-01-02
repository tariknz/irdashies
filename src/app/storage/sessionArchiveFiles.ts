import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import { isArchivableSubSessionId } from '../eventHistory';
import logger from '../logger';
import { serializeRebuild } from './rebuildArchive';
import { writeFileAtomically } from './atomicFile';
import { createDebouncedWrite } from './debouncedAtomicWriter';

// Preserve older named archives, but never read, overwrite or prune the
// shared offline archive. Temporary event keys cannot be file names.
export const isArchiveFileId = (id: string): boolean =>
  isArchivableSubSessionId(id) || /^[a-zA-Z][a-zA-Z0-9_-]*$/.test(id);

export function createArchiveWriter(
  filePath: string,
  debounceMs: number,
  serialize: () => string | null | Promise<string | null>,
  logLabel: string
) {
  return createDebouncedWrite(
    debounceMs,
    async () => {
      const payload = await serialize();
      if (payload === null) return;
      await fsp.mkdir(path.dirname(filePath), { recursive: true });
      await writeFileAtomically(filePath, payload);
    },
    (error) => logger.error(`${logLabel} Failed to write session file:`, error)
  );
}

export type ArchiveWriter = ReturnType<typeof createArchiveWriter>;

export async function listArchiveFiles(
  storageDir: string,
  prefix: string,
  logLabel: string
): Promise<string[]> {
  let entries: string[];
  try {
    entries = await fsp.readdir(storageDir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      logger.warn(
        `${logLabel} Failed to list session files:`,
        path.basename(storageDir),
        err
      );
    }
    return [];
  }

  const candidates = entries.filter(
    (name) =>
      name.startsWith(prefix) &&
      name.endsWith('.json') &&
      isArchiveFileId(name.slice(prefix.length, -5))
  );
  const stats = await Promise.all(
    candidates.map(async (name) => {
      const fullPath = path.join(storageDir, name);
      try {
        const { mtimeMs } = await fsp.stat(fullPath);
        return { fullPath, mtime: mtimeMs };
      } catch {
        return null;
      }
    })
  );
  return stats
    .filter((entry) => entry !== null)
    .sort((a, b) => a.mtime - b.mtime || a.fullPath.localeCompare(b.fullPath))
    .map(({ fullPath }) => fullPath);
}

export async function removeArchiveFile<T extends { writer: ArchiveWriter }>(
  filePath: string,
  caches: Map<string, T>,
  removals: Map<string, Promise<void>>
): Promise<void> {
  // Rebuilds use atomic writes outside the debounced writer. Order deletion
  // behind those writes before pausing the writer and evicting its cache.
  return serializeRebuild(filePath, async () => {
    const pending = removals.get(filePath);
    if (pending) return pending;

    const entry = caches.get(filePath);
    const removal = (async () => {
      await entry?.writer.pause();
      try {
        await fsp.unlink(filePath);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
          entry?.writer.resume();
          throw err;
        }
      }
      if (caches.get(filePath) === entry) caches.delete(filePath);
    })();
    removals.set(filePath, removal);
    try {
      await removal;
    } finally {
      if (removals.get(filePath) === removal) removals.delete(filePath);
    }
  });
}

export async function pruneArchiveFile<T extends { writer: ArchiveWriter }>(
  filePath: string,
  caches: Map<string, T>,
  removals: Map<string, Promise<void>>,
  logLabel: string
): Promise<void> {
  try {
    await removeArchiveFile(filePath, caches, removals);
  } catch (error) {
    logger.error(`${logLabel} Failed to delete old session file:`, error);
  }
}
