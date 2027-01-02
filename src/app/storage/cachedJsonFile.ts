import * as fsp from 'node:fs/promises';
import path from 'node:path';
import logger from '../logger';
import { writeFileAtomically } from './atomicFile';

export function openCachedJsonFile<T>(
  filePath: string,
  empty: T,
  decode: (value: unknown) => T
) {
  let value = empty;
  let readFailed = false;
  const ready = fsp
    .readFile(filePath, 'utf8')
    .then((text) => {
      value = decode(JSON.parse(text));
    })
    .catch((error: unknown) => {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT') {
        readFailed = code !== undefined;
        logger.warn(
          'Failed to load saved data',
          path.basename(filePath),
          code ?? 'Invalid data'
        );
      }
    });
  let pending = ready;
  return {
    ready,
    get: () => value,
    /** The file exists but could not be read, so what it holds is unknown. */
    readFailed: () => readFailed,
    flush: () => pending,
    update(change: (current: T) => T) {
      const save = pending.then(async () => {
        const next = change(value);
        if (next === value) return;
        await writeFileAtomically(filePath, JSON.stringify(next));
        value = next;
      });
      pending = save.catch(() => undefined);
      return save;
    },
  };
}
