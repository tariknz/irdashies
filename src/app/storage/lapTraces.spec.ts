import { describe, it, expect, beforeEach, vi } from 'vitest';
import path from 'node:path';

const mockLoggerInfo = vi.hoisted(() => vi.fn());
const mockLoggerWarn = vi.hoisted(() => vi.fn());
const mockLoggerError = vi.hoisted(() => vi.fn());

vi.mock('../logger', () => ({
  default: {
    info: mockLoggerInfo,
    warn: mockLoggerWarn,
    error: mockLoggerError,
    debug: vi.fn(),
  },
}));

vi.mock('electron', () => ({
  app: { getPath: vi.fn(() => '/mock/user/data') },
}));

/** An in-memory file system: path -> contents and write order. */
const disk = vi.hoisted(() => ({
  files: new Map<string, { data: string; mtimeMs: number }>(),
  clock: 0,
}));

const enoent = (file: string) =>
  Object.assign(new Error(`ENOENT: ${file}`), { code: 'ENOENT' });

const fs = vi.hoisted(() => ({
  readFile: vi.fn(),
  writeFile: vi.fn(),
  rename: vi.fn(),
  unlink: vi.fn(),
  mkdir: vi.fn(),
  readdir: vi.fn(),
  stat: vi.fn(),
  access: vi.fn(),
  utimes: vi.fn(),
}));

vi.mock('node:fs/promises', () => ({ default: fs, ...fs }));

import {
  getLapTrace,
  saveLapTrace,
  clearLapTrace,
  flushLapTracesOnShutdown,
  __awaitPendingLapTraceWrite,
  __lapTraceFileName,
  __resetLapTracesForTests,
  LapTraceReadError,
} from './lapTraces';
import type { LapTraceRecord } from '@irdashies/types';

const DATA = '/mock/user/data';
const DIR = path.join(DATA, 'laptrace');
const LEGACY = path.join(DATA, 'lapTraces.json');
const fileOf = (trackId: number, carPath: string, kind: 'best' | 'manual') =>
  path.join(DIR, __lapTraceFileName(trackId, carPath, kind));

const makeRecord = (
  overrides: Partial<LapTraceRecord> = {}
): LapTraceRecord => ({
  schemaVersion: 2,
  source: { kind: 'best', label: 'Personal Best', importedAt: 1000 },
  trackId: 1,
  trackConfigName: 'Grand Prix',
  carPath: 'car1',
  trackLengthM: 20,
  lapTimeSec: 90.123,
  samples: {
    length: 4,
    distanceM: Float32Array.from([0, 5.25, 10.5, 15.75]),
    timeSec: Float32Array.from([0, 0.1234, 0.2468, 0.3702]),
    throttle: Float32Array.from([0.34, 1, 0, 0.5]),
    brake: Float32Array.from([0, 0, 1, 0.25]),
    speed: Float32Array.from([40.55, 60, 20, 30]),
    gear: Float32Array.from([3, 4, 2, 3]),
    absActive: Float32Array.from([0, 0, 1, 0]),
  },
  recordedAt: 1000,
  ...overrides,
});

/** The legacy single file, as the previous build wrote it. */
const legacyText = (records: Record<string, unknown>) =>
  JSON.stringify(records, (_key, value: unknown) =>
    value instanceof Float32Array ? Array.from(value) : value
  );

const lapFiles = () =>
  [...disk.files.keys()].filter(
    (file) => path.dirname(file) === DIR && file.endsWith('.json')
  );

const writesTo = (file: string) =>
  fs.writeFile.mock.calls.filter(([target]) => target === `${file}.tmp`);

beforeEach(() => {
  __resetLapTracesForTests();
  disk.files.clear();
  disk.clock = 0;
  for (const mock of Object.values(fs)) mock.mockReset();
  mockLoggerInfo.mockReset();
  mockLoggerWarn.mockReset();
  mockLoggerError.mockReset();

  fs.readFile.mockImplementation(async (file: string) => {
    const entry = disk.files.get(file);
    if (!entry) throw enoent(file);
    return entry.data;
  });
  fs.writeFile.mockImplementation(async (file: string, data: string) => {
    disk.files.set(file, { data, mtimeMs: ++disk.clock });
  });
  fs.rename.mockImplementation(async (from: string, to: string) => {
    const entry = disk.files.get(from);
    if (!entry) throw enoent(from);
    disk.files.delete(from);
    disk.files.set(to, entry);
  });
  fs.unlink.mockImplementation(async (file: string) => {
    if (!disk.files.delete(file)) throw enoent(file);
  });
  fs.mkdir.mockResolvedValue(undefined);
  fs.readdir.mockImplementation(async (dir: string) =>
    [...disk.files.keys()]
      .filter((file) => path.dirname(file) === dir)
      .map((file) => path.basename(file))
  );
  fs.stat.mockImplementation(async (file: string) => {
    const entry = disk.files.get(file);
    if (!entry) throw enoent(file);
    return { mtimeMs: entry.mtimeMs };
  });
  fs.access.mockImplementation(async (file: string) => {
    if (!disk.files.has(file)) throw enoent(file);
  });
  fs.utimes.mockImplementation(async (file: string, _at: Date, mtime: Date) => {
    const entry = disk.files.get(file);
    if (!entry) throw enoent(file);
    entry.mtimeMs = mtime.getTime();
  });
});

