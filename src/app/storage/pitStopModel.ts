import { app } from 'electron';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type {
  PitServiceRule,
  PitServiceSample,
  PitStopModelFile,
  PitTransitSample,
} from '@irdashies/types';
import logger from '../logger';
import { createDebouncedAtomicWriter } from './debouncedAtomicWriter';
import { reportStorageResult, storageErrorCode } from './storageStatus';

import {
  capTransitSamples,
  MAX_SAMPLES_PER_KEY,
} from '../../shared/pitTransitHistory';
export { capTransitSamples, MAX_SAMPLES_PER_KEY };
export const MAX_KEYS = 1000;
const MAX_FILE_BYTES = 32 * 1024 * 1024;

export interface PitStopModelPersistence {
  /** The current data. Empty until the file has loaded. */
  read(): PitStopModelFile;
  addTransit(key: string, sample: PitTransitSample): void;
  addService(key: string, sample: PitServiceSample): void;
}

export const emptyPitStopModel = (): PitStopModelFile => ({
  version: 1,
  transit: {},
  service: {},
  overrides: {},
  order: [],
});

const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const isNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);
const isPct = (value: unknown) => isNumber(value) && value >= 0 && value <= 1;

const hasContext = (value: Record<string, unknown>) =>
  isNumber(value.at) &&
  typeof value.build === 'string' &&
  (value.raceKind === undefined ||
    value.raceKind === 'ai' ||
    value.raceKind === 'hosted' ||
    value.raceKind === 'other' ||
    value.raceKind === 'official') &&
  isNumber(value.seriesId) &&
  isNumber(value.trackId) &&
  isNumber(value.carId) &&
  isNumber(value.carClassId) &&
  typeof value.ruleSet === 'string';

const validObservation = (o: unknown) =>
  isObject(o) &&
  isNumber(o.subSessionId) &&
  Number.isSafeInteger(o.subSessionId) &&
  o.subSessionId > 0 &&
  isNumber(o.sessionNum) &&
  Number.isSafeInteger(o.sessionNum) &&
  o.sessionNum >= 0 &&
  isNumber(o.carIdx) &&
  Number.isSafeInteger(o.carIdx) &&
  o.carIdx >= 0 &&
  o.carIdx < 64 &&
  isNumber(o.lap) &&
  Number.isSafeInteger(o.lap) &&
  o.lap >= 1 &&
  [
    o.classBefore,
    o.classAfter,
    o.predictedClass,
    o.aheadGapError,
    o.behindGapError,
  ].every((v) => v === undefined || isNumber(v)) &&
  [o.aheadCorrect, o.behindCorrect].every(
    (v) => v === undefined || typeof v === 'boolean'
  );

export const isTransitSample = (value: unknown): value is PitTransitSample =>
  isObject(value) &&
  hasContext(value) &&
  (value.source === 'player' || value.source === 'opponent') &&
  (value.observation === undefined ||
    (value.source === 'opponent' &&
      value.raceKind === 'official' &&
      validObservation(value.observation))) &&
  [value.approachSeconds, value.mergeSeconds].every(
    (t) => t === undefined || (isNumber(t) && Math.abs(t) <= 15)
  ) &&
  isNumber(value.pitSpeedLimitKph) &&
  isPct(value.entryPct) &&
  isPct(value.exitPct) &&
  isNumber(value.windowSeconds) &&
  isNumber(value.stationarySeconds) &&
  (value.referenceSeconds === null || isNumber(value.referenceSeconds)) &&
  isPct(value.windowStartPct) &&
  isPct(value.windowEndPct);

export const isServiceSample = (value: unknown): value is PitServiceSample =>
  isObject(value) &&
  hasContext(value) &&
  (value.sessionType === undefined || typeof value.sessionType === 'string') &&
  isNumber(value.serviceSeconds) &&
  (value.stationarySeconds === undefined ||
    isNumber(value.stationarySeconds)) &&
  isNumber(value.fuelAddedLitres) &&
  (value.fuelSeconds === null || isNumber(value.fuelSeconds)) &&
  isNumber(value.tankLitres) &&
  isNumber(value.tankPct) &&
  isNumber(value.tyresChanged) &&
  isNumber(value.repairSeconds) &&
  (value.optionalRepairSeconds === undefined ||
    isNumber(value.optionalRepairSeconds)) &&
  typeof value.fastRepair === 'boolean' &&
  typeof value.tearOff === 'boolean';

