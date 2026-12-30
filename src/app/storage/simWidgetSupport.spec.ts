import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  DEFAULT_SIM_WIDGET_SUPPORT,
  SIM_WIDGET_SUPPORT_VERSION,
} from '@irdashies/types';

const mockLoggerError = vi.hoisted(() => vi.fn());
const mockLoggerWarn = vi.hoisted(() => vi.fn());

vi.mock('../logger', () => ({
  default: {
    info: vi.fn(),
    warn: mockLoggerWarn,
    error: mockLoggerError,
    debug: vi.fn(),
  },
}));

vi.mock('electron', () => ({
  app: {
    getPath: vi.fn(() => '/mock/user/data'),
  },
}));

const mockReadFile = vi.hoisted(() => vi.fn());
const mockWriteFile = vi.hoisted(() => vi.fn(() => Promise.resolve()));
const mockRename = vi.hoisted(() => vi.fn(() => Promise.resolve()));
const mockUnlink = vi.hoisted(() => vi.fn(() => Promise.resolve()));
const mockStat = vi.hoisted(() => vi.fn());

vi.mock('node:fs/promises', () => ({
  default: {
    readFile: mockReadFile,
    writeFile: mockWriteFile,
    rename: mockRename,
    unlink: mockUnlink,
    stat: mockStat,
  },
  readFile: mockReadFile,
  writeFile: mockWriteFile,
  rename: mockRename,
  unlink: mockUnlink,
  stat: mockStat,
}));

import {
  getSimWidgetSupport,
  loadSimWidgetSupport,
  resetSimWidgetSupportCache,
} from './simWidgetSupport';

const notFound = () =>
  Object.assign(new Error('ENOENT'), { code: 'ENOENT' as const });

