import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { LanguagePreference } from '@irdashies/types';
import logger from '../logger';
import { createDebouncedAtomicWriter } from './debouncedAtomicWriter';

type Role = keyof LanguagePreference;

/**
 * A language that is not available, because its folder was removed or the file
 * was edited by hand, reads as automatic. So does a file that cannot be read.
 * The file is only written when the user changes a language: a language that
 * comes back in a later version is chosen again, and a damaged file stays as
 * it is until then.
 *
 * A file that exists but could not be read, for example while another program
 * holds it, is read again before the first save: a change to one language
 * must not overwrite the other with automatic. `onRecovered` hears what was
 * read then, merged with the user's changes, so the app can apply it.
 * `onSaveFailed` hears whether the last save worked: a failed write, or a
 * change held back because the file still cannot be read.
 */
export async function openLanguagePreference(
  filePath: string,
  isAvailable: (language: string) => boolean,
  onRecovered: (preference: LanguagePreference) => void = () => undefined,
  onSaveFailed: (failed: boolean) => void = () => undefined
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
    onSuccess: () => onSaveFailed(false),
    onError: () => {
      logger.warn('[Language] Could not save the language preference');
      onSaveFailed(true);
    },
  });

  /** Roles the user changed while the file was unread. */
  const changed = new Set<Role>();
  let recovering: Promise<void> | undefined;
  const settle = (stored: LanguagePreference) => {
    unread = false;
    const kept = { ...stored };
    for (const role of changed) kept[role] = preference[role];
    changed.clear();
    preference = kept;
    writer.schedule();
    onRecovered(preference);
  };
  const recover = () =>
    (recovering ??= read()
      .then(settle, (error: unknown) => {
        // Gone or damaged since: as at startup, there is nothing to keep.
        if (
          (error as NodeJS.ErrnoException).code === 'ENOENT' ||
          error instanceof SyntaxError
        )
          settle({ app: null, overlay: null });
        else {
          warn(
            '[Language] Not saving the language preference until it can be read',
            error
          );
          onSaveFailed(true);
        }
      })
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
      // Changes still unsaved: the file may be readable by now.
      await (unread && changed.size > 0 ? recover() : recovering);
      return writer.flush();
    },
  };
}