const isOverride = (value: unknown): value is Partial<PitServiceRule> => {
  if (!isObject(value)) return false;
  const allowed = new Set([
    'fuelLitresPerSecond',
    'fourTyreSeconds',
    'sequencing',
    'overheadSeconds',
  ]);
  if (Object.keys(value).some((key) => !allowed.has(key))) return false;
  return (
    (value.fuelLitresPerSecond === undefined ||
      (isNumber(value.fuelLitresPerSecond) && value.fuelLitresPerSecond > 0)) &&
    (value.fourTyreSeconds === undefined ||
      (isNumber(value.fourTyreSeconds) && value.fourTyreSeconds >= 0)) &&
    (value.overheadSeconds === undefined ||
      (isNumber(value.overheadSeconds) && value.overheadSeconds >= 0)) &&
    (value.sequencing === undefined ||
      value.sequencing === 'fuelThenTyres' ||
      value.sequencing === 'simultaneous')
  );
};

const orderKey = (kind: 'transit' | 'service', key: string) => `${kind}|${key}`;

const capServiceSamples = <T>(samples: readonly T[]): T[] =>
  samples.slice(-MAX_SAMPLES_PER_KEY);

export interface ParseResult {
  data: PitStopModelFile;
  /** False when the file holds something we must not overwrite. */
  writable: boolean;
  droppedSamples: number;
}

/**
 * Invalid samples are dropped, since the app wrote them. Invalid overrides
 * were typed by a person, so they make the file read-only instead of being
 * lost on the next save.
 */
export const parsePitStopModel = (raw: unknown): ParseResult => {
  const data = emptyPitStopModel();
  if (!isObject(raw) || raw.version !== 1) {
    return { data, writable: false, droppedSamples: 0 };
  }
  let droppedSamples = 0;
  let writable = true;

  const readSamples = <T>(
    source: unknown,
    guard: (value: unknown) => value is T,
    cap: (samples: readonly T[]) => T[],
    target: Record<string, T[]>
  ) => {
    if (!isObject(source)) return;
    for (const [key, samples] of Object.entries(source)) {
      if (!Array.isArray(samples)) {
        droppedSamples++;
        continue;
      }
      const valid = cap(samples.filter(guard));
      droppedSamples += samples.length - valid.length;
      if (valid.length > 0) target[key] = valid;
    }
  };
  readSamples(raw.transit, isTransitSample, capTransitSamples, data.transit);
  readSamples(raw.service, isServiceSample, capServiceSamples, data.service);

  if (raw.overrides !== undefined) {
    if (!isObject(raw.overrides)) writable = false;
    else {
      for (const [key, override] of Object.entries(raw.overrides)) {
        if (isOverride(override)) data.overrides[key] = override;
        else writable = false;
      }
    }
  }

  const known = new Set([
    ...Object.keys(data.transit).map((key) => orderKey('transit', key)),
    ...Object.keys(data.service).map((key) => orderKey('service', key)),
  ]);
  const listed = Array.isArray(raw.order)
    ? raw.order.filter(
        (key): key is string => typeof key === 'string' && known.has(key)
      )
    : [];
  const seen = new Set<string>();
  const order: string[] = [];
  for (let i = listed.length - 1; i >= 0; i--) {
    if (seen.has(listed[i])) continue;
    seen.add(listed[i]);
    order.unshift(listed[i]);
  }
  const ordered = new Set(order);
  for (const key of known) if (!ordered.has(key)) order.unshift(key);
  data.order = order;
  prune(data, MAX_KEYS, true);

  return { data, writable, droppedSamples };
};

const prune = (data: PitStopModelFile, maxKeys = MAX_KEYS, loading = false) => {
  // Only the 48 most recently touched car/track groups keep the extra
  // race history. Older groups shrink back to the original model limit.
  const expired = data.order.length - 49;
  for (let i = expired; i >= 0 && (loading || i === expired); i--) {
    const id = data.order[i];
    if (!id.startsWith('transit|')) continue;
    const key = id.slice('transit|'.length);
    const samples = data.transit[key];
    if (
      samples &&
      samples.length > MAX_SAMPLES_PER_KEY &&
      samples.some((s) => s.observation)
    )
      data.transit[key] = capTransitSamples(samples, false);
  }
  if (data.order.length <= maxKeys) return;
  data.order = data.order.slice(data.order.length - maxKeys);
  const kept = new Set(data.order);
  const keep = <T>(kind: string, entries: Record<string, T>) =>
    Object.fromEntries(
      Object.entries(entries).filter(([key]) =>
        kept.has(orderKey(kind as 'transit' | 'service', key))
      )
    );
  data.transit = keep('transit', data.transit);
  data.service = keep('service', data.service);
};

