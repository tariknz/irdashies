import { randomUUID } from 'node:crypto';
import { rename, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';

// Content-named destinations may be shared by concurrent uploads. Publish
// only complete files and deduplicate writes to the same path on Windows.
const writes = new Map<string, Promise<void>>();

export function publishImageAsset(
  path: string,
  bytes: Uint8Array
): Promise<void> {
  const pending = writes.get(path);
  if (pending) return pending;

  const temporary = resolve(
    dirname(path),
    `.${basename(path)}-${randomUUID()}.tmp`
  );
  const write = writeFile(temporary, bytes)
    .then(() => rename(temporary, path))
    .finally(async () => {
      await unlink(temporary).catch(() => undefined);
      writes.delete(path);
    });
  writes.set(path, write);
  return write;
}
