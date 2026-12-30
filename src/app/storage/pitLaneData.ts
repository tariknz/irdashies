import { app } from 'electron';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { SavedPitLaneData } from '@irdashies/types';
import logger from '../logger';

const MAX_CALIBRATION_TRACKS = 10000;

const parseCalibration = (text: string): unknown =>
  JSON.parse(text.replace(/^\uFEFF/, ''));

const safeReadError = (error: unknown): unknown =>
  error instanceof SyntaxError
    ? 'Invalid JSON'
    : error && typeof error === 'object' && 'code' in error
      ? error.code
      : 'Invalid data';

const isPct = (value: unknown): value is number | null =>
  value === null ||
  (typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= 1);

const markers = [
  ['pitEntryPct', 'pitEntrySource'],
  ['pitExitPct', 'pitExitSource'],
  ['pitRoadEntryPct', 'pitRoadEntrySource'],
  ['pitRoadExitPct', 'pitRoadExitSource'],
] as const;
const fields = new Set<string>(markers.flat());

type Rejection = 'trackId' | 'shape' | 'unknownField' | 'marker';

function invalidRecord(trackId: string, value: unknown): Rejection | undefined {
  if (!/^[1-9]\d{0,9}$/.test(trackId)) return 'trackId';
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    !Object.hasOwn(value, 'pitEntryPct') ||
    !Object.hasOwn(value, 'pitExitPct')
  )
    return 'shape';
  const record = value as Record<string, unknown>;
  if (Object.keys(record).some((key) => !fields.has(key)))
    return 'unknownField';
  for (const [pct, source] of markers) {
    if (
      (Object.hasOwn(record, pct) && !isPct(record[pct])) ||
      (record[source] !== undefined &&
        record[source] !== 'manual' &&
        record[source] !== 'confirmed')
    )
      return 'marker';
  }
}

const isTrackData = (
  trackId: string,
  value: unknown
): value is SavedPitLaneData => invalidRecord(trackId, value) === undefined;

interface LoadedPitLaneData {
  data: Map<string, SavedPitLaneData>;
  writable: boolean;
  damagedFile?: Buffer;
  recoveryBaseline?: Buffer;
}

function clearEmptySources(data: SavedPitLaneData): boolean {
  let changed = false;
  for (const [pct, source] of markers) {
    if (data[pct] == null && data[source]) {
      Reflect.deleteProperty(data, source);
      changed = true;
    }
  }
  return changed;
}

/** Shared cache prevents concurrent read/modify/write calls losing other tracks. */
export class PitLaneDataStore {
  private loading?: Promise<LoadedPitLaneData>;
  private recovering?: Promise<LoadedPitLaneData>;
  private timer?: ReturnType<typeof setTimeout>;
  private writing: Promise<void> = Promise.resolve();
  private reloading?: Promise<void>;
  private dirty = false;
  private editing = false;
  private readonly incompleteReadTracks = new Set<string>();
  private readonly listeners = new Set<(trackId: string) => void>();

  constructor(private readonly filePath: string) {}

  onChange(listener: (trackId: string) => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify(trackId: string) {
    for (const listener of this.listeners) listener(trackId);
  }

  private load(): Promise<LoadedPitLaneData> {
    if (this.loading) return this.loading;
    const loading = (async (): Promise<LoadedPitLaneData> => {
      const data = new Map<string, SavedPitLaneData>();
      let bytes: Buffer | undefined;
      try {
        bytes = await fsp.readFile(this.filePath);
        const parsed: unknown = parseCalibration(bytes.toString('utf8'));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new TypeError('Invalid pit lane data');
        }
        const entries = Object.entries(parsed);
        let writable = entries.length <= MAX_CALIBRATION_TRACKS;
        const rejected = { trackId: 0, shape: 0, unknownField: 0, marker: 0 };
        for (const [key, value] of entries) {
          if (isTrackData(key, value)) {
            clearEmptySources(value);
            data.set(key, value);
          } else {
            writable = false;
            const reason = invalidRecord(key, value);
            if (reason) rejected[reason]++;
          }
        }
        if (!writable) {
          const oversized = entries.length > MAX_CALIBRATION_TRACKS;
          logger.warn('Invalid records in pitLaneData.json', {
            oversized,
            rejected,
          });
          if (!oversized) return { data, writable, damagedFile: bytes };
        }
        return { data, writable };
      } catch (error) {
        if (
          error &&
          typeof error === 'object' &&
          'code' in error &&
          error.code === 'ENOENT'
        )
          return { data, writable: true };
        logger.warn(
          'Failed to read pitLaneData.json; using empty data',
          safeReadError(error)
        );
        if (error instanceof SyntaxError && bytes)
          return { data, writable: false, damagedFile: bytes };
      }
      return { data, writable: false };
    })();
    this.loading = loading;
    // Retry incomplete reads on the next access. Only confirmed learning
    // can promote a backed-up, validated subset to writable storage.
    void loading.then((result) => {
      if (!result.writable) {
        // A renderer may have displayed valid entries from this incomplete
        // file. A later repair/reload must invalidate those old revisions too.
        for (const trackId of result.data.keys()) {
          if (this.incompleteReadTracks.size >= MAX_CALIBRATION_TRACKS) break;
          this.incompleteReadTracks.add(trackId);
        }
        if (this.loading === loading) this.loading = undefined;
      }
    });
    return loading;
  }