export class PitStopModelStore implements PitStopModelPersistence {
  private data = emptyPitStopModel();
  private writable = false;
  private loading: Promise<void> | null = null;
  private readonly writer: ReturnType<typeof createDebouncedAtomicWriter>;

  constructor(
    private readonly filePath: string,
    private readonly maxFileBytes = MAX_FILE_BYTES
  ) {
    this.writer = createDebouncedAtomicWriter({
      filePath,
      serialize: () => this.serialize(),
      onSuccess: () => reportStorageResult('pitStopModel'),
      onError: (error) => {
        logger.error(
          'Failed to write pitStopModel.json:',
          storageErrorCode(error)
        );
        reportStorageResult('pitStopModel', error);
      },
    });
  }

  private serialize(): string {
    const data = { ...this.data };
    let payload = JSON.stringify(data, null, 2);
    while (Buffer.byteLength(payload, 'utf8') > this.maxFileBytes) {
      const keys = data.order.length;
      if (keys === 0) {
        throw Object.assign(
          new Error('pitStopModel.json overrides exceed the size limit'),
          { code: 'EFBIG' }
        );
      }
      prune(data, keys - Math.ceil(keys / 10));
      logger.warn(
        `pitStopModel.json is near its size limit; kept the ${data.order.length} most recent keys`
      );
      payload = JSON.stringify(data, null, 2);
    }
    return payload;
  }

  load(): Promise<void> {
    this.loading ??= this.readFile().finally(() => {
      if (!this.writable) this.loading = null;
    });
    return this.loading;
  }

  // An unreadable file is not evidence that the previous upload is empty.
  async readForSharing(): Promise<PitStopModelFile> {
    await this.load();
    if (!this.writable) throw Error('Pit stop model unavailable');
    return this.read();
  }

  private async readFile(): Promise<void> {
    try {
      const stat = await fsp.stat(this.filePath);
      if (stat.size > this.maxFileBytes) {
        logger.warn('pitStopModel.json is too large; learning is paused');
        return;
      }
      const raw = JSON.parse(await fsp.readFile(this.filePath, 'utf8'));
      const parsed = parsePitStopModel(raw);
      this.data = parsed.data;
      this.writable =
        parsed.writable && isObject(raw.transit) && isObject(raw.service);
      if (!this.writable)
        logger.warn(
          'pitStopModel.json has an invalid structure, overrides or version; learning is paused until it is fixed'
        );
      if (parsed.droppedSamples > 0)
        logger.warn(
          `pitStopModel.json: dropped ${parsed.droppedSamples} invalid samples`
        );
    } catch (error) {
      if (storageErrorCode(error) === 'ENOENT') {
        this.data = emptyPitStopModel();
        this.writable = true;
        return;
      }
      logger.warn(
        'Failed to read pitStopModel.json; learning is paused:',
        error instanceof SyntaxError ? 'Invalid JSON' : storageErrorCode(error)
      );
    }
  }

  read(): PitStopModelFile {
    return this.data;
  }

  addTransit(key: string, sample: PitTransitSample): void {
    this.add('transit', key, sample, this.data.transit, capTransitSamples);
  }

  addService(key: string, sample: PitServiceSample): void {
    this.add('service', key, sample, this.data.service, capServiceSamples);
  }

  private add<T>(
    kind: 'transit' | 'service',
    key: string,
    sample: T,
    target: Record<string, T[]>,
    cap: (samples: readonly T[]) => T[]
  ) {
    if (!this.writable) return;
    target[key] = cap([...(target[key] ?? []), sample]);
    const marker = orderKey(kind, key);
    this.data.order = [...this.data.order.filter((k) => k !== marker), marker];
    prune(this.data);
    this.writer.schedule();
  }

  flush(): Promise<void> {
    return this.writer.flush();
  }
}

let store: PitStopModelStore | null = null;

export const getPitStopModelStore = (): PitStopModelStore => {
  store ??= new PitStopModelStore(
    path.join(app.getPath('userData'), 'pitStopModel.json')
  );
  return store;
};

export const loadPitStopModel = () => getPitStopModelStore().load();
export const flushPitStopModelOnShutdown = () =>
  store ? store.flush() : Promise.resolve();
