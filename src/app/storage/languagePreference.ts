import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { LanguagePreference } from '@irdashies/types';
import logger from '../logger';
import { createDebouncedAtomicWriter } from './debouncedAtomicWriter';

type Role = keyof LanguagePreference;

/**
 * A language that is not available, because its folder was removed or the file
 * was edited by hand, reads as automatic. So does a file that cannot be read.
 *
 * A file that exists but could not be read, for example while another program
 * holds it, is read again before the first save: a change to one language
 * must not overwrite the other with automatic.
 */
export async function openLanguagePreference(
  filePath: string,
  isAvailable: (language: string) => boolean
) {
  const fileName = path.basename(filePath);
  const choice = (value: unknown) =>
    typeof value === 'string' && isAvailable(value) ? value : null;
  const read = async (): Promise<LanguagePreference> => {
    const stored = JSON.parse(await readFile(filePath, 'utf8')) as Partial<
      Record<Role, unknown>
    > | null;
    return { app: choice(stored?.app), overlay: choice(stored?.overlay) };
  };
  const warn = (message: string, error: unknown) =>
    logger.warn(
      message,
      fileName,
      error instanceof SyntaxError
        ? 'Invalid JSON'
        : error instanceof Error
          ? error.message.replaceAll(filePath, fileName)
          : 'Unknown read error'
    );

  let preference: LanguagePreference = { app: null, overlay: null };
  /** The file exists, but what it holds is not known yet. */
  let unread = false;
  try {
    preference = await read();
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== 'ENOENT') {
      unread = !(error instanceof SyntaxError);
      warn('[Language] Could not read the language preference', error);
    }
  }

  const writer = createDebouncedAtomicWriter({
    filePath,
    serialize: () => JSON.stringify(preference),
    onSuccess: () => undefined,
    onError: () =>
      logger.warn('[Language] Could not save the language preference'),
  });

  /** Roles the user changed while the file was unread. */
  const changed = new Set<Role>();
  let recovering: Promise<void> | undefined;
  const recover = () =>
    (recovering ??= read()
      .then(
        (stored) => {
          unread = false;
          const kept = { ...stored };
          for (const role of changed) kept[role] = preference[role];
          preference = kept;
          writer.schedule();
        },
        (error: unknown) =>
          warn(
            '[Language] Not saving the language preference until it can be read',
            error
          )
      )
      .finally(() => {
        recovering = undefined;
      }));

  return {
    get value(): LanguagePreference {
      return preference;
    },
    /** `roles` are the languages the user chose; the others are kept. */
    save(
      next: LanguagePreference,
      roles: readonly Role[] = ['app', 'overlay']
    ) {
      preference = next;
      if (!unread) {
        writer.schedule();
        return;
      }
      for (const role of roles) changed.add(role);
      void recover();
    },
    flush: async () => {
      await recovering;
      return writer.flush();
    },
  };
}
