import type {
  LapTraceImportErrorCode,
  LapTraceImportFailure,
} from '@irdashies/types';

/**
 * A sentence of the Lap Trace translation file, worded where it is shown:
 * the store that reports it has no language.
 */
export interface LapTraceText {
  key: string;
  values?: Record<string, string | number>;
}

const IMPORT_ERROR_KEYS = {
  unreadable: 'import.ibt.couldNotOpen',
  'bad-signature': 'import.ibt.notValid',
  'unsupported-version': 'import.ibt.unsupportedVersion',
  truncated: 'import.ibt.endedEarly',
  'missing-channels': 'import.ibt.missingChannels',
  'no-session-info': 'import.ibt.noSessionInfo',
  'no-valid-lap': 'import.ibt.noCleanLap',
  'lap-too-large': 'import.ibt.lapTooLong',
  failed: 'import.ibt.failed',
  'csv-unreadable': 'import.garage61.couldNotRead',
} satisfies Record<LapTraceImportErrorCode, string>;

/** What to tell the driver about a file the main process could not read. */
export const importFailureText = ({
  error,
  values,
}: LapTraceImportFailure): LapTraceText => ({
  key: IMPORT_ERROR_KEYS[error],
  values,
});
