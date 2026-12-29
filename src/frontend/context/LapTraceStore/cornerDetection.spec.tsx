import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  ChannelBridge,
  DetectedCornersRecord,
  LapTraceBridge,
  LapTraceRecord,
  LapTraceSampleSnapshot,
  LapTraceSource,
  LmuTrackMap,
  Session,
} from '@irdashies/types';
import { importedLapSlots } from '@irdashies/utils/lapTrace/importedLapSlots';
import { effectiveReferenceSource } from '../../domain/lapTrace/effectiveReferenceSource';
import { useOptimalLapAvailable } from '../../domain/lapTrace/useOptimalLapAvailable';
import { useLastCornerComparison } from '../../components/LapTrace/hooks/useLastCornerComparison';
import { makeSyntheticLapTrace } from '../../domain/lapTrace/syntheticLap';
import { useSessionStore } from '../SessionStore/SessionStore';
import { stadiumMap } from '../../domain/track/stadiumMapFixture';
import { runPendingLapTraceWork, useLapTraceStore } from './LapTraceStore';
import { useLapTraceRecorder } from './useLapTraceRecorder';

vi.mock('@irdashies/utils/logger', () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const TRACK_M = 4000;
const CORNERS = [1000, 2500];
/** No iRacing track: there is no map to take the corners from. */
const NO_MAP_ID = 900001;

/** What is on disk: it outlives the recorder, as it does the app. */
let laps: Map<string, LapTraceRecord>;
let corners: Map<string, DetectedCornersRecord>;
let bridge: LapTraceBridge;
const readCorners =
  vi.fn<
    (trackId: number, carPath: string) => Promise<DetectedCornersRecord | null>
  >();
let deliver: ((sample: LapTraceSampleSnapshot) => void)[];
let clock: number;
let lastLapTime: number;
let incidentCount: number;
let version = 0;

const settle = () =>
  act(async () => {
    runPendingLapTraceWork();
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  });

const setSession = ({
  trackName = 'no such track',
  carPath = 'gt3',
  trackId = NO_MAP_ID,
  subSessionId = 3,
  lmuMap = undefined as LmuTrackMap | undefined,
} = {}) =>
  act(async () => {
    useSessionStore.setState({
      session: {
        WeekendInfo: {
          TrackName: trackName,
          TrackID: trackId,
          SubSessionID: subSessionId,
          TrackLength: `${TRACK_M / 1000} km`,
          TrackConfigName: 'Full',
        },
        DriverInfo: {
          DriverCarIdx: 0,
          Drivers: [{ CarIdx: 0, CarPath: carPath }],
        },
        LmuTrackMap: lmuMap,
      } as unknown as Session,
    });
  });

const send = (sample: Partial<LapTraceSampleSnapshot>) => {
  const full: LapTraceSampleSnapshot = {
    sessionTime: clock,
    lapDistPct: 0,
    throttle: 1,
    brake: 0,
    speed: 60,
    gear: 4,
    brakeAbsActive: false,
    onPitRoad: false,
    isOnTrack: true,
    sessionNum: 0,
    lastLapTime,
    lapCompleted: 0,
    incidentCount,
    simLapInvalidated: false,
    offTrack: false,
    trackLimitsPoints: 0,
    ...sample,
    version: ++version,
  };
  for (const callback of [...deliver]) callback(full);
};

/** Where the car is on its lap, and when that lap started. */
let positionM: number;
let lapStart: number;
let lapsDriven: number;

/** To the end of the lap being driven, then a second into the next one. */
const drive = async (
  apexesM: number[],
  {
    topSpeedMs = 60,
    incidents = 0,
    onLine = undefined as (() => Promise<void>) | undefined,
  } = {}
) => {
  const { samples } = makeSyntheticLapTrace({
    trackLengthM: TRACK_M,
    sampleSpacingM: 2,
    cornerApexesM: apexesM,
    apexSpeedsMs: [40],
    topSpeedMs,
  });
  act(() => {
    for (let i = 1; i < samples.length; i += 1) {
      if (samples.distanceM[i] <= positionM) continue;
      clock += samples.timeSec[i] - samples.timeSec[i - 1];
      if (samples.distanceM[i] === 600) incidentCount += incidents;
      send({
        lapDistPct: samples.distanceM[i] / TRACK_M,
        throttle: samples.throttle[i],
        brake: samples.brake[i],
        speed: samples.speed[i],
      });
    }
  });
  lapsDriven += 1;
  for (positionM = 1; positionM < 70; positionM += 2) {
    clock += 2 / topSpeedMs;
    act(() => {
      if (positionM === 1) {
        // The official time arrives a few frames later, and no two are equal.
        const lapTimeSec = clock - lapStart + lapsDriven * 1e-4;
        lapStart = clock;
        send({ lapDistPct: positionM / TRACK_M });
        lastLapTime = lapTimeSec;
      } else {
        send({ lapDistPct: positionM / TRACK_M });
      }
    });
    if (positionM === 1) await onLine?.();
    await settle();
  }
};

const mount = async (source: LapTraceSource = 'best') => {
  const view = renderHook(() => {
    const available = useOptimalLapAvailable();
    useLapTraceRecorder(effectiveReferenceSource(source, 'iracing', available));
    return useLastCornerComparison(true, 'name');
  });
  await settle();
  return view;
};

const state = () => useLapTraceStore.getState();
const slowest = () =>
  state().detectedCorners.map(({ slowestM }) => Math.round(slowestM / 10) * 10);

describe('corner detection while driving', () => {
  beforeEach(async () => {
    laps = new Map();
    corners = new Map();
    readCorners.mockReset();
    readCorners.mockImplementation(
      async (id, car) => corners.get(`${id}:${car}`) ?? null
    );
    bridge = {
      getLapTrace: vi.fn(
        async (id, car, kind) => laps.get(`${id}:${car}:${kind}`) ?? null
      ),
      saveLapTrace: vi.fn(async (id, car, kind, record) => {
        laps.set(`${id}:${car}:${kind}`, record);
      }),
      clearLapTrace: vi.fn(async (id, car, kind) => {
        laps.delete(`${id}:${car}:${kind}`);
      }),
      getDetectedCorners: readCorners,
      saveDetectedCorners: vi.fn(async (id, car, record) => {
        corners.set(`${id}:${car}`, structuredClone(record));
      }),
      onReferenceUpdated: () => () => undefined,
      onClearBestLap: () => () => undefined,
    } as unknown as LapTraceBridge;
    window.lapTraceBridge = bridge;
    deliver = [];
    window.channelBridge = {
      subscribe: (channel: string, callback: (value: unknown) => void) => {
        if (channel !== 'lap-trace.sample') return () => undefined;
        deliver.push(callback);
        return () => {
          deliver = deliver.filter((other) => other !== callback);
        };
      },
    } as unknown as ChannelBridge;
    clock = 100;
    lapStart = 100;
    positionM = 0;
    lapsDriven = 0;
    incidentCount = 0;
    lastLapTime = 0;
    state().reset();
    await setSession();
  });

  afterEach(() => {
    cleanup();
    delete window.lapTraceBridge;
    delete (window as { channelBridge?: ChannelBridge }).channelBridge;
    state().reset();
    useSessionStore.getState().resetSession();
  });

  it('finds the corners in three clean laps, then lists them as T1 and T2', async () => {
    const { result } = await mount();
    await drive(CORNERS);
    expect(state().detectionLaps).toBe(1);
    await drive(CORNERS);
    expect(state().detectionLaps).toBe(2);
    expect(slowest()).toEqual([]);

    await drive(CORNERS);
    expect(slowest()).toEqual(CORNERS);

    await drive(CORNERS);
    expect(result.current.map((entry) => entry.label)).toEqual(['T2', 'T1']);
    expect(result.current.every((entry) => entry.brakePointDeltaM === 0)).toBe(
      true
    );
  });

  /** An imported lap on disk that brakes for these corners. */
  const importLap = (
    apexesM: number[],
    kind: 'garage61' | 'manual',
    trackLengthM = TRACK_M
  ) => {
    const lap = makeSyntheticLapTrace({
      trackLengthM,
      sampleSpacingM: 2,
      cornerApexesM: apexesM,
      apexSpeedsMs: [40],
      topSpeedMs: 60,
    });
    const { trackId, carPath } = importedLapSlots[kind];
    laps.set(`${trackId}:${carPath}:${kind}`, {
      ...lap,
      trackId,
      trackConfigName: '',
      carPath,
      source: { ...lap.source, kind },
    });
  };
  const labels = (entries: { label: string }[]) =>
    entries.map((entry) => entry.label);

  it.each(['garage61', 'manual'] as const)(
    'lists the corners of an imported %s lap from the first lap',
    async (kind) => {
      importLap(CORNERS, kind);
      const { result } = await mount(kind);
      await drive(CORNERS);

      expect(labels(result.current)).toEqual(['T2', 'T1']);
      expect(
        result.current.every((entry) => entry.brakePointDeltaM === 0)
      ).toBe(true);
      // They are not the driver's: nothing of them is kept.
      expect(slowest()).toEqual([]);
      expect(corners.get('900001:gt3')).toMatchObject({ laps: 1 });
    }
  );

  it("lists the imported lap's corners until the driver's own are known", async () => {
    importLap([1000, 1800, 2500], 'garage61');
    const { result } = await mount('garage61');
    // 1800 is taken flat, and stays listed until the third clean lap.
    await drive(CORNERS);
    await drive(CORNERS);
    expect(labels(result.current).slice(0, 3)).toEqual(['T3', 'T2', 'T1']);

    await drive(CORNERS);
    expect(slowest()).toEqual(CORNERS);
    await drive(CORNERS);
    expect(labels(result.current)).toEqual(['T2', 'T1']);
  });

  it('leaves out the corners of an imported lap from another track', async () => {
    importLap(CORNERS, 'garage61', TRACK_M * 1.1);
    const other = await mount('garage61');
    await drive(CORNERS);
    expect(state().referenceLap).not.toBeNull();
    expect(other.result.current).toEqual([]);
  });

  it('takes an imported lap whose length is a little off', async () => {
    importLap(CORNERS, 'garage61', TRACK_M * 1.02);
    const { result } = await mount('garage61');
    await drive(CORNERS);
    expect(labels(result.current)).toEqual(['T2', 'T1']);
  });

  it('uses no imported lap that is not the chosen reference', async () => {
    importLap(CORNERS, 'garage61');
    const { result } = await mount('best');
    await drive(CORNERS);
    await drive(CORNERS);
    expect(result.current).toEqual([]);
  });

  it('carries on after a restart, unconfirmed laps included', async () => {
    const first = await mount();
    await drive(CORNERS);
    await drive(CORNERS);
    first.unmount();

    await mount();
    expect(state().detectionLaps).toBe(2);
    await drive(CORNERS);
    expect(slowest()).toEqual(CORNERS);
  });

  it('removes a corner taken without braking, on screen and on disk', async () => {
    await mount();
    for (let i = 0; i < 3; i += 1) await drive(CORNERS);
    await drive([1000]);

    expect(slowest()).toEqual([1000]);
    expect(corners.get('900001:gt3')?.corners).toHaveLength(1);
  });

  it('ignores laps over 107% of the best, and laps that are not clean', async () => {
    await mount();
    for (let i = 0; i < 3; i += 1) await drive(CORNERS);

    await drive([1000], { topSpeedMs: 45 });
    await drive([1000], { incidents: 1 });
    expect(slowest()).toEqual(CORNERS);
  });

  it('keeps one list per car, and keeps it through a new session', async () => {
    await mount();
    for (let i = 0; i < 3; i += 1) await drive(CORNERS);

    await setSession({ subSessionId: 4 });
    await settle();
    expect(slowest()).toEqual(CORNERS);

    await setSession({ carPath: 'gt4' });
    await settle();
    expect(slowest()).toEqual([]);

    await setSession({ carPath: 'gt3' });
    await settle();
    expect(slowest()).toEqual(CORNERS);
  });

  it('reads the list back after a disconnect', async () => {
    await mount();
    for (let i = 0; i < 3; i += 1) await drive(CORNERS);
    act(() => state().reset());
    expect(slowest()).toEqual([]);

    act(() => send({ lapDistPct: 0.1 }));
    await settle();
    expect(slowest()).toEqual(CORNERS);
  });

  it('judges no lap until the stored list has been read, nor saves over a failed read', async () => {
    let finishRead: (record: null) => void = () => undefined;
    readCorners.mockReturnValueOnce(
      new Promise((resolve) => (finishRead = resolve))
    );
    const first = await mount();
    await drive(CORNERS);
    expect(state().detectionLaps).toBe(0);
    expect(bridge.saveDetectedCorners).not.toHaveBeenCalled();
    await act(async () => finishRead(null));
    first.unmount();

    readCorners.mockRejectedValueOnce(new Error('x'));
    await mount();
    await drive(CORNERS);
    expect(state().detectionLaps).toBe(1);
    expect(bridge.saveDetectedCorners).not.toHaveBeenCalled();

    // The next session reads it again, and saves from then on.
    await setSession({ subSessionId: 4 });
    await settle();
    await drive(CORNERS);
    expect(state().detectionLaps).toBe(2);
    expect(corners.get('900001:gt3')?.laps).toBe(2);
  });

  it('detects corners when the saved best lap cannot be read, and removes none', async () => {
    vi.mocked(bridge.getLapTrace).mockImplementation(async (id, car, kind) => {
      if (kind === 'best') throw new Error('locked');
      return laps.get(`${id}:${car}:${kind}`) ?? null;
    });
    await mount();
    await drive(CORNERS);
    // Over 107% of the fastest lap so far: it does not start the count again.
    await drive([1000], { topSpeedMs: 45 });
    expect(state().detectionLaps).toBe(1);
    await drive(CORNERS);
    await drive(CORNERS);
    expect(slowest()).toEqual(CORNERS);

    await drive([1000]);
    expect(slowest()).toEqual(CORNERS);
    expect(bridge.saveLapTrace).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      'best',
      expect.anything()
    );
  });

  it.each(['cleared', 'missing'])(
    'keeps its corners on a slow lap when the best lap is %s',
    async (best) => {
      const first = await mount();
      for (let i = 0; i < 3; i += 1) await drive(CORNERS);
      if (best === 'cleared') {
        await act(async () => state().clearBestLap(bridge));
      } else {
        first.unmount();
        laps.clear();
        await mount();
      }
      expect(state().bestLapLoaded).toBe(true);

      await drive([1000], { topSpeedMs: 45 });
      expect(slowest()).toEqual(CORNERS);
      expect(corners.get('900001:gt3')?.corners).toHaveLength(2);
    }
  );

  it('does not count a slow lap towards a corner after the best lap is cleared', async () => {
    await mount();
    await drive(CORNERS);
    await drive(CORNERS);
    await act(async () => state().clearBestLap(bridge));

    await drive(CORNERS, { topSpeedMs: 45 });
    expect(state().detectionLaps).toBe(2);
    expect(slowest()).toEqual([]);
    expect(corners.get('900001:gt3')?.laps).toBe(2);
  });

  it('writes nothing once it stops saving during a re-read, and keeps detecting', async () => {
    const { rerender } = renderHook(
      ({ persist }) => useLapTraceRecorder('best', persist),
      { initialProps: { persist: false } }
    );
    await settle();
    await drive(CORNERS);
    expect(state().detectionLaps).toBe(1);

    let finishRead: (record: null) => void = () => undefined;
    readCorners.mockReturnValueOnce(
      new Promise((resolve) => (finishRead = resolve))
    );
    rerender({ persist: true });
    rerender({ persist: false });
    await act(async () => finishRead(null));
    await settle();
    expect(bridge.saveDetectedCorners).not.toHaveBeenCalled();

    await drive(CORNERS);
    expect(state().detectionLaps).toBe(2);
    expect(bridge.saveDetectedCorners).not.toHaveBeenCalled();

    // Saving again, it reads the list and writes what was found meanwhile.
    rerender({ persist: true });
    await settle();
    expect(corners.get('900001:gt3')?.laps).toBe(2);
  });

  describe('when saving starts during the first read', () => {
    type Finish = (record: DetectedCornersRecord | null | Error) => void;
    const reads: Finish[] = [];
    const finish = async (
      read: number,
      result: Parameters<Finish>[0] = null
    ) => {
      await act(async () => reads[read](result));
      await settle();
    };
    const listOf = (laps: number): DetectedCornersRecord => ({
      schemaVersion: 1,
      trackConfigName: 'Full',
      trackLengthM: TRACK_M,
      laps,
      corners: CORNERS.map((slowestM) => ({
        brakeM: slowestM - 60,
        slowestM,
        laps,
      })),
    });
    const start = async () => {
      reads.length = 0;
      readCorners.mockImplementation(
        () =>
          new Promise((resolve, reject) =>
            reads.push((result) =>
              result instanceof Error ? reject(result) : resolve(result)
            )
          )
      );
      const { rerender } = renderHook(
        ({ persist }) => useLapTraceRecorder('best', persist),
        { initialProps: { persist: false } }
      );
      await settle();
      rerender({ persist: true });
      await settle();
      expect(reads).toHaveLength(2);
      return rerender;
    };

    it('judges no lap until the re-read is done as well', async () => {
      await start();
      await finish(0);
      await drive(CORNERS);
      expect(state().detectionLaps).toBe(0);
      expect(bridge.saveDetectedCorners).not.toHaveBeenCalled();

      await finish(1);
      await drive(CORNERS);
      expect(state().detectionLaps).toBe(1);
      expect(corners.get('900001:gt3')?.laps).toBe(1);
    });

    it('keeps the re-read list when the first read ends last', async () => {
      await start();
      await finish(1, listOf(2));
      await finish(0, listOf(1));
      expect(state().detectionLaps).toBe(2);
      await drive(CORNERS);
      expect(slowest()).toEqual(CORNERS);
      expect(corners.get('900001:gt3')?.laps).toBe(3);
    });

    it('keeps it when saving stops and starts again before the first read ends', async () => {
      const rerender = await start();
      await finish(1, listOf(2));
      rerender({ persist: false });
      rerender({ persist: true });
      await finish(0, listOf(1));
      rerender({ persist: false });
      await finish(2, listOf(1));
      expect(state().detectionLaps).toBe(2);
      expect(bridge.saveDetectedCorners).not.toHaveBeenCalled();
    });

    it('takes the first read when the re-read fails', async () => {
      await start();
      await finish(1, new Error('locked'));
      await finish(0, listOf(2));
      expect(state().detectionLaps).toBe(2);
      await drive(CORNERS);
      expect(corners.get('900001:gt3')?.laps).toBe(3);
    });

    it.each([['before'], ['after']])(
      'carries on when saving stops again %s the first read ends',
      async (stops) => {
        const rerender = await start();
        if (stops === 'before') rerender({ persist: false });
        await finish(0);
        if (stops === 'after') rerender({ persist: false });
        await finish(1);
        await drive(CORNERS);
        expect(state().detectionLaps).toBe(1);
        expect(bridge.saveDetectedCorners).not.toHaveBeenCalled();
      }
    );
  });

  it('ignores a list from another layout', async () => {
    corners.set('900001:gt3', {
      schemaVersion: 1,
      trackConfigName: 'Short',
      trackLengthM: TRACK_M,
      laps: 3,
      corners: [{ brakeM: 100, slowestM: 200, laps: 3 }],
    });
    await mount();
    expect(slowest()).toEqual([]);
  });

  it('never runs on a track with corner data', async () => {
    await setSession({ trackName: 'lagunaseca' });
    await mount();
    for (let i = 0; i < 3; i += 1) await drive(CORNERS);
    expect(slowest()).toEqual([]);
    expect(bridge.saveDetectedCorners).not.toHaveBeenCalled();
  });

  describe('on a track with a map', () => {
    // Bends at 750-1250 m and 2750-3250 m.
    const lmuMap = stadiumMap(TRACK_M);

    it('lists its corners on the first lap, one taken flat included, and judges nothing', async () => {
      await setSession({ lmuMap });
      importLap([1000], 'garage61');
      const { result } = await mount('garage61');
      for (let i = 0; i < 3; i += 1) {
        await drive([1000]);
        expect(labels(result.current).slice(0, 2)).toEqual(['T2', 'T1']);
      }
      expect(
        result.current.slice(0, 2).map((entry) => entry.brakePointDeltaM)
      ).toEqual([null, 0]);
      expect(state().detectionLaps).toBe(0);
      expect(bridge.saveDetectedCorners).not.toHaveBeenCalled();
    });

    it.each(['no such track', 'lagunaseca'])(
      'has the optimal lap as soon on %s as with corner data',
      async (trackName) => {
        await setSession({ trackName, lmuMap });
        await mount('optimal');
        const kinds = [];
        for (let i = 0; i < 3; i += 1) {
          await drive(CORNERS);
          kinds.push(state().referenceLap?.source.kind);
        }
        // The first lap here starts just past the line, so it has no start.
        expect(kinds).toEqual([undefined, 'optimal', 'optimal']);
      }
    );

    it('takes over from the braking when the map arrives during the session', async () => {
      const { result } = await mount();
      for (let i = 0; i < 4; i += 1) await drive(CORNERS);
      expect(result.current).toHaveLength(2);

      await setSession({ lmuMap });
      await settle();
      expect(result.current).toEqual([]);
      await drive([1000]);
      expect(labels(result.current)).toEqual(['T2', 'T1']);
      // The list from the braking stays as it was.
      expect(slowest()).toEqual(CORNERS);
    });
  });

  describe('with the optimal lap chosen', () => {
    const shown = () => state().referenceLap?.source.kind;

    it('shows the best lap until the first optimal lap is complete', async () => {
      await mount('optimal');
      for (let i = 0; i < 3; i += 1) {
        await drive(CORNERS);
        expect(shown()).toBe('best');
      }
      // The corners are known; the optimal lap is built from here on.
      expect(slowest()).toEqual(CORNERS);
      await drive(CORNERS);
      await drive(CORNERS);
      expect(shown()).toBe('optimal');
    });

    it('shows it in a browser source, which cannot read stored laps', async () => {
      delete window.lapTraceBridge;
      await mount('optimal');
      for (let i = 0; i < 5; i += 1) await drive(CORNERS);
      expect(slowest()).toEqual(CORNERS);
      expect(shown()).toBe('optimal');
    });

    it('keeps the optimal lap when a corner is removed', async () => {
      await mount('optimal');
      for (let i = 0; i < 5; i += 1) await drive(CORNERS);
      const before = state().referenceLap?.lapTimeSec ?? 0;

      await drive([1000]);
      expect(slowest()).toEqual([1000]);
      expect(shown()).toBe('optimal');
      // The lap that removed it was the quicker one there, and still counts.
      expect(state().referenceLap?.lapTimeSec).toBeLessThan(before);
      expect(laps.get('900001:gt3:optimal')?.lapTimeSec).toBeLessThan(before);
    });

    it('keeps the lap just finished when other corners are read at the line', async () => {
      const { rerender } = renderHook(
        ({ persist }) => useLapTraceRecorder('optimal', persist),
        { initialProps: { persist: false } }
      );
      await settle();
      for (let i = 0; i < 5; i += 1) await drive(CORNERS);
      expect(shown()).toBe('optimal');
      const before = state().referenceLap?.lapTimeSec ?? 0;

      // Another window knows one of the corners only.
      const stored: DetectedCornersRecord = {
        schemaVersion: 1,
        trackConfigName: 'Full',
        trackLengthM: TRACK_M,
        laps: 3,
        corners: state()
          .detectedCorners.slice(0, 1)
          .map((corner) => ({ ...corner })),
      };
      let finishRead: (record: DetectedCornersRecord) => void = () => undefined;
      readCorners.mockReturnValueOnce(
        new Promise((resolve) => (finishRead = resolve))
      );
      rerender({ persist: true });
      await drive(CORNERS, {
        topSpeedMs: 62,
        onLine: () => act(async () => finishRead(stored)),
      });
      expect(slowest()).toEqual([1000]);
      expect(state().referenceLap?.lapTimeSec).toBeLessThan(before);
    });

    it('falls back to the best lap when no corner is left, and keeps the file', async () => {
      await mount('optimal');
      for (let i = 0; i < 5; i += 1) await drive(CORNERS);
      await drive([]);
      expect(slowest()).toEqual([]);
      expect(shown()).toBe('best');
      expect(laps.has('900001:gt3:optimal')).toBe(true);
    });

    it.each(['corners', 'optimal lap'])(
      'brings back the optimal lap after a restart when the %s load last',
      async (last) => {
        const first = await mount('optimal');
        for (let i = 0; i < 5; i += 1) await drive(CORNERS);
        first.unmount();

        let release: () => void = () => undefined;
        const held = new Promise<void>((resolve) => (release = resolve));
        if (last === 'corners') {
          readCorners.mockImplementation(async (id, car) => {
            await held;
            return corners.get(`${id}:${car}`) ?? null;
          });
        } else {
          vi.mocked(bridge.getLapTrace).mockImplementation(
            async (id, car, kind) => {
              if (kind === 'optimal') await held;
              return laps.get(`${id}:${car}:${kind}`) ?? null;
            }
          );
        }
        await mount('optimal');
        expect(shown()).toBe('best');
        await act(async () => release());
        await settle();
        expect(shown()).toBe('optimal');
      }
    );
  });
});
