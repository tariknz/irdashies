import { describe, it, expect, beforeEach, vi } from 'vitest';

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

const mockGetLapTrace = vi.hoisted(() => vi.fn());
const mockSaveLapTrace = vi.hoisted(() => vi.fn());
const mockClearLapTrace = vi.hoisted(() => vi.fn());

vi.mock('../storage/lapTraces', () => ({
  getLapTrace: mockGetLapTrace,
  saveLapTrace: mockSaveLapTrace,
  clearLapTrace: mockClearLapTrace,
}));

const mockGetDetectedCorners = vi.hoisted(() => vi.fn());
const mockSaveDetectedCorners = vi.hoisted(() => vi.fn());

vi.mock('../storage/detectedCorners', () => ({
  getDetectedCorners: mockGetDetectedCorners,
  saveDetectedCorners: mockSaveDetectedCorners,
}));

const mockGetGarage61LastFolder = vi.hoisted(() => vi.fn());
const mockSetGarage61LastFolder = vi.hoisted(() => vi.fn());
const mockGetIbtLastFolder = vi.hoisted(() => vi.fn());
const mockSetIbtLastFolder = vi.hoisted(() => vi.fn());
const mockGetGarage61SearchSession = vi.hoisted(() => vi.fn());

vi.mock('../storage/appSettings', () => ({
  getGarage61LastFolder: mockGetGarage61LastFolder,
  setGarage61LastFolder: mockSetGarage61LastFolder,
  getIbtLastFolder: mockGetIbtLastFolder,
  setIbtLastFolder: mockSetIbtLastFolder,
}));

vi.mock('../storage/garage61SearchSession', () => ({
  getGarage61SearchSession: mockGetGarage61SearchSession,
}));

const mockGetActiveSimulator = vi.hoisted(() => vi.fn());

vi.mock('./iracingSdk/setup', () => ({
  getActiveSimulator: mockGetActiveSimulator,
}));

const mockParseIbtFile = vi.hoisted(() => vi.fn());

vi.mock('../ibt/ibtImport', () => ({
  parseIbtFile: mockParseIbtFile,
}));

type IpcHandler = (
  event: unknown,
  ...args: unknown[]
) => unknown | Promise<unknown>;

const handlers = new Map<string, IpcHandler>();

const mockShowOpenDialog = vi.hoisted(() => vi.fn());
const mockReadFile = vi.hoisted(() => vi.fn());

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, handler: IpcHandler) => {
      handlers.set(channel, handler);
    },
    on: vi.fn(),
  },
  dialog: {
    showOpenDialog: mockShowOpenDialog,
  },
  app: {
    getPath: vi.fn(() => 'C:/Users/driver/Documents'),
  },
}));

vi.mock('node:fs/promises', () => ({
  readFile: mockReadFile,
}));

import { setupLapTraceBridge } from './lapTraceBridge';
import {
  sessionBestLapFromRecord,
  sessionBestLapHolder,
  sessionBestLapRecord,
} from '../services/sessionBestLapStore';

const call = (channel: string, ...args: unknown[]) => {
  const handler = handlers.get(channel);
  if (!handler) throw new Error(`No handler registered for ${channel}`);
  return handler({}, ...args);
};

const validRecord = (n = 4) => ({
  schemaVersion: 2,
  source: { kind: 'best', label: 'Personal Best', importedAt: 1000 },
  trackId: 1,
  trackConfigName: 'Grand Prix',
  carPath: 'car1',
  trackLengthM: n * 5,
  lapTimeSec: 90,
  samples: {
    length: n,
    distanceM: Float32Array.from({ length: n }, (_, i) => i * 5),
    timeSec: Float32Array.from({ length: n }, (_, i) => i * 0.1),
    throttle: new Float32Array(n),
    brake: new Float32Array(n),
    speed: new Float32Array(n),
    gear: new Float32Array(n),
    absActive: new Float32Array(n),
  },
  recordedAt: 1000,
});