describe('lapTraces storage', () => {
  it('keeps each lap in its own file in the laptrace folder', async () => {
    await saveLapTrace(1, 'car1', 'best', makeRecord());
    await saveLapTrace(1, 'car1', 'manual', makeRecord());
    await __awaitPendingLapTraceWrite();

    expect(fs.mkdir).toHaveBeenCalledWith(DIR, { recursive: true });
    expect(lapFiles().sort()).toEqual(
      [fileOf(1, 'car1', 'best'), fileOf(1, 'car1', 'manual')].sort()
    );
  });

  it('names files safely for Windows and keeps every key distinct', () => {
    const name = __lapTraceFileName(7, 'model:Ferrari 296@', 'best');
    expect(name).toBe('7%3Amodel%3A%46errari%20296%40%3Abest.json');
    expect(name).not.toMatch(/[<>:"/\\|?*]/);
    expect(__lapTraceFileName(7, 'CarA', 'best').toLowerCase()).not.toBe(
      __lapTraceFileName(7, 'cara', 'best').toLowerCase()
    );

    const long = 'x'.repeat(300);
    const a = __lapTraceFileName(1, `${long}a`, 'best');
    const b = __lapTraceFileName(1, `${long}b`, 'best');
    expect(a.length).toBeLessThanOrEqual(125);
    expect(a).not.toBe(b);
  });

  it('returns null when nothing is stored', async () => {
    expect(await getLapTrace(1, 'car1', 'best')).toBeNull();
  });

  it('reports a file it cannot read, without remembering it as empty', async () => {
    await saveLapTrace(1, 'car1', 'best', makeRecord());
    await flushLapTracesOnShutdown();
    __resetLapTracesForTests();
    const read = fs.readFile.getMockImplementation();
    fs.readFile.mockImplementation(async (file: string) => {
      if (file === fileOf(1, 'car1', 'best')) {
        throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
      }
      return read?.(file);
    });

    await expect(getLapTrace(1, 'car1', 'best')).rejects.toBeInstanceOf(
      LapTraceReadError
    );

    fs.readFile.mockImplementation(read ?? (async () => ''));
    expect((await getLapTrace(1, 'car1', 'best'))?.lapTimeSec).toBe(90.123);
  });

  it('treats a lap file with fewer than two samples as invalid', async () => {
    const empty = makeRecord();
    disk.files.set(fileOf(1, 'car1', 'best'), {
      data: legacyText({
        ...empty,
        samples: {
          length: 0,
          distanceM: new Float32Array(0),
          timeSec: new Float32Array(0),
          throttle: new Float32Array(0),
          brake: new Float32Array(0),
          speed: new Float32Array(0),
          gear: new Float32Array(0),
          absActive: new Float32Array(0),
        },
      } as unknown as Record<string, unknown>),
      mtimeMs: 1,
    });
    expect(await getLapTrace(1, 'car1', 'best')).toBeNull();
  });

  it('treats a lap file without its samples as invalid', async () => {
    disk.files.set(fileOf(1, 'car1', 'best'), {
      data: JSON.stringify({ schemaVersion: 2 }),
      mtimeMs: 1,
    });
    expect(await getLapTrace(1, 'car1', 'best')).toBeNull();
  });

  it('removes the temporary file when a write cannot be renamed into place', async () => {
    fs.rename.mockRejectedValueOnce(new Error('EPERM'));

    await saveLapTrace(1, 'car1', 'best', makeRecord());
    await __awaitPendingLapTraceWrite();

    expect(disk.files.has(`${fileOf(1, 'car1', 'best')}.tmp`)).toBe(false);
  });

  it('retries pruning that failed, without waiting for another save', async () => {
    for (let i = 0; i < 40; i++) {
      await saveLapTrace(i, 'car1', 'best', makeRecord({ trackId: i }));
      await __awaitPendingLapTraceWrite();
    }
    const unlink = fs.unlink.getMockImplementation();
    fs.unlink.mockImplementationOnce(async () => {
      throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
    });

    await saveLapTrace(999, 'car1', 'best', makeRecord({ trackId: 999 }));
    await __awaitPendingLapTraceWrite();
    expect(lapFiles()).toHaveLength(41);

    fs.unlink.mockImplementation(unlink ?? (async () => undefined));
    await flushLapTracesOnShutdown();
    expect(lapFiles()).toHaveLength(40);
  });

  it('reads only the requested lap, and only once', async () => {
    await saveLapTrace(1, 'car1', 'best', makeRecord());
    await saveLapTrace(2, 'car1', 'best', makeRecord({ trackId: 2 }));
    await flushLapTracesOnShutdown();
    __resetLapTracesForTests();
    fs.readFile.mockClear();

    await getLapTrace(1, 'car1', 'best');
    await getLapTrace(1, 'car1', 'best');

    const lapReads = fs.readFile.mock.calls.filter(([file]) => file !== LEGACY);
    expect(lapReads).toEqual([[fileOf(1, 'car1', 'best'), 'utf8']]);
  });

  it('makes a saved lap visible immediately', async () => {
    const record = makeRecord();
    await saveLapTrace(1, 'car1', 'best', record);
    expect(await getLapTrace(1, 'car1', 'best')).toBe(record);
  });

  it('keys laps by source and by car so they coexist', async () => {
    await saveLapTrace(1, 'car1', 'best', makeRecord({ lapTimeSec: 90 }));
    await saveLapTrace(1, 'car1', 'manual', makeRecord({ lapTimeSec: 88 }));
    await saveLapTrace(1, 'car2', 'best', makeRecord({ lapTimeSec: 100 }));

    expect((await getLapTrace(1, 'car1', 'best'))?.lapTimeSec).toBe(90);
    expect((await getLapTrace(1, 'car1', 'manual'))?.lapTimeSec).toBe(88);
    expect((await getLapTrace(1, 'car2', 'best'))?.lapTimeSec).toBe(100);
    expect(await getLapTrace(1, 'car1', 'garage61')).toBeNull();
  });

  it('removes a lap and its file on clear', async () => {
    await saveLapTrace(1, 'car1', 'best', makeRecord());
    await __awaitPendingLapTraceWrite();
    await clearLapTrace(1, 'car1', 'best');
    expect(await getLapTrace(1, 'car1', 'best')).toBeNull();
    await __awaitPendingLapTraceWrite();
    expect(lapFiles()).toEqual([]);
  });

  it('writes only the lap that changed', async () => {
    await saveLapTrace(1, 'car1', 'best', makeRecord());
    await saveLapTrace(2, 'car1', 'best', makeRecord());
    await __awaitPendingLapTraceWrite();
    fs.writeFile.mockClear();

    await saveLapTrace(2, 'car1', 'best', makeRecord({ lapTimeSec: 80 }));
    await __awaitPendingLapTraceWrite();

    expect(fs.writeFile).toHaveBeenCalledTimes(1);
    expect(writesTo(fileOf(2, 'car1', 'best'))).toHaveLength(1);
  });

  it('collapses a burst of saves of one lap into one write', async () => {
    await saveLapTrace(1, 'car1', 'best', makeRecord({ lapTimeSec: 91 }));
    await saveLapTrace(1, 'car1', 'best', makeRecord({ lapTimeSec: 90 }));
    await saveLapTrace(1, 'car1', 'best', makeRecord({ lapTimeSec: 89 }));
    await __awaitPendingLapTraceWrite();

    expect(writesTo(fileOf(1, 'car1', 'best'))).toHaveLength(1);
  });

  it('writes through a temporary file renamed into place', async () => {
    await saveLapTrace(1, 'car1', 'best', makeRecord());
    await __awaitPendingLapTraceWrite();

    const file = fileOf(1, 'car1', 'best');
    expect(fs.rename).toHaveBeenCalledWith(`${file}.tmp`, file);
    expect(disk.files.has(`${file}.tmp`)).toBe(false);
  });

  it('flushes the pending write on shutdown', async () => {
    await saveLapTrace(1, 'car1', 'best', makeRecord());
    await flushLapTracesOnShutdown();
    expect(disk.files.has(fileOf(1, 'car1', 'best'))).toBe(true);
  });

  it('leaves the latest lap on disk when shutdown meets a write in flight', async () => {
    let releaseFirst: (() => void) | undefined;
    const write = fs.writeFile.getMockImplementation();
    fs.writeFile.mockImplementationOnce(
      (file: string, data: string) =>
        new Promise<void>((resolve) => {
          releaseFirst = () => {
            void write?.(file, data).then(resolve);
          };
        })
    );
    await saveLapTrace(1, 'car1', 'best', makeRecord({ lapTimeSec: 90 }));
    await new Promise((resolve) => setTimeout(resolve, 300));

    await saveLapTrace(1, 'car1', 'best', makeRecord({ lapTimeSec: 88 }));
    const shutdown = flushLapTracesOnShutdown();
    releaseFirst?.();
    await shutdown;

    __resetLapTracesForTests();
    expect((await getLapTrace(1, 'car1', 'best'))?.lapTimeSec).toBe(88);
  });

  it('quantises samples so Float32 noise does not bloat the file', async () => {
    await saveLapTrace(1, 'car1', 'best', makeRecord());
    await __awaitPendingLapTraceWrite();

    const written = disk.files.get(fileOf(1, 'car1', 'best'))?.data ?? '';
    expect(written).not.toContain('0.3400000');
    expect(written).toContain('0.34');
  });

  it('round-trips every sample array through disk as Float32Array', async () => {
    await saveLapTrace(1, 'car1', 'best', makeRecord());
    await flushLapTracesOnShutdown();
    __resetLapTracesForTests();

    const loaded = await getLapTrace(1, 'car1', 'best');
    const samples = loaded?.samples;
    expect(samples?.length).toBe(4);
    for (const field of [
      'distanceM',
      'timeSec',
      'throttle',
      'brake',
      'speed',
      'gear',
      'absActive',
    ] as const) {
      expect(samples?.[field]).toBeInstanceOf(Float32Array);
    }
    expect(samples?.throttle[0]).toBeCloseTo(0.34, 3);
    expect(samples?.speed[0]).toBeCloseTo(40.55, 2);
    expect(Array.from(samples?.gear ?? [])).toEqual([3, 4, 2, 3]);
    expect(samples?.distanceM[1]).toBeCloseTo(5.25, 2);
    expect(samples?.timeSec[1]).toBeCloseTo(0.1234, 4);
    expect(loaded?.lapTimeSec).toBe(90.123);
  });

  it('ignores a lap file from another schema version', async () => {
    disk.files.set(fileOf(2, 'car1', 'best'), {
      data: legacyText({ ...makeRecord({ trackId: 2 }), schemaVersion: 1 }),
      mtimeMs: 1,
    });
    expect(await getLapTrace(2, 'car1', 'best')).toBeNull();
  });

  it('ignores a lap file without its lap time or source', async () => {
    const noTime: Record<string, unknown> = { ...makeRecord({ trackId: 3 }) };
    delete noTime.lapTimeSec;
    const noSource: Record<string, unknown> = { ...makeRecord({ trackId: 4 }) };
    delete noSource.source;
    disk.files.set(fileOf(3, 'car1', 'best'), {
      data: legacyText(noTime),
      mtimeMs: 1,
    });
    disk.files.set(fileOf(4, 'car1', 'best'), {
      data: legacyText(noSource),
      mtimeMs: 1,
    });

    expect(await getLapTrace(3, 'car1', 'best')).toBeNull();
    expect(await getLapTrace(4, 'car1', 'best')).toBeNull();
  });

  it('keeps a lap file whose lap time is not known', async () => {
    disk.files.set(fileOf(5, 'car1', 'best'), {
      data: legacyText({ ...makeRecord({ trackId: 5, lapTimeSec: -1 }) }),
      mtimeMs: 1,
    });

    expect((await getLapTrace(5, 'car1', 'best'))?.lapTimeSec).toBe(-1);
  });

  it('returns a lap saved while its read failed', async () => {
    const read = fs.readFile.getMockImplementation();
    let failRead: (error: Error) => void = () => undefined;
    fs.readFile.mockImplementation(async (file: string) => {
      if (file === fileOf(6, 'car1', 'best')) {
        return new Promise((_resolve, reject) => {
          failRead = reject;
        });
      }
      return read?.(file);
    });

    const reading = getLapTrace(6, 'car1', 'best');
    await vi.waitFor(() =>
      expect(fs.readFile).toHaveBeenCalledWith(
        fileOf(6, 'car1', 'best'),
        'utf8'
      )
    );
    await saveLapTrace(6, 'car1', 'best', makeRecord({ trackId: 6 }));
    failRead(Object.assign(new Error('EACCES'), { code: 'EACCES' }));

    expect((await reading)?.trackId).toBe(6);
    fs.readFile.mockImplementation(read ?? (async () => ''));
  });

  it('removes the least recently written laps past the cap', async () => {
    for (let i = 0; i < 40; i++) {
      await saveLapTrace(i, 'car1', 'best', makeRecord({ trackId: i }));
      await __awaitPendingLapTraceWrite();
    }
    expect(lapFiles()).toHaveLength(40);

    await saveLapTrace(999, 'car1', 'best', makeRecord({ trackId: 999 }));
    await __awaitPendingLapTraceWrite();

    expect(lapFiles()).toHaveLength(40);
    expect(disk.files.has(fileOf(0, 'car1', 'best'))).toBe(false);
    expect(disk.files.has(fileOf(999, 'car1', 'best'))).toBe(true);
    expect(await getLapTrace(0, 'car1', 'best')).toBeNull();
    expect(mockLoggerWarn).toHaveBeenCalledWith(
      expect.stringContaining('pruned')
    );
  });

  it('does not prune a lap saved while pruning waited on the disk', async () => {
    for (let i = 0; i < 40; i++) {
      await saveLapTrace(i, 'car1', 'best', makeRecord({ trackId: i }));
      await __awaitPendingLapTraceWrite();
    }
    const stat = fs.stat.getMockImplementation();
    fs.stat.mockImplementationOnce(async (file: string) => {
      await saveLapTrace(
        0,
        'car1',
        'best',
        makeRecord({ trackId: 0, lapTimeSec: 70 })
      );
      return stat?.(file);
    });

    await saveLapTrace(999, 'car1', 'best', makeRecord({ trackId: 999 }));
    await __awaitPendingLapTraceWrite();
    await __awaitPendingLapTraceWrite();

    expect((await getLapTrace(0, 'car1', 'best'))?.lapTimeSec).toBe(70);
    expect(disk.files.has(fileOf(0, 'car1', 'best'))).toBe(true);
    expect(lapFiles()).toHaveLength(40);
  });

  it('keeps a failed write pending and writes it at shutdown', async () => {
    const write = fs.writeFile.getMockImplementation();
    fs.writeFile.mockRejectedValueOnce(new Error('EBUSY'));

    await saveLapTrace(1, 'car1', 'best', makeRecord());
    await __awaitPendingLapTraceWrite();
    expect(disk.files.has(fileOf(1, 'car1', 'best'))).toBe(false);

    fs.writeFile.mockImplementation(write ?? (async () => undefined));
    await flushLapTracesOnShutdown();

    expect(disk.files.has(fileOf(1, 'car1', 'best'))).toBe(true);
  });

  it('does not keep a lap read from disk while it was being pruned', async () => {
    for (let i = 0; i < 40; i++) {
      await saveLapTrace(i, 'car1', 'best', makeRecord({ trackId: i }));
      await __awaitPendingLapTraceWrite();
    }
    __resetLapTracesForTests();
    const unlink = fs.unlink.getMockImplementation();
    let readDuringPrune: Promise<unknown> | null = null;
    fs.unlink.mockImplementation(async (file: string) => {
      if (file === fileOf(0, 'car1', 'best') && !readDuringPrune) {
        readDuringPrune = getLapTrace(0, 'car1', 'best');
        await readDuringPrune;
      }
      return unlink?.(file);
    });

    await saveLapTrace(999, 'car1', 'best', makeRecord({ trackId: 999 }));
    await __awaitPendingLapTraceWrite();

    expect(disk.files.has(fileOf(0, 'car1', 'best'))).toBe(false);
    expect(await getLapTrace(0, 'car1', 'best')).toBeNull();
  });

  it('does not prune a lap whose rewrite failed in the same flush', async () => {
    for (let i = 0; i < 40; i++) {
      await saveLapTrace(i, 'car1', 'best', makeRecord({ trackId: i }));
      await __awaitPendingLapTraceWrite();
    }
    const write = fs.writeFile.getMockImplementation();
    fs.writeFile.mockImplementation(async (file: string, data: string) => {
      if (file === `${fileOf(0, 'car1', 'best')}.tmp`) {
        throw new Error('EBUSY');
      }
      return write?.(file, data);
    });

    await saveLapTrace(0, 'car1', 'best', makeRecord({ lapTimeSec: 70 }));
    await saveLapTrace(999, 'car1', 'best', makeRecord({ trackId: 999 }));
    await __awaitPendingLapTraceWrite();
    expect(
      JSON.parse(disk.files.get(fileOf(0, 'car1', 'best'))?.data ?? '{}')
        .lapTimeSec
    ).toBe(90.123);
    fs.writeFile.mockImplementation(write ?? (async () => undefined));
    await flushLapTracesOnShutdown();
    __resetLapTracesForTests();

    expect((await getLapTrace(0, 'car1', 'best'))?.lapTimeSec).toBe(70);
  });

  it('retries a write that fails again while shutting down', async () => {
    const write = fs.writeFile.getMockImplementation();
    let failures = 2;
    fs.writeFile.mockImplementation(async (file: string, data: string) => {
      if (failures > 0) {
        failures -= 1;
        throw new Error('EBUSY');
      }
      return write?.(file, data);
    });

    await saveLapTrace(1, 'car1', 'best', makeRecord());
    await flushLapTracesOnShutdown();

    expect(disk.files.has(fileOf(1, 'car1', 'best'))).toBe(true);
  });

  it('tries the folder again after it could not be created', async () => {
    fs.mkdir.mockRejectedValueOnce(
      Object.assign(new Error('EACCES'), { code: 'EACCES' })
    );

    await expect(getLapTrace(1, 'car1', 'best')).rejects.toBeInstanceOf(
      LapTraceReadError
    );
    await saveLapTrace(1, 'car1', 'best', makeRecord());
    await __awaitPendingLapTraceWrite();

    expect(fs.mkdir).toHaveBeenCalledTimes(2);
    expect(disk.files.has(fileOf(1, 'car1', 'best'))).toBe(true);
  });
});

describe('lapTraces migration from the single file', () => {
  it('moves every lap to its own file, then deletes the old file', async () => {
    disk.files.set(LEGACY, {
      data: legacyText({
        '1:car1:best': makeRecord({ lapTimeSec: 90 }),
        '1:car1:manual': makeRecord({ lapTimeSec: 88 }),
        '2:car1:best': { ...makeRecord({ trackId: 2 }), schemaVersion: 1 },
      }),
      mtimeMs: 1,
    });

    const best = await getLapTrace(1, 'car1', 'best');

    expect(best?.lapTimeSec).toBe(90);
    expect(best?.samples.distanceM).toBeInstanceOf(Float32Array);
    expect((await getLapTrace(1, 'car1', 'manual'))?.lapTimeSec).toBe(88);
    expect(await getLapTrace(2, 'car1', 'best')).toBeNull();
    expect(lapFiles().sort()).toEqual(
      [fileOf(1, 'car1', 'best'), fileOf(1, 'car1', 'manual')].sort()
    );
    expect(disk.files.has(LEGACY)).toBe(false);
    expect(mockLoggerInfo).toHaveBeenCalledWith(
      expect.stringContaining('Discarded 1')
    );
  });

  it('keeps the old file when a lap cannot be written, and finishes on the next start', async () => {
    disk.files.set(LEGACY, {
      data: legacyText({
        '1:car1:best': makeRecord({ lapTimeSec: 90 }),
        '2:car1:best': makeRecord({ trackId: 2, lapTimeSec: 95 }),
      }),
      mtimeMs: 1,
    });
    const write = fs.writeFile.getMockImplementation();
    let writes = 0;
    fs.writeFile.mockImplementation(async (file: string, data: string) => {
      writes += 1;
      if (writes === 2) throw new Error('ENOSPC');
      return write?.(file, data);
    });

    expect((await getLapTrace(1, 'car1', 'best'))?.lapTimeSec).toBe(90);
    expect(disk.files.has(LEGACY)).toBe(true);
    expect(mockLoggerError).toHaveBeenCalledWith(
      expect.stringContaining('runs again on the next start'),
      expect.anything()
    );
    expect((await getLapTrace(2, 'car1', 'best'))?.lapTimeSec).toBe(95);

    // A newer best is saved before the next start.
    await saveLapTrace(1, 'car1', 'best', makeRecord({ lapTimeSec: 80 }));
    await flushLapTracesOnShutdown();

    fs.writeFile.mockImplementation(write ?? (async () => undefined));
    __resetLapTracesForTests();

    expect((await getLapTrace(2, 'car1', 'best'))?.lapTimeSec).toBe(95);
    expect((await getLapTrace(1, 'car1', 'best'))?.lapTimeSec).toBe(80);
    expect(disk.files.has(LEGACY)).toBe(false);
  });

  it('keeps an old file it cannot parse, and still serves new laps', async () => {
    disk.files.set(LEGACY, { data: '{ not json', mtimeMs: 1 });

    expect(await getLapTrace(1, 'car1', 'best')).toBeNull();
    expect(disk.files.has(LEGACY)).toBe(true);
    expect(mockLoggerError).toHaveBeenCalled();

    await saveLapTrace(1, 'car1', 'best', makeRecord());
    expect(await getLapTrace(1, 'car1', 'best')).not.toBeNull();
  });

  it('keeps a lap cleared before the migration finished cleared', async () => {
    disk.files.set(LEGACY, {
      data: legacyText({
        '1:car1:best': makeRecord({ lapTimeSec: 90 }),
        '2:car1:best': makeRecord({ trackId: 2, lapTimeSec: 95 }),
      }),
      mtimeMs: 1,
    });
    const write = fs.writeFile.getMockImplementation();
    let writes = 0;
    fs.writeFile.mockImplementation(async (file: string, data: string) => {
      writes += 1;
      if (writes === 2) throw new Error('ENOSPC');
      return write?.(file, data);
    });

    await getLapTrace(1, 'car1', 'best');
    await clearLapTrace(2, 'car1', 'best');
    await flushLapTracesOnShutdown();
    fs.writeFile.mockImplementation(write ?? (async () => undefined));
    __resetLapTracesForTests();

    expect(await getLapTrace(2, 'car1', 'best')).toBeNull();
    expect((await getLapTrace(1, 'car1', 'best'))?.lapTimeSec).toBe(90);
    expect(disk.files.has(LEGACY)).toBe(false);
  });

  it('replaces a lap file that cannot be read with the old file copy', async () => {
    disk.files.set(LEGACY, {
      data: legacyText({ '1:car1:best': makeRecord({ lapTimeSec: 90 }) }),
      mtimeMs: 1,
    });
    disk.files.set(fileOf(1, 'car1', 'best'), { data: '{ broken', mtimeMs: 1 });

    expect((await getLapTrace(1, 'car1', 'best'))?.lapTimeSec).toBe(90);
    expect(disk.files.has(LEGACY)).toBe(false);
  });

  it('keeps an old file that holds no laps, and still stores new ones', async () => {
    disk.files.set(LEGACY, { data: 'null', mtimeMs: 1 });

    expect(await getLapTrace(1, 'car1', 'best')).toBeNull();
    expect(disk.files.has(LEGACY)).toBe(true);

    await saveLapTrace(1, 'car1', 'best', makeRecord());
    await __awaitPendingLapTraceWrite();
    expect(disk.files.has(fileOf(1, 'car1', 'best'))).toBe(true);
  });

  it('dates migrated laps by when they were recorded', async () => {
    disk.files.set(LEGACY, {
      data: legacyText({
        '1:car1:best': makeRecord({ recordedAt: 5000 }),
        '2:car1:best': makeRecord({ trackId: 2, recordedAt: 3000 }),
      }),
      mtimeMs: 1,
    });

    await getLapTrace(1, 'car1', 'best');

    expect(disk.files.get(fileOf(1, 'car1', 'best'))?.mtimeMs).toBe(5000);
    expect(disk.files.get(fileOf(2, 'car1', 'best'))?.mtimeMs).toBe(3000);
  });

  it('keeps a newer lap file it could not read, and the old file with it', async () => {
    disk.files.set(LEGACY, {
      data: legacyText({ '1:car1:best': makeRecord({ lapTimeSec: 95 }) }),
      mtimeMs: 1,
    });
    disk.files.set(fileOf(1, 'car1', 'best'), {
      data: legacyText(
        makeRecord({ lapTimeSec: 90 }) as unknown as Record<string, unknown>
      ),
      mtimeMs: 2,
    });
    const read = fs.readFile.getMockImplementation();
    fs.readFile.mockImplementationOnce(async (file: string) => read?.(file));
    fs.readFile.mockImplementationOnce(async () => {
      throw Object.assign(new Error('EIO'), { code: 'EIO' });
    });

    expect((await getLapTrace(1, 'car1', 'best'))?.lapTimeSec).toBe(90);
    expect(disk.files.has(LEGACY)).toBe(true);
  });

  it('keeps a lap cleared after the old file could not be removed cleared', async () => {
    disk.files.set(LEGACY, {
      data: legacyText({ '1:car1:best': makeRecord({ lapTimeSec: 90 }) }),
      mtimeMs: 1,
    });
    const unlink = fs.unlink.getMockImplementation();
    fs.unlink.mockImplementationOnce(async () => {
      throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
    });

    expect((await getLapTrace(1, 'car1', 'best'))?.lapTimeSec).toBe(90);
    expect(disk.files.has(LEGACY)).toBe(true);
    fs.unlink.mockImplementation(unlink ?? (async () => undefined));

    await clearLapTrace(1, 'car1', 'best');
    await flushLapTracesOnShutdown();
    __resetLapTracesForTests();

    expect(await getLapTrace(1, 'car1', 'best')).toBeNull();
  });

  it('retries removing a cleared lap from the old file', async () => {
    disk.files.set(LEGACY, {
      data: legacyText({
        '1:car1:best': makeRecord({ lapTimeSec: 90 }),
        '2:car1:best': makeRecord({ trackId: 2, lapTimeSec: 95 }),
      }),
      mtimeMs: 1,
    });
    const write = fs.writeFile.getMockImplementation();
    let writes = 0;
    fs.writeFile.mockImplementation(async (file: string, data: string) => {
      writes += 1;
      if (writes === 2 || (file === `${LEGACY}.tmp` && writes === 3)) {
        throw new Error('ENOSPC');
      }
      return write?.(file, data);
    });

    await getLapTrace(1, 'car1', 'best');
    await clearLapTrace(1, 'car1', 'best');
    await __awaitPendingLapTraceWrite();
    await flushLapTracesOnShutdown();
    fs.writeFile.mockImplementation(write ?? (async () => undefined));
    __resetLapTracesForTests();

    expect(await getLapTrace(1, 'car1', 'best')).toBeNull();
    expect((await getLapTrace(2, 'car1', 'best'))?.lapTimeSec).toBe(95);
  });

  it('does not bring back a pruned lap from the old file', async () => {
    disk.files.set(LEGACY, {
      data: legacyText({
        '0:car1:best': makeRecord({ trackId: 0, recordedAt: 1 }),
        '2000:car1:best': makeRecord({ trackId: 2000, lapTimeSec: 95 }),
      }),
      mtimeMs: 1,
    });
    const write = fs.writeFile.getMockImplementation();
    let writes = 0;
    fs.writeFile.mockImplementation(async (file: string, data: string) => {
      writes += 1;
      if (writes === 2) throw new Error('ENOSPC');
      return write?.(file, data);
    });
    await getLapTrace(0, 'car1', 'best');
    expect(disk.files.has(fileOf(0, 'car1', 'best'))).toBe(true);

    for (let i = 1; i <= 40; i++) {
      await saveLapTrace(i, 'car1', 'best', makeRecord({ trackId: i }));
      await __awaitPendingLapTraceWrite();
    }
    expect(disk.files.has(fileOf(0, 'car1', 'best'))).toBe(false);

    fs.writeFile.mockImplementation(write ?? (async () => undefined));
    __resetLapTracesForTests();
    expect(await getLapTrace(0, 'car1', 'best')).toBeNull();
    expect((await getLapTrace(2000, 'car1', 'best'))?.lapTimeSec).toBe(95);

    await __awaitPendingLapTraceWrite();
    expect(lapFiles()).toHaveLength(40);
  });

  it('does not bring back a cleared lap while the old file cannot be rewritten', async () => {
    disk.files.set(LEGACY, {
      data: legacyText({
        '1:car1:best': makeRecord({ lapTimeSec: 90 }),
        '2:car1:best': makeRecord({ trackId: 2, lapTimeSec: 95 }),
      }),
      mtimeMs: 1,
    });
    const write = fs.writeFile.getMockImplementation();
    let writes = 0;
    fs.writeFile.mockImplementation(async (file: string, data: string) => {
      writes += 1;
      if (writes === 2 || file === `${LEGACY}.tmp`) {
        throw new Error('ENOSPC');
      }
      return write?.(file, data);
    });

    await getLapTrace(1, 'car1', 'best');
    await clearLapTrace(1, 'car1', 'best');
    await __awaitPendingLapTraceWrite();
    await flushLapTracesOnShutdown();
    fs.writeFile.mockImplementation(write ?? (async () => undefined));
    __resetLapTracesForTests();

    expect(await getLapTrace(1, 'car1', 'best')).toBeNull();
    expect((await getLapTrace(2, 'car1', 'best'))?.lapTimeSec).toBe(95);
  });

  it('keeps a cleared lap deleted when it is cleared again before the old file is rewritten', async () => {
    disk.files.set(LEGACY, {
      data: legacyText({
        '1:car1:best': makeRecord({ lapTimeSec: 90 }),
        '2:car1:best': makeRecord({ trackId: 2, lapTimeSec: 95 }),
      }),
      mtimeMs: 1,
    });
    const write = fs.writeFile.getMockImplementation();
    let writes = 0;
    fs.writeFile.mockImplementation(async (file: string, data: string) => {
      writes += 1;
      if (writes === 2 || file === `${LEGACY}.tmp`) {
        throw new Error('ENOSPC');
      }
      return write?.(file, data);
    });

    await getLapTrace(1, 'car1', 'best');
    await clearLapTrace(1, 'car1', 'best');
    await __awaitPendingLapTraceWrite();
    await clearLapTrace(1, 'car1', 'best');
    await __awaitPendingLapTraceWrite();
    await flushLapTracesOnShutdown();
    fs.writeFile.mockImplementation(write ?? (async () => undefined));
    __resetLapTracesForTests();

    expect(await getLapTrace(1, 'car1', 'best')).toBeNull();
    expect((await getLapTrace(2, 'car1', 'best'))?.lapTimeSec).toBe(95);
  });

  it('keeps a lap saved and then cleared deleted while the old file cannot be rewritten', async () => {
    disk.files.set(LEGACY, {
      data: legacyText({
        '1:car1:best': makeRecord({ lapTimeSec: 90 }),
        '2:car1:best': makeRecord({ trackId: 2, lapTimeSec: 95 }),
      }),
      mtimeMs: 1,
    });
    const write = fs.writeFile.getMockImplementation();
    let writes = 0;
    fs.writeFile.mockImplementation(async (file: string, data: string) => {
      writes += 1;
      if (writes === 2 || file === `${LEGACY}.tmp`) {
        throw new Error('EBUSY');
      }
      return write?.(file, data);
    });

    await getLapTrace(1, 'car1', 'best');
    await saveLapTrace(1, 'car1', 'best', makeRecord({ lapTimeSec: 80 }));
    await __awaitPendingLapTraceWrite();
    await clearLapTrace(1, 'car1', 'best');
    await __awaitPendingLapTraceWrite();
    await flushLapTracesOnShutdown();
    fs.writeFile.mockImplementation(write ?? (async () => undefined));
    __resetLapTracesForTests();

    expect(await getLapTrace(1, 'car1', 'best')).toBeNull();
    expect((await getLapTrace(2, 'car1', 'best'))?.lapTimeSec).toBe(95);
  });

  it('removes the cleared marker once the old file no longer holds the lap', async () => {
    disk.files.set(LEGACY, {
      data: legacyText({
        '1:car1:best': makeRecord({ lapTimeSec: 90 }),
        '2:car1:best': makeRecord({ trackId: 2, lapTimeSec: 95 }),
      }),
      mtimeMs: 1,
    });
    const write = fs.writeFile.getMockImplementation();
    let writes = 0;
    fs.writeFile.mockImplementation(async (file: string, data: string) => {
      writes += 1;
      if (writes === 2) throw new Error('ENOSPC');
      return write?.(file, data);
    });

    await getLapTrace(1, 'car1', 'best');
    await clearLapTrace(1, 'car1', 'best');
    await __awaitPendingLapTraceWrite();
    fs.writeFile.mockImplementation(write ?? (async () => undefined));

    expect(disk.files.has(fileOf(1, 'car1', 'best'))).toBe(false);
    expect(await getLapTrace(1, 'car1', 'best')).toBeNull();
  });

  it('does not report an empty slot while the old file cannot be read', async () => {
    disk.files.set(LEGACY, {
      data: legacyText({ '1:car1:best': makeRecord({ lapTimeSec: 90 }) }),
      mtimeMs: 1,
    });
    const read = fs.readFile.getMockImplementation();
    fs.readFile.mockImplementation(async (file: string) => {
      if (file === LEGACY) {
        throw Object.assign(new Error('EIO'), { code: 'EIO' });
      }
      return read?.(file);
    });

    await expect(getLapTrace(1, 'car1', 'best')).rejects.toBeInstanceOf(
      LapTraceReadError
    );

    fs.readFile.mockImplementation(read ?? (async () => ''));
    expect((await getLapTrace(1, 'car1', 'best'))?.lapTimeSec).toBe(90);
  });

  it('does not let a migration retry and a save write the same lap at once', async () => {
    disk.files.set(LEGACY, {
      data: legacyText({ '1:car1:best': makeRecord({ lapTimeSec: 100 }) }),
      mtimeMs: 1,
    });
    const read = fs.readFile.getMockImplementation();
    let legacyReads = 0;
    fs.readFile.mockImplementation(async (file: string) => {
      if (file === LEGACY && ++legacyReads <= 3) {
        throw Object.assign(new Error('EIO'), { code: 'EIO' });
      }
      return read?.(file);
    });
    await getLapTrace(5, 'car1', 'best').catch(() => undefined);
    await saveLapTrace(1, 'car1', 'best', makeRecord({ lapTimeSec: 90 }));

    const write = fs.writeFile.getMockImplementation();
    let releaseMigration: () => void = () => undefined;
    const migrationHeld = new Promise<void>((resolve) => {
      releaseMigration = resolve;
    });
    let held = false;
    fs.writeFile.mockImplementation(async (file: string, data: string) => {
      if (!held && data.includes('100')) {
        held = true;
        await migrationHeld;
      }
      return write?.(file, data);
    });

    const retrying = getLapTrace(2, 'car1', 'best').catch(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, 300));
    releaseMigration();
    await retrying;
    await flushLapTracesOnShutdown();
    __resetLapTracesForTests();

    expect((await getLapTrace(1, 'car1', 'best'))?.lapTimeSec).toBe(90);
  });

  it('lets every caller wait for a migration retry already running', async () => {
    disk.files.set(LEGACY, {
      data: legacyText({ '1:car1:best': makeRecord({ lapTimeSec: 90 }) }),
      mtimeMs: 1,
    });
    const read = fs.readFile.getMockImplementation();
    let legacyReads = 0;
    fs.readFile.mockImplementation(async (file: string) => {
      if (file === LEGACY && ++legacyReads <= 2) {
        throw Object.assign(new Error('EIO'), { code: 'EIO' });
      }
      return read?.(file);
    });
    await getLapTrace(2, 'car1', 'best').catch(() => undefined);

    const write = fs.writeFile.getMockImplementation();
    let releaseWrite: () => void = () => undefined;
    const migratedWrite = new Promise<void>((resolve) => {
      releaseWrite = resolve;
    });
    fs.writeFile.mockImplementationOnce(async (file: string, data: string) => {
      await migratedWrite;
      return write?.(file, data);
    });

    const retrying = getLapTrace(1, 'car1', 'best');
    await new Promise((resolve) => setTimeout(resolve, 0));
    const clearing = clearLapTrace(1, 'car1', 'best');
    await new Promise((resolve) => setTimeout(resolve, 300));
    releaseWrite();
    await retrying;
    await clearing;
    await flushLapTracesOnShutdown();
    __resetLapTracesForTests();

    expect(await getLapTrace(1, 'car1', 'best')).toBeNull();
  });

  it('waits to prune until the old file can be read', async () => {
    for (let i = 0; i < 40; i++) {
      await saveLapTrace(i, 'car1', 'best', makeRecord({ trackId: i }));
      await __awaitPendingLapTraceWrite();
    }
    __resetLapTracesForTests();
    disk.files.set(LEGACY, {
      data: legacyText({ '0:car1:best': makeRecord({ lapTimeSec: 100 }) }),
      mtimeMs: 1,
    });
    const read = fs.readFile.getMockImplementation();
    let legacyReadable = false;
    fs.readFile.mockImplementation(async (file: string) => {
      if (file === LEGACY && !legacyReadable) {
        throw Object.assign(new Error('EIO'), { code: 'EIO' });
      }
      return read?.(file);
    });

    await saveLapTrace(999, 'car1', 'best', makeRecord({ trackId: 999 }));
    await __awaitPendingLapTraceWrite();
    expect(lapFiles()).toHaveLength(41);

    legacyReadable = true;
    await getLapTrace(999, 'car1', 'best');
    await flushLapTracesOnShutdown();
    expect(lapFiles()).toHaveLength(40);
  });

  it('does not clear a lap while the old file cannot be read, and retries it', async () => {
    disk.files.set(LEGACY, {
      data: legacyText({ '1:car1:best': makeRecord({ lapTimeSec: 90 }) }),
      mtimeMs: 1,
    });
    const read = fs.readFile.getMockImplementation();
    fs.readFile.mockImplementation(async (file: string) => {
      if (file === LEGACY) {
        throw Object.assign(new Error('EIO'), { code: 'EIO' });
      }
      return read?.(file);
    });

    await expect(clearLapTrace(1, 'car1', 'best')).rejects.toThrow();

    fs.readFile.mockImplementation(read ?? (async () => ''));
    await clearLapTrace(1, 'car1', 'best');
    await flushLapTracesOnShutdown();
    __resetLapTracesForTests();

    expect(await getLapTrace(1, 'car1', 'best')).toBeNull();
  });

  it('migrates once for a burst of first lookups', async () => {
    disk.files.set(LEGACY, {
      data: legacyText({ '1:car1:best': makeRecord() }),
      mtimeMs: 1,
    });
    fs.readFile.mockClear();

    await Promise.all([
      getLapTrace(1, 'car1', 'best'),
      getLapTrace(2, 'car1', 'best'),
      getLapTrace(3, 'car1', 'manual'),
    ]);

    const legacyReads = fs.readFile.mock.calls.filter(
      ([file]) => file === LEGACY
    );
    expect(legacyReads).toHaveLength(1);
  });
});
