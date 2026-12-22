import type { IbtImportErrorCode } from '@irdashies/types';

/**
 * Typed error for .ibt import failures.
 *
 * The `code` lets the renderer show a specific message (bad file vs. missing
 * channels vs. no valid lap) in its own language, with `values` for the words
 * it leaves open, and keeps the raw file path out of anything user-facing
 * (R11.4). The English `message` only goes to the log.
 */
export class IbtImportError extends Error {
  readonly code: IbtImportErrorCode;
  readonly values?: Record<string, string | number>;

  constructor(
    code: IbtImportErrorCode,
    message: string,
    values?: Record<string, string | number>
  ) {
    super(message);
    this.name = 'IbtImportError';
    this.code = code;
    this.values = values;
  }
}
