import { importedLapSlots } from './importedLapSlots';
import type { LapTraceText } from './lapTraceText';
import type { IbtImportResult, LapTraceRecord } from '@irdashies/types';
import { LAP_TRACE_SCHEMA_VERSION } from '@irdashies/types';
import {
  SampleBuffer,
  normalisePct,
} from '@irdashies/shared/lapTrace/lapSamples';

export type IbtLapResult =
  { ok: true; record: LapTraceRecord } | { ok: false; error: LapTraceText };

/**
 * Converts the fastest-lap samples returned by the main-process .ibt parser
 * into a LapTraceRecord.
 *
 * One sample per .ibt row, through the same SampleBuffer as the live recorder
 * and the Garage 61 path, so an imported .ibt lap is indistinguishable from
 * any other reference to downstream consumers. Unlike the CSV path, track
 * length, lap time and per-sample time all come from the file itself, so
 * there is no GPS-derived guessing here.
 */
export function ibtSamplesToLapTrace(
  result: IbtImportResult,
  importedAt: number = Date.now()
): IbtLapResult {
  const { samples, trackLengthM } = result;
  const n = samples.pct.length;

  const buffer = new SampleBuffer(n);
  for (let i = 0; i < n; i++) {
    const pushed = buffer.push(
      normalisePct(samples.pct[i]) * trackLengthM,
      samples.timeSec[i],
      samples.throttle[i],
      samples.brake[i],
      samples.speed[i],
      samples.gear[i],
      samples.absActive[i] ? 1 : 0
    );
    if (pushed === 'full') {
      return { ok: false, error: { key: 'import.ibt.tooManySamples' } };
    }
  }
  if (buffer.length < 2) {
    return { ok: false, error: { key: 'import.ibt.noSamples' } };
  }

  const label = buildLabel(result);
  const record: LapTraceRecord = {
    schemaVersion: LAP_TRACE_SCHEMA_VERSION,
    source: {
      kind: 'manual',
      label,
      ref: result.fileName,
      importedAt,
      driver: result.driverName,
      car: result.carScreenName,
      track: result.trackDisplayName,
    },
    trackId: importedLapSlots.manual.trackId,
    // Blank rather than the file's own layout: the record is not keyed to a
    // layout any more, and a real name here would make the load-time guard
    // reject it everywhere but the circuit it came from. The layout still
    // reaches the widget through `source.track`.
    trackConfigName: '',
    carPath: importedLapSlots.manual.carPath,
    trackLengthM,
    lapTimeSec: result.lapTimeSec,
    samples: buffer.toRecordSamples(),
    recordedAt: importedAt,
  };

  return { ok: true, record };
}

function buildLabel(result: IbtImportResult): string {
  const parts = [
    result.driverName,
    result.carScreenName,
    result.trackDisplayName,
  ].filter((p): p is string => !!p);
  return parts.length > 0 ? parts.join(' - ') : result.fileName;
}