describe('simWidgetSupport storage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockWriteFile.mockResolvedValue(undefined);
    mockRename.mockResolvedValue(undefined);
    mockUnlink.mockResolvedValue(undefined);
    mockStat.mockResolvedValue({ mtime: new Date('2026-11-09T03:38:52Z') });
    resetSimWidgetSupportCache();
  });

  it('serves the hand-edited file to both readers once loaded', async () => {
    mockReadFile.mockResolvedValue(
      JSON.stringify({
        version: SIM_WIDGET_SUPPORT_VERSION,
        message: 'nope',
        disabledWidgets: { lmu: ['input'] },
      })
    );

    const loaded = await loadSimWidgetSupport();

    expect(loaded.message).toBe('nope');
    expect(loaded.disabledWidgets.lmu).toEqual(['input']);
    // The window-build path reads synchronously; it must see the same answer
    // without going back to disk.
    expect(getSimWidgetSupport()).toBe(loaded);
  });

  it('falls back to the defaults before the load has landed', () => {
    // No disk read may happen on this path, so the only honest answer until the
    // load finishes is what the app ships with.
    expect(getSimWidgetSupport()).toEqual(DEFAULT_SIM_WIDGET_SUPPORT);
    expect(mockReadFile).not.toHaveBeenCalled();
  });

  it('seeds the file with the defaults when it is not there yet', async () => {
    mockReadFile.mockRejectedValue(notFound());

    const loaded = await loadSimWidgetSupport();

    expect(loaded).toEqual(DEFAULT_SIM_WIDGET_SUPPORT);
    const [temp, contents] = mockWriteFile.mock.calls[0] as unknown as [
      string,
      string,
    ];
    expect(mockRename).toHaveBeenCalledWith(
      temp,
      expect.stringMatching(/simWidgetSupport\.json$/)
    );
    expect(temp).not.toMatch(/simWidgetSupport\.json$/);
    expect(JSON.parse(contents)).toEqual({
      version: SIM_WIDGET_SUPPORT_VERSION,
      ...DEFAULT_SIM_WIDGET_SUPPORT,
    });
    // A missing file is the first run, not a fault.
    expect(mockLoggerError).not.toHaveBeenCalled();
  });

  it('backs up a truncated file before reseeding', async () => {
    mockReadFile.mockResolvedValue('{"version":');
    await loadSimWidgetSupport();
    expect(mockWriteFile).toHaveBeenNthCalledWith(
      1,
      expect.stringMatching(/\.bak$/),
      '{"version":',
      { flag: 'wx' }
    );
    expect(mockRename).toHaveBeenCalledOnce();
  });

  it('preserves an external edit made while recovery defaults are being written', async () => {
    mockReadFile.mockResolvedValue('{"version":');
    mockWriteFile
      .mockResolvedValueOnce(undefined)
      .mockImplementationOnce(async () => {
        mockReadFile.mockResolvedValue(
          JSON.stringify({ version: SIM_WIDGET_SUPPORT_VERSION })
        );
      });
    await loadSimWidgetSupport();
    expect(mockRename).not.toHaveBeenCalled();
    expect(mockUnlink).toHaveBeenCalledOnce();
  });

  it('preserves truncated data if the backup fails', async () => {
    mockReadFile.mockResolvedValue('{"version":');
    mockWriteFile.mockRejectedValueOnce(new Error('disk full'));
    await loadSimWidgetSupport();
    expect(mockRename).not.toHaveBeenCalled();
  });

  it('falls back to the defaults when the file is malformed', async () => {
    mockReadFile.mockResolvedValue('{ not json');

    expect(await loadSimWidgetSupport()).toEqual(DEFAULT_SIM_WIDGET_SUPPORT);
    // The user's edit is silently not in effect, so it has to be said.
    expect(mockLoggerError).toHaveBeenCalledWith(
      expect.stringContaining('Failed to parse simWidgetSupport.json'),
      expect.objectContaining({
        reason: expect.any(String),
        bytes: 10,
        startsWithBrace: true,
        endsWithBrace: false,
        modified: '2026-11-09T03:38:52.000Z',
      })
    );
    // Nothing is overwritten: the file is theirs to repair.
    expect(mockWriteFile).not.toHaveBeenCalled();
  });

  it.each(['', '  \r\n'])(
    'replaces an empty file with the defaults (%j)',
    async (contents) => {
      mockReadFile.mockResolvedValue(contents);

      expect(await loadSimWidgetSupport()).toEqual(DEFAULT_SIM_WIDGET_SUPPORT);
      expect(mockRename).toHaveBeenCalledWith(
        expect.any(String),
        expect.stringMatching(/simWidgetSupport\.json$/)
      );
      expect(mockLoggerWarn).toHaveBeenCalledWith(
        expect.stringContaining('is empty'),
        { bytes: contents.length }
      );
      expect(mockLoggerError).not.toHaveBeenCalled();
    }
  );

  it('reports the error code when the file cannot be read', async () => {
    mockReadFile.mockRejectedValue(
      Object.assign(new Error('EBUSY'), { code: 'EBUSY', syscall: 'open' })
    );

    expect(await loadSimWidgetSupport()).toEqual(DEFAULT_SIM_WIDGET_SUPPORT);
    expect(mockLoggerError).toHaveBeenCalledWith(
      expect.stringContaining('Failed to read simWidgetSupport.json'),
      { code: 'EBUSY', syscall: 'open' }
    );
    expect(mockWriteFile).not.toHaveBeenCalled();
  });

  it('removes the temporary file when the rename fails', async () => {
    mockReadFile.mockRejectedValue(notFound());
    mockRename.mockRejectedValue(
      Object.assign(new Error('EPERM'), { code: 'EPERM', syscall: 'rename' })
    );

    expect(await loadSimWidgetSupport()).toEqual(DEFAULT_SIM_WIDGET_SUPPORT);
    const [temp] = mockWriteFile.mock.calls[0] as unknown as [string];
    expect(mockUnlink).toHaveBeenCalledWith(temp);
    expect(mockLoggerError).toHaveBeenCalledWith(
      expect.stringContaining('Failed to write simWidgetSupport.json'),
      { code: 'EPERM', syscall: 'rename' }
    );
  });

  it('reads the file once however many callers ask at once', async () => {
    mockReadFile.mockResolvedValue(
      JSON.stringify({
        version: SIM_WIDGET_SUPPORT_VERSION,
        ...DEFAULT_SIM_WIDGET_SUPPORT,
      })
    );

    const [first, second] = await Promise.all([
      loadSimWidgetSupport(),
      loadSimWidgetSupport(),
    ]);

    expect(mockReadFile).toHaveBeenCalledTimes(1);
    expect(first).toBe(second);
    expect(await loadSimWidgetSupport()).toBe(first);
    expect(mockReadFile).toHaveBeenCalledTimes(1);
  });

  it('replaces a file written by an older build', async () => {
    // The file is seeded once and then belongs to the user, so without this a
    // shipped change to the lists reaches nobody who has already run the app.
    mockReadFile.mockResolvedValue(
      JSON.stringify({
        message: 'old',
        disabledWidgets: { iracing: [], lmu: [] },
      })
    );

    const loaded = await loadSimWidgetSupport();

    expect(loaded).toEqual(DEFAULT_SIM_WIDGET_SUPPORT);
    const [, contents] = mockWriteFile.mock.calls[0] as unknown as [
      string,
      string,
    ];
    expect(JSON.parse(contents).version).toBe(SIM_WIDGET_SUPPORT_VERSION);
    // Expected on upgrade, not a fault.
    expect(mockLoggerError).not.toHaveBeenCalled();
  });

  it('leaves a file written by a newer build alone', async () => {
    // Downgrading must not throw away a list the running build does not know
    // about; the lists are additive knowledge, and a newer one is better.
    mockReadFile.mockResolvedValue(
      JSON.stringify({
        version: SIM_WIDGET_SUPPORT_VERSION + 1,
        message: 'newer',
        disabledWidgets: { iracing: [], lmu: ['input'] },
      })
    );

    const loaded = await loadSimWidgetSupport();

    expect(loaded.message).toBe('newer');
    expect(mockWriteFile).not.toHaveBeenCalled();
  });
});