describe('lapTraceBridge', () => {
  beforeEach(() => {
    handlers.clear();
    mockLoggerInfo.mockReset();
    mockLoggerWarn.mockReset();
    mockLoggerError.mockReset();
    mockGetLapTrace.mockReset();
    mockSaveLapTrace.mockReset();
    mockClearLapTrace.mockReset();
    mockShowOpenDialog.mockReset();
    mockReadFile.mockReset();
    mockGetGarage61LastFolder.mockReset();
    mockSetGarage61LastFolder.mockReset();
    mockGetGarage61SearchSession.mockReset();
    mockGetActiveSimulator.mockReset();
    mockGetActiveSimulator.mockReturnValue('iracing');
    setupLapTraceBridge();
  });

  it('registers every channel', () => {
    expect([...handlers.keys()].sort()).toEqual([
      'lapTrace:clear',
      'lapTrace:clearSessionBest',
      'lapTrace:fetchFromGarage61',
      'lapTrace:get',
      'lapTrace:getCurrentBestLapInfo',
      'lapTrace:getDetectedCorners',
      'lapTrace:getGarage61SearchInfo',
      'lapTrace:getSessionBestLap',
      'lapTrace:pickAndParseIbt',
      'lapTrace:pickGarage61Csv',
      'lapTrace:requestClearOptimalLap',
      'lapTrace:save',
      'lapTrace:saveDetectedCorners',
    ]);
  });

  describe('detected corners', () => {
    const record = {
      schemaVersion: 1,
      trackConfigName: 'Full',
      trackLengthM: 4000,
      laps: 3,
      corners: [{ brakeM: 500, slowestM: 620, laps: 3 }],
    };
    const save = (...args: unknown[]) =>
      handlers.get('lapTrace:saveDetectedCorners')?.({}, ...args);

    it('saves and reads a valid list', async () => {
      await save(12, 'car', record);
      expect(mockSaveDetectedCorners).toHaveBeenCalledWith(12, 'car', record);

      mockGetDetectedCorners.mockResolvedValue(record);
      await expect(
        handlers.get('lapTrace:getDetectedCorners')?.({}, 12, 'car')
      ).resolves.toEqual(record);
    });

    it.each([
      ['no track', 0, 'car', record],
      ['no car', 12, '', record],
      ['another schema', 12, 'car', { ...record, schemaVersion: 2 }],
      ['no track length', 12, 'car', { ...record, trackLengthM: 0 }],
      [
        'a corner without a position',
        12,
        'car',
        { ...record, corners: [{ brakeM: Number.NaN, slowestM: 1, laps: 1 }] },
      ],
      [
        'too many corners',
        12,
        'car',
        { ...record, corners: Array(257).fill(record.corners[0]) },
      ],
    ])('refuses a list with %s', async (_name, trackId, carPath, value) => {
      await expect(save(trackId, carPath, value)).rejects.toThrow(TypeError);
      expect(mockSaveDetectedCorners).not.toHaveBeenCalled();
    });
  });

  describe('lapTrace:getGarage61SearchInfo', () => {
    /** A session on iRacing track 418 in iRacing car 194. */
    const sessionOn = (trackId: number, carId: number) => ({
      getLatestSessionData: () => ({
        WeekendInfo: { TrackID: trackId },
        DriverInfo: {
          DriverCarIdx: 0,
          Drivers: [{ CarIdx: 0, CarID: carId }],
        },
      }),
    });

    const setupWith = (overlayManager: unknown) =>
      setupLapTraceBridge(
        overlayManager as Parameters<typeof setupLapTraceBridge>[0]
      );

    it("translates the session's ids into Garage 61's own", async () => {
      setupWith(sessionOn(418, 194));

      // iRacing 418/194 is Garage 61 318/178. Returning the iRacing numbers
      // would silently link to a different track and car.
      expect(await call('lapTrace:getGarage61SearchInfo')).toEqual({
        trackId: 318,
        carId: 178,
      });
    });

    it('falls back to the persisted session when iRacing is inactive', async () => {
      mockGetGarage61SearchSession.mockResolvedValue({
        trackId: 418,
        carId: 194,
      });

      expect(await call('lapTrace:getGarage61SearchInfo')).toEqual({
        trackId: 318,
        carId: 178,
      });
    });

    it('returns null for a track Garage 61 does not list', async () => {
      setupWith(sessionOn(999999, 194));

      // A track newer than the bundled table. Half a link is worse than none:
      // the caller falls back to the unfiltered search.
      expect(await call('lapTrace:getGarage61SearchInfo')).toBeNull();
    });

    it('returns null for a car Garage 61 does not list', async () => {
      setupWith(sessionOn(418, 999999));

      expect(await call('lapTrace:getGarage61SearchInfo')).toBeNull();
    });

    it('logs a combination without an id once, not on every poll', async () => {
      setupWith(sessionOn(999999, 194));

      await call('lapTrace:getGarage61SearchInfo');
      await call('lapTrace:getGarage61SearchInfo');

      expect(mockLoggerInfo).toHaveBeenCalledTimes(1);
    });

    it('does not look anything up while LMU is the simulator', async () => {
      mockGetActiveSimulator.mockReturnValue('lmu');
      // Ids that would resolve, live and stored: only the simulator rules
      // them out.
      mockGetGarage61SearchSession.mockResolvedValue({
        trackId: 418,
        carId: 194,
      });
      setupWith(sessionOn(418, 194));

      expect(await call('lapTrace:getGarage61SearchInfo')).toBeNull();
      expect(mockGetGarage61SearchSession).not.toHaveBeenCalled();
      expect(mockLoggerInfo).not.toHaveBeenCalled();
    });

    it('returns null when nothing is being driven and nothing was stored', async () => {
      mockGetGarage61SearchSession.mockResolvedValue(null);
      setupWith({ getLatestSessionData: () => undefined });

      expect(await call('lapTrace:getGarage61SearchInfo')).toBeNull();
    });
  });

  describe('lapTrace:getCurrentBestLapInfo', () => {
    it('returns null when no session is active', async () => {
      // setup ran with no overlayManager, so there is no live session.
      expect(await call('lapTrace:getCurrentBestLapInfo')).toBeNull();
    });

    it('reports the live track/car and whether a best is stored', async () => {
      const overlayManager = {
        getLatestSessionData: () => ({
          WeekendInfo: { TrackID: 18, TrackDisplayName: 'Spa' },
          DriverInfo: {
            DriverCarIdx: 0,
            Drivers: [{ CarIdx: 0, CarPath: 'mycar', CarScreenName: 'My Car' }],
          },
        }),
      };
      mockGetLapTrace.mockImplementation((_trackId, _carRef, kind) =>
        kind === 'best' ? validRecord() : null
      );
      setupLapTraceBridge(
        overlayManager as unknown as Parameters<typeof setupLapTraceBridge>[0]
      );

      expect(await call('lapTrace:getCurrentBestLapInfo')).toEqual({
        trackId: 18,
        carPath: 'mycar',
        trackName: 'Spa',
        carName: 'My Car',
        hasBest: true,
        hasSessionBest: false,
        sessionBestKey: '18:path:mycar@',
        hasOptimal: false,
      });
      expect(mockGetLapTrace).toHaveBeenCalledWith(18, 'mycar', 'best');
    });

    it('reports whether an optimal lap is stored for the live track/car', async () => {
      const overlayManager = {
        getLatestSessionData: () => ({
          WeekendInfo: { TrackID: 18, TrackDisplayName: 'Spa' },
          DriverInfo: {
            DriverCarIdx: 0,
            Drivers: [{ CarIdx: 0, CarPath: 'mycar', CarScreenName: 'My Car' }],
          },
        }),
      };
      mockGetLapTrace.mockImplementation((_trackId, _carRef, kind) =>
        kind === 'optimal' ? validRecord() : null
      );
      setupLapTraceBridge(
        overlayManager as unknown as Parameters<typeof setupLapTraceBridge>[0]
      );

      expect(await call('lapTrace:getCurrentBestLapInfo')).toMatchObject({
        hasBest: false,
        hasOptimal: true,
      });
      expect(mockGetLapTrace).toHaveBeenCalledWith(18, 'mycar', 'optimal');
    });

    it("reads the live car's saved session best when the holder is on another car", async () => {
      sessionBestLapHolder.clear();
      sessionBestLapHolder.enterSession({
        id: '18:path:othercar@',
        trackId: 18,
        carRef: 'path:othercar@',
      });
      const overlayManager = {
        getLatestSessionData: () => ({
          WeekendInfo: { TrackID: 18, TrackDisplayName: 'Spa' },
          DriverInfo: {
            DriverCarIdx: 0,
            Drivers: [{ CarIdx: 0, CarPath: 'mycar' }],
          },
        }),
      };
      mockGetLapTrace.mockImplementation((_trackId, carRef, kind) =>
        kind === 'session' && carRef === 'path:mycar@' ? validRecord() : null
      );
      setupLapTraceBridge(
        overlayManager as unknown as Parameters<typeof setupLapTraceBridge>[0]
      );

      expect(await call('lapTrace:getCurrentBestLapInfo')).toMatchObject({
        hasSessionBest: true,
        sessionBestKey: '18:path:mycar@',
      });
      expect(mockGetLapTrace).toHaveBeenCalledWith(
        18,
        'path:mycar@',
        'session'
      );
      sessionBestLapHolder.clear();
    });

    it('reports hasBest false when nothing is stored for the car/track', async () => {
      const overlayManager = {
        getLatestSessionData: () => ({
          WeekendInfo: { TrackID: 18, TrackName: 'spa' },
          DriverInfo: {
            DriverCarIdx: 0,
            Drivers: [{ CarIdx: 0, CarPath: 'mycar' }],
          },
        }),
      };
      mockGetLapTrace.mockReturnValue(null);
      setupLapTraceBridge(
        overlayManager as unknown as Parameters<typeof setupLapTraceBridge>[0]
      );

      expect(await call('lapTrace:getCurrentBestLapInfo')).toMatchObject({
        trackName: 'spa',
        hasBest: false,
      });
    });
  });

  describe('lapTrace:requestClearOptimalLap', () => {
    const listen = (sessionCarPath: string) => {
      const publishMessage = vi.fn();
      setupLapTraceBridge({
        getLatestSessionData: () => ({
          WeekendInfo: { TrackID: 7 },
          DriverInfo: {
            DriverCarIdx: 0,
            Drivers: [{ CarIdx: 0, CarPath: sessionCarPath }],
          },
        }),
        publishMessage,
      } as unknown as Parameters<typeof setupLapTraceBridge>[0]);
      const request = (key: unknown) =>
        call('lapTrace:requestClearOptimalLap', key) as Promise<boolean>;
      return { request, publishMessage };
    };

    beforeEach(() => {
      mockClearLapTrace.mockReset();
      mockClearLapTrace.mockResolvedValue(undefined);
    });

    it('clears the confirmed track and car, then tells every window which', async () => {
      let finishClear: () => void = () => undefined;
      mockClearLapTrace.mockImplementation(
        () =>
          new Promise<void>((resolve) => {
            finishClear = resolve;
          })
      );
      const { request, publishMessage } = listen('ferrari296gt3');
      const key = { trackId: 7, carPath: 'ferrari296gt3' };

      const answer = request(key);
      await Promise.resolve();
      expect(publishMessage).not.toHaveBeenCalled();

      finishClear();
      expect(await answer).toBe(true);

      expect(mockClearLapTrace).toHaveBeenCalledWith(
        7,
        'ferrari296gt3',
        'optimal'
      );
      expect(publishMessage).toHaveBeenCalledWith(
        'lapTrace:clearOptimalLap',
        key
      );
    });

    it('clears the confirmed car even after the session moved to another', async () => {
      const { request } = listen('porsche992gt3r');

      await request({ trackId: 7, carPath: 'ferrari296gt3' });

      expect(mockClearLapTrace).toHaveBeenCalledOnce();
      expect(mockClearLapTrace).toHaveBeenCalledWith(
        7,
        'ferrari296gt3',
        'optimal'
      );
    });

    it('refuses a reset without a valid track and car', async () => {
      const { request, publishMessage } = listen('ferrari296gt3');

      expect(await request(undefined)).toBe(false);
      expect(await request({ trackId: 0, carPath: 'ferrari296gt3' })).toBe(
        false
      );
      expect(await request({ trackId: 7, carPath: '' })).toBe(false);

      expect(mockClearLapTrace).not.toHaveBeenCalled();
      expect(publishMessage).not.toHaveBeenCalled();
    });
  });

  describe('lapTrace:requestClearOptimalLap when storage refuses', () => {
    it('answers false and tells no window to reset', async () => {
      mockClearLapTrace.mockReset();
      mockClearLapTrace.mockRejectedValue(new Error('old file unreadable'));
      const publishMessage = vi.fn();
      setupLapTraceBridge({
        getLatestSessionData: () => undefined,
        publishMessage,
      } as unknown as Parameters<typeof setupLapTraceBridge>[0]);

      expect(
        await call('lapTrace:requestClearOptimalLap', {
          trackId: 7,
          carPath: 'ferrari296gt3',
        })
      ).toBe(false);
      expect(publishMessage).not.toHaveBeenCalled();
    });
  });

  describe('lapTrace:get', () => {
    it('forwards a valid request to storage', async () => {
      mockGetLapTrace.mockResolvedValue(null);
      await call('lapTrace:get', 1, 'car1', 'best');
      expect(mockGetLapTrace).toHaveBeenCalledWith(1, 'car1', 'best');
    });

    it('rejects a non-numeric track id', async () => {
      await expect(call('lapTrace:get', '1', 'car1', 'best')).rejects.toThrow(
        TypeError
      );
    });

    it('rejects a non-string car path', async () => {
      await expect(call('lapTrace:get', 1, 42, 'best')).rejects.toThrow(
        TypeError
      );
    });

    it('rejects a source outside the allowlist', async () => {
      await expect(call('lapTrace:get', 1, 'car1', 'other')).rejects.toThrow(
        TypeError
      );
    });

    it('returns null instead of throwing when storage fails', async () => {
      mockGetLapTrace.mockRejectedValue(new Error('disk on fire'));
      expect(await call('lapTrace:get', 1, 'car1', 'best')).toBeNull();
      expect(mockLoggerWarn).toHaveBeenCalled();
    });
  });

  describe('lapTrace:get when the file cannot be read', () => {
    beforeEach(() => {
      mockGetLapTrace.mockReset();
      mockGetLapTrace.mockRejectedValue(new Error('EIO'));
    });

    it('answers null for a display read', async () => {
      expect(await call('lapTrace:get', 1, 'car', 'best')).toBeNull();
    });

    it('fails a strict read, so the caller knows nothing was confirmed', async () => {
      await expect(
        call('lapTrace:get', 1, 'car', 'best', { strict: true })
      ).rejects.toThrow('EIO');
    });
  });

  describe('lapTrace:save', () => {
    it('forwards a valid record to storage', async () => {
      const record = validRecord();
      await call('lapTrace:save', 1, 'car1', 'best', record);
      expect(mockSaveLapTrace).toHaveBeenCalledWith(1, 'car1', 'best', record);
    });

    it('accepts plain arrays, as they arrive after IPC serialisation', async () => {
      const base = validRecord();
      const record = {
        ...base,
        samples: {
          length: 4,
          distanceM: [0, 5, 10, 15],
          timeSec: [0, 0.1, 0.2, 0.3],
          throttle: [0, 0, 0, 0],
          brake: [0, 0, 0, 0],
          speed: [0, 0, 0, 0],
          gear: [0, 0, 0, 0],
          absActive: [0, 0, 0, 0],
        },
      };
      await expect(
        call('lapTrace:save', 1, 'car1', 'best', record)
      ).resolves.not.toThrow();
    });

    it('rejects a record whose sample arrays do not match samples.length', async () => {
      const record = validRecord();
      record.samples.throttle = new Float32Array(3);
      await expect(
        call('lapTrace:save', 1, 'car1', 'best', record)
      ).rejects.toThrow(TypeError);
    });

    it('rejects a record missing a sample field', async () => {
      const record = validRecord() as Record<string, unknown>;
      (record.samples as Record<string, unknown>).gear = undefined;
      await expect(
        call('lapTrace:save', 1, 'car1', 'best', record)
      ).rejects.toThrow(TypeError);
    });

    it('rejects a non-finite distance — the axis every search walks', async () => {
      const record = validRecord();
      record.samples.distanceM = Float32Array.from([0, Number.NaN, 10, 15]);
      await expect(
        call('lapTrace:save', 1, 'car1', 'best', record)
      ).rejects.toThrow(TypeError);
    });

    it('rejects a record from another schema version', async () => {
      await expect(
        call('lapTrace:save', 1, 'car1', 'best', {
          ...validRecord(),
          schemaVersion: 1,
        })
      ).rejects.toThrow(TypeError);
    });

    it('rejects a non-object payload', async () => {
      await expect(
        call('lapTrace:save', 1, 'car1', 'best', null)
      ).rejects.toThrow(TypeError);
    });

    it('rejects a lap with fewer than two samples', async () => {
      await expect(
        call('lapTrace:save', 1, 'car1', 'best', validRecord(1))
      ).rejects.toThrow(TypeError);
    });

    it('rejects a non-positive track length', async () => {
      await expect(
        call('lapTrace:save', 1, 'car1', 'best', {
          ...validRecord(),
          trackLengthM: 0,
        })
      ).rejects.toThrow(TypeError);
    });
  });

  describe('lapTrace:clear', () => {
    it('forwards a valid request', async () => {
      await call('lapTrace:clear', 1, 'car1', 'manual');
      expect(mockClearLapTrace).toHaveBeenCalledWith(1, 'car1', 'manual');
    });

    it('validates its arguments', async () => {
      await expect(call('lapTrace:clear', 1, 'car1', 'nope')).rejects.toThrow(
        TypeError
      );
    });
  });

  describe('lapTrace:pickAndParseIbt', () => {
    it('returns null when the user cancels the dialog', async () => {
      mockShowOpenDialog.mockResolvedValue({ canceled: true, filePaths: [] });

      expect(await call('lapTrace:pickAndParseIbt')).toBeNull();
      expect(mockParseIbtFile).not.toHaveBeenCalled();
      expect(mockSetIbtLastFolder).not.toHaveBeenCalled();
    });

    it('parses the chosen file and remembers its folder', async () => {
      mockShowOpenDialog.mockResolvedValue({
        canceled: false,
        filePaths: ['C:/laps/spa/coach.ibt'],
      });
      const result = { fileName: 'coach.ibt', lapNumber: 3, lapTimeSec: 90 };
      mockParseIbtFile.mockResolvedValue(result);

      expect(await call('lapTrace:pickAndParseIbt')).toBe(result);
      expect(mockParseIbtFile).toHaveBeenCalledWith('C:/laps/spa/coach.ibt');
      expect(mockSetIbtLastFolder).toHaveBeenCalledWith('C:/laps/spa');
    });

    it('hands over a code for the window to word when parsing fails', async () => {
      mockShowOpenDialog.mockResolvedValue({
        canceled: false,
        filePaths: ['C:/laps/broken.ibt'],
      });
      const { IbtImportError } = await import('../ibt/ibtErrors');
      mockParseIbtFile.mockRejectedValue(
        new IbtImportError('missing-channels', 'Missing: Speed', {
          channels: 'Speed',
        })
      );

      expect(await call('lapTrace:pickAndParseIbt')).toEqual({
        error: 'missing-channels',
        values: { channels: 'Speed' },
      });
      expect(mockLoggerWarn).toHaveBeenCalledWith(
        expect.stringContaining('Missing: Speed')
      );
    });

    it('keeps the message of an unexpected error in the log', async () => {
      mockShowOpenDialog.mockResolvedValue({
        canceled: false,
        filePaths: ['C:/laps/broken.ibt'],
      });
      mockParseIbtFile.mockRejectedValue(new Error('EIO: C:/laps'));

      expect(await call('lapTrace:pickAndParseIbt')).toEqual({
        error: 'failed',
      });
    });
  });

  describe('not-yet-implemented sources', () => {
    it('validates Garage 61 arguments before rejecting', () => {
      expect(() => call('lapTrace:fetchFromGarage61', 1, 'car1', 99)).toThrow(
        TypeError
      );
      expect(mockLoggerWarn).not.toHaveBeenCalled();
    });

    it('rejects the Garage 61 fetch with a clear message', () => {
      expect(() =>
        call('lapTrace:fetchFromGarage61', 1, 'car1', 'lap-123')
      ).toThrow(/not implemented yet/i);
      expect(mockLoggerWarn).toHaveBeenCalled();
    });
  });

  describe('lapTrace:pickGarage61Csv', () => {
    it('returns null when the user cancels the dialog', async () => {
      mockShowOpenDialog.mockResolvedValue({ canceled: true, filePaths: [] });

      expect(await call('lapTrace:pickGarage61Csv')).toBeNull();
      expect(mockReadFile).not.toHaveBeenCalled();
    });

    it('does not remember a folder when the dialog is cancelled', async () => {
      mockShowOpenDialog.mockResolvedValue({ canceled: true, filePaths: [] });

      await call('lapTrace:pickGarage61Csv');

      expect(mockSetGarage61LastFolder).not.toHaveBeenCalled();
    });

    it('opens the dialog at the previously used folder', async () => {
      mockGetGarage61LastFolder.mockReturnValue('C:/Users/driver/Downloads');
      mockShowOpenDialog.mockResolvedValue({ canceled: true, filePaths: [] });

      await call('lapTrace:pickGarage61Csv');

      expect(mockShowOpenDialog).toHaveBeenCalledWith(
        expect.objectContaining({ defaultPath: 'C:/Users/driver/Downloads' })
      );
    });

    it('omits defaultPath when no folder has been remembered yet', async () => {
      mockGetGarage61LastFolder.mockReturnValue(undefined);
      mockShowOpenDialog.mockResolvedValue({ canceled: true, filePaths: [] });

      await call('lapTrace:pickGarage61Csv');

      const options = mockShowOpenDialog.mock.calls[0][0];
      expect(options).not.toHaveProperty('defaultPath');
    });

    it('remembers the folder of the picked file for next time', async () => {
      mockShowOpenDialog.mockResolvedValue({
        canceled: false,
        filePaths: ['C:/Users/driver/Downloads/Garage 61 - lap.csv'],
      });
      mockReadFile.mockResolvedValue('Speed,LapDistPct\n1,0.1\n');

      await call('lapTrace:pickGarage61Csv');

      expect(mockSetGarage61LastFolder).toHaveBeenCalledWith(
        'C:/Users/driver/Downloads'
      );
    });

    it('still remembers the folder when the read afterwards fails', async () => {
      mockShowOpenDialog.mockResolvedValue({
        canceled: false,
        filePaths: ['C:/Users/driver/Downloads/secret/lap.csv'],
      });
      mockReadFile.mockRejectedValue(new Error('disk on fire'));

      await call('lapTrace:pickGarage61Csv');

      expect(mockSetGarage61LastFolder).toHaveBeenCalledWith(
        'C:/Users/driver/Downloads/secret'
      );
    });

    it('returns the file name and contents on success', async () => {
      mockShowOpenDialog.mockResolvedValue({
        canceled: false,
        filePaths: ['C:/Users/driver/Downloads/Garage 61 - lap.csv'],
      });
      mockReadFile.mockResolvedValue('Speed,LapDistPct\n1,0.1\n');

      const result = await call('lapTrace:pickGarage61Csv');

      expect(result).toEqual({
        fileName: 'Garage 61 - lap.csv',
        csvText: 'Speed,LapDistPct\n1,0.1\n',
      });
    });

    it('hands over a code and logs only the basename on a read failure', async () => {
      mockShowOpenDialog.mockResolvedValue({
        canceled: false,
        filePaths: ['C:/Users/driver/Downloads/secret/lap.csv'],
      });
      mockReadFile.mockRejectedValue(new Error('disk on fire'));

      expect(await call('lapTrace:pickGarage61Csv')).toEqual({
        error: 'csv-unreadable',
      });
      expect(mockLoggerError).toHaveBeenCalledWith(
        expect.stringContaining('lap.csv'),
        expect.any(Error)
      );
    });
  });

  describe('lapTrace:getSessionBestLap', () => {
    const lap = {
      carIdx: 30,
      driverName: 'Alice',
      carName: 'Ferrari 488 GTE EVO',
      lapTimeSec: 79.871,
      trackId: 42,
      trackConfigName: 'Full',
      carPath: 'ferrari_488_30',
      trackLengthM: 4083.5,
      samples: {
        length: 0,
        distanceM: new Float32Array(),
        timeSec: new Float32Array(),
        throttle: new Float32Array(),
        brake: new Float32Array(),
        speed: new Float32Array(),
        gear: new Float32Array(),
        absActive: new Float32Array(),
      },
      recordedAt: 1000,
    };

    it('returns null before a session best exists', async () => {
      sessionBestLapHolder.clear();
      expect(await call('lapTrace:getSessionBestLap')).toBeNull();
    });

    it('serves the held lap as a session reference record', async () => {
      mockGetLapTrace.mockResolvedValue(null);
      mockSaveLapTrace.mockResolvedValue(undefined);
      sessionBestLapHolder.enterSession({
        id: 's',
        trackId: 42,
        carRef: 'model:Ferrari@Full',
      });
      sessionBestLapHolder.offer('s', lap);

      expect(await call('lapTrace:getSessionBestLap')).toEqual(
        sessionBestLapRecord(lap)
      );
      expect(sessionBestLapRecord(lap)).toMatchObject({
        source: { kind: 'session', label: 'Session Best', driver: 'Alice' },
        lapTimeSec: 79.871,
        trackLengthM: 4083.5,
      });
      expect(mockGetLapTrace).toHaveBeenCalledWith(
        42,
        'model:Ferrari@Full',
        'session'
      );
      expect(mockSaveLapTrace).toHaveBeenCalledWith(
        42,
        'model:Ferrari@Full',
        'session',
        sessionBestLapRecord(lap)
      );
      sessionBestLapHolder.clear();
    });

    const ferrariAtFull = {
      getLatestSessionData: () => ({
        WeekendInfo: { TrackID: 42, TrackConfigName: 'Full' },
        DriverInfo: {
          DriverCarIdx: 0,
          Drivers: [{ CarIdx: 0, CarModel: 'Ferrari', CarPath: 'ferrari' }],
        },
      }),
    } as unknown as Parameters<typeof setupLapTraceBridge>[0];
    const ferrariKey = '42:model:Ferrari@Full';

    it('clears the session best, in memory and on disk', async () => {
      setupLapTraceBridge(ferrariAtFull);
      mockGetLapTrace.mockResolvedValue(null);
      mockSaveLapTrace.mockResolvedValue(undefined);
      mockClearLapTrace.mockResolvedValue(undefined);
      sessionBestLapHolder.enterSession({
        id: ferrariKey,
        trackId: 42,
        carRef: 'model:Ferrari@Full',
      });
      sessionBestLapHolder.offer(ferrariKey, lap);

      expect(await call('lapTrace:clearSessionBest', ferrariKey)).toBe(true);
      expect(await call('lapTrace:getSessionBestLap')).toBeNull();
      expect(mockClearLapTrace).toHaveBeenCalledWith(
        42,
        'model:Ferrari@Full',
        'session'
      );
      sessionBestLapHolder.clear();
    });

    it('keeps the session best when the requested key is not the live one', async () => {
      setupLapTraceBridge(ferrariAtFull);
      mockGetLapTrace.mockResolvedValue(null);
      mockSaveLapTrace.mockResolvedValue(undefined);
      sessionBestLapHolder.enterSession({
        id: ferrariKey,
        trackId: 42,
        carRef: 'model:Ferrari@Full',
      });
      sessionBestLapHolder.offer(ferrariKey, lap);

      expect(
        await call('lapTrace:clearSessionBest', '42:model:Porsche@Full')
      ).toBe(false);
      expect(await call('lapTrace:clearSessionBest')).toBe(false);
      expect(mockClearLapTrace).not.toHaveBeenCalled();
      expect(await call('lapTrace:getSessionBestLap')).not.toBeNull();
      sessionBestLapHolder.clear();
    });

    it("clears the live car's saved session best when the holder is on another car", async () => {
      setupLapTraceBridge(ferrariAtFull);
      sessionBestLapHolder.clear();
      sessionBestLapHolder.enterSession({
        id: '42:model:Porsche@Full',
        trackId: 42,
        carRef: 'model:Porsche@Full',
      });
      mockGetLapTrace.mockImplementation((_trackId, carRef, kind) =>
        kind === 'session' && carRef === 'model:Ferrari@Full'
          ? sessionBestLapRecord(lap)
          : null
      );
      mockClearLapTrace.mockResolvedValue(undefined);

      expect(await call('lapTrace:clearSessionBest', ferrariKey)).toBe(true);
      expect(mockClearLapTrace).toHaveBeenCalledWith(
        42,
        'model:Ferrari@Full',
        'session'
      );
      sessionBestLapHolder.clear();
    });

    it('reports a failed read of the saved session best instead of an empty slot', async () => {
      setupLapTraceBridge(ferrariAtFull);
      sessionBestLapHolder.clear();
      mockGetLapTrace.mockRejectedValue(new Error('EACCES'));

      await expect(
        call('lapTrace:clearSessionBest', ferrariKey)
      ).rejects.toThrow('EACCES');
      expect(mockClearLapTrace).not.toHaveBeenCalled();
    });

    it('does not delete a saved session best during an LMU replay', async () => {
      setupLapTraceBridge(ferrariAtFull);
      sessionBestLapHolder.clear();
      mockGetLapTrace.mockResolvedValue(sessionBestLapRecord(lap));
      vi.stubEnv('IRDASHIES_LMU_REPLAY', '1');
      try {
        expect(await call('lapTrace:clearSessionBest', ferrariKey)).toBe(false);
      } finally {
        vi.unstubAllEnvs();
      }
      expect(mockClearLapTrace).not.toHaveBeenCalled();
    });

    it('reports a failed delete instead of success', async () => {
      setupLapTraceBridge(ferrariAtFull);
      sessionBestLapHolder.clear();
      mockGetLapTrace.mockResolvedValue(null);
      mockSaveLapTrace.mockResolvedValue(undefined);
      mockClearLapTrace.mockRejectedValue(new Error('disk'));
      sessionBestLapHolder.enterSession({
        id: ferrariKey,
        trackId: 42,
        carRef: 'model:Ferrari@Full',
      });
      await Promise.resolve();
      sessionBestLapHolder.offer(ferrariKey, lap);

      await expect(
        call('lapTrace:clearSessionBest', ferrariKey)
      ).rejects.toThrow('disk');
      expect(await call('lapTrace:getSessionBestLap')).not.toBeNull();
      sessionBestLapHolder.clear();
    });

    it('reads a stored record back as a session best lap', () => {
      const withSamples = {
        ...lap,
        samples: { ...lap.samples, length: 2 },
      };
      expect(
        sessionBestLapFromRecord(sessionBestLapRecord(withSamples))
      ).toEqual({ ...withSamples, carIdx: -1 });
      expect(sessionBestLapFromRecord(sessionBestLapRecord(lap))).toBeNull();
    });
  });
});