  async get(trackId: string): Promise<SavedPitLaneData | null> {
    return (await this.load()).data.get(trackId) ?? null;
  }

  // Only confirmed learning can repair a damaged initial file. External edits,
  // failed reads, oversized files and legacy client updates stay protected.
  private async recover(loaded: LoadedPitLaneData, bytes: Buffer) {
    const backup = this.filePath + '.' + randomUUID() + '.bak';
    await fsp.writeFile(backup, bytes, { flag: 'wx' });
    const current = await fsp.readFile(this.filePath);
    if (this.editing || !current.equals(bytes)) return loaded;
    const repaired = {
      data: loaded.data,
      writable: true,
      recoveryBaseline: bytes,
    };
    this.loading = Promise.resolve(repaired);
    logger.warn(
      'Backed up damaged pitLaneData.json before recovering valid tracks',
      {
        recovered: loaded.data.size,
      }
    );
    return repaired;
  }

  async update(
    trackId: string,
    update: Partial<SavedPitLaneData>
  ): Promise<boolean> {
    if (this.editing) return false;
    let loaded = await this.load();
    if (this.editing) return false;
    if (
      loaded.damagedFile &&
      markers.some(
        ([pct, source]) => update[source] === 'confirmed' && update[pct] != null
      )
    ) {
      this.recovering ??= this.recover(loaded, loaded.damagedFile).finally(
        () => {
          this.recovering = undefined;
        }
      );
      loaded = await this.recovering;
    }
    if (this.editing) return false;
    const { data, writable } = loaded;
    if (!writable)
      throw new Error(
        'Calibration file could not be read safely. Open or repair it before changing calibration.'
      );
    // Generous bound for the track catalogue; never evict existing calibration.
    if (!data.has(trackId) && data.size >= MAX_CALIBRATION_TRACKS)
      throw new Error('Pit lane calibration storage is full');
    const existing = data.get(trackId);
    // Old renderer clients may still send single, unconfirmed observations.
    if (
      markers.some(
        ([pct, source]) =>
          update[pct] !== undefined &&
          existing?.[source] &&
          (existing[source] === 'manual' || !update[source])
      )
    )
      return false;
    const next = {
      ...(existing ?? { pitEntryPct: null, pitExitPct: null }),
      ...update,
    };
    if (!isTrackData(trackId, next)) return false;
    data.set(trackId, next);
    this.dirty = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.flush().catch((error) =>
        logger.error('Failed to write pitLaneData.json', safeReadError(error))
      );
    }, 250);
    this.notify(trackId);
    return true;
  }

  async clear(trackId: string): Promise<void> {
    if (this.editing)
      throw new Error(
        'Reload the calibration file before resetting while editing.'
      );
    const { data, writable } = await this.load();
    if (this.editing)
      throw new Error(
        'Reload the calibration file before resetting while editing.'
      );
    if (!writable)
      throw new Error(
        'Calibration file could not be read safely. Open or repair it before changing calibration.'
      );
    const existing = data.get(trackId);
    data.delete(trackId);
    this.dirty = true;
    try {
      // Queue behind old writes; a reset only completes once disk is cleared.
      await this.flush();
    } catch (error) {
      if (existing) data.set(trackId, existing);
      throw error;
    }
    this.notify(trackId);
  }

  async flush(): Promise<void> {
    if (this.editing) {
      await this.writing;
      return;
    }
    await this.flushWrites();
  }

  private async write(
    data: Map<string, SavedPitLaneData>,
    recovery?: LoadedPitLaneData
  ) {
    const temporaryPath = this.filePath + '.tmp';
    await fsp.writeFile(
      temporaryPath,
      JSON.stringify(Object.fromEntries(data), null, 2)
    );
    if (recovery?.recoveryBaseline) {
      try {
        const current = await fsp.readFile(this.filePath);
        if (!current.equals(recovery.recoveryBaseline)) {
          recovery.writable = false;
          this.loading = undefined;
          throw new Error('Calibration changed during recovery');
        }
      } catch (error) {
        await fsp.unlink(temporaryPath).catch(() => undefined);
        throw error;
      }
    }
    await fsp.rename(temporaryPath, this.filePath);
    if (recovery) delete recovery.recoveryBaseline;
  }

  private async flushWrites(): Promise<void> {
    while (this.reloading) await this.reloading;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    if (!this.loading) return;
    if (!this.dirty) {
      await this.writing;
      return;
    }
    this.dirty = false;
    const loading = this.loading;
    const write = this.writing
      .catch(() => undefined)
      .then(async () => {
        const loaded = await loading;
        if (!loaded.writable)
          throw new Error('Calibration file could not be read safely.');
        await this.write(loaded.data, loaded);
      });
    this.writing = write;
    try {
      await write;
    } catch (error) {
      if (this.loading === loading) this.dirty = true;
      else if (this.writing === write) this.writing = Promise.resolve();
      throw error;
    }
  }

  /** Create only if missing; opening an existing file must preserve saved edits. */
  async prepareFile(): Promise<string> {
    const wasEditing = this.editing;
    // Stop new learning before draining old writes. The editor is launched
    // only after every pending atomic rename has completed.
    this.editing = true;
    try {
      if (!wasEditing) {
        await this.flushWrites();
        // Capture the pre-edit values even if no overlay requested this layout.
        await this.load();
      }
      try {
        await fsp.access(this.filePath);
      } catch (error) {
        if (
          !error ||
          typeof error !== 'object' ||
          !('code' in error) ||
          error.code !== 'ENOENT'
        )
          throw error;
        await fsp.writeFile(this.filePath, '{}\n', { flag: 'wx' });
      }
    } catch (error) {
      this.editing = wasEditing;
      throw error;
    }
    return this.filePath;
  }

  isEditing(): boolean {
    return this.editing;
  }
  resumeLearning(): void {
    this.editing = false;
  }

  /** Reload is deliberately strict: invalid external edits never replace good data. */
  reload(): Promise<
    readonly { trackId: string; data: SavedPitLaneData | null }[]
  > {
    const result = this.writing
      .catch(() => undefined)
      .then(() => this.reloadFromDisk());
    // Include validation and the optional tagged write in the same barrier.
    // A failed reload still lets shutdown retry guarded recovery data.
    const barrier = result.then(
      () => undefined,
      () => undefined
    );
    this.writing = this.reloading = barrier;
    void barrier.then(() => {
      if (this.reloading === barrier) this.reloading = undefined;
    });
    return result;
  }

  private async reloadFromDisk() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    // External edits take precedence over a debounced save. An already-started
    // atomic write must finish before we read; no queued old save follows it.
    const loaded = await this.load();
    // Recovery writes recheck the original bytes before replacement. Preserve
    // them through a failed reload, without retrying unguarded stale edits.
    if (!loaded.recoveryBaseline) this.dirty = false;
    const previous = loaded.data;
    const parsed: unknown = parseCalibration(
      await fsp.readFile(this.filePath, 'utf8')
    );
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
      throw new Error('Calibration must be a JSON object keyed by track ID.');
    const entries = Object.entries(parsed);
    if (entries.length > MAX_CALIBRATION_TRACKS)
      throw new Error('Too many tracks in calibration file.');
    const next = new Map<string, SavedPitLaneData>();
    let tagged = false;
    for (const [trackId, value] of entries) {
      if (!isTrackData(trackId, value)) {
        throw new Error(
          'Use pitEntryPct and pitExitPct from 0 to 1 or null, with optional manual or confirmed sources.'
        );
      }
      const before = previous.get(trackId);
      if (clearEmptySources(value)) tagged = true;
      // A user may edit one position without overriding the opposite line.
      for (const [pct, source] of markers) {
        if (
          value[pct] != null &&
          value[pct] !== before?.[pct] &&
          value[source] !== 'manual'
        ) {
          value[source] = 'manual';
          tagged = true;
        }
      }
      next.set(trackId, value);
    }
    const changes: { trackId: string; data: SavedPitLaneData | null }[] = [];
    for (const trackId of new Set([...previous.keys(), ...next.keys()])) {
      const before = previous.get(trackId);
      const after = next.get(trackId);
      if (
        this.incompleteReadTracks.has(trackId) ||
        markers.some(
          ([pct, source]) =>
            before?.[pct] !== after?.[pct] ||
            before?.[source] !== after?.[source]
        )
      ) {
        changes.push({ trackId, data: after ?? null });
      }
    }
    // Include deleted records that a retried read no longer contains.
    for (const trackId of this.incompleteReadTracks) {
      if (!changes.some((change) => change.trackId === trackId))
        changes.push({ trackId, data: next.get(trackId) ?? null });
    }
    // Commit tags atomically only after validating the whole file.
    if (tagged) await this.write(next);
    this.dirty = false;
    this.incompleteReadTracks.clear();
    this.loading = Promise.resolve({ data: next, writable: true });
    this.editing = false;
    for (const { trackId } of changes) this.notify(trackId);
    return changes;
  }
}

const store = new PitLaneDataStore(
  path.join(app.getPath('userData'), 'pitLaneData.json')
);
export const getPitLaneDataForTrack = (trackId: string) => store.get(trackId);
export const onPitLaneChange = (listener: (trackId: string) => void) =>
  store.onChange(listener);
export const updatePitLaneDataForTrack = (
  trackId: string,
  data: Partial<SavedPitLaneData>
) => store.update(trackId, data);
export const clearPitLaneDataForTrack = (trackId: string) =>
  store.clear(trackId);
export const flushPitLaneDataOnShutdown = () => store.flush();
export const preparePitLaneDataFile = () => store.prepareFile();
export const reloadPitLaneDataFile = () => store.reload();
export const isPitLaneDataEditing = () => store.isEditing();
export const resumePitLaneDataLearning = () => store.resumeLearning();
