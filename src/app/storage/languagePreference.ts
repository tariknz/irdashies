import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { LanguagePreference } from '@irdashies/types';
import logger from '../logger';
import { createDebouncedAtomicWriter } from './debouncedAtomicWriter';

/**
 * A language that is not available, because its folder was removed or the file
 * was edited by hand, reads as automatic. So does a file that cannot be read.
 */
export async function openLanguagePreference(
  filePath: string,
  isAvailable: (language: string) => boolean
) {
  let preference: LanguagePreference = { app: null, overlay: null };
  const fileName = path.basename(filePath);
  try {
    const stored = JSON.parse(await readFile(filePath, 'utf8')) as Partial<
      Record<keyof LanguagePreference, unknown>
    > | null;
    const choice = (value: unknown) =>
      typeof value === 'string' && isAvailable(value) ? value : null;
    preference = {
      app: choice(stored?.app),
      overlay: choice(stored?.overlay),
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      const detail =
        error instanceof SyntaxError
          ? 'Invalid JSON'
          : error instanceof Error
            ? error.message.replaceAll(filePath, fileName)
            : 'Unknown read error';
      logger.warn(
        '[Language] Could not read the language preference',
        fileName,
        detail
      );
    }
  }

  const writer = createDebouncedAtomicWriter({
    filePath,
    serialize: () => JSON.stringify(preference),
    onSuccess: () => undefined,
    onError: () =>
      logger.warn('[Language] Could not save the language preference'),
  });

  return {
    get value(): LanguagePreference {
      return preference;
    },
    save(next: LanguagePreference) {
      preference = next;
      writer.schedule();
    },
    flush: writer.flush,
  };
}
