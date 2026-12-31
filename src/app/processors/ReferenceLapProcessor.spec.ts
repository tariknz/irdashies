import { describe, expect, it, vi } from 'vitest';
import type { Session, Telemetry } from '@irdashies/types';
import { ReferenceLapProcessor } from './ReferenceLapProcessor';

const session = () =>
  ({
    WeekendInfo: { SeriesID: 7, TrackID: 9, TrackLength: '1 km' },
    DriverInfo: {
      PaceCarIdx: -1,
      Drivers: [{ CarIdx: 0, CarClassID: 12 }],
    },
  }) as Session;

const frame = (
  lapDistPct: number,
  sessionTime: number,
  sessionNum = 1,
  onPitRoad = false
) =>
  ({
    CarIdxLapDistPct: { value: [lapDistPct] },
    CarIdxOnPitRoad: { value: [onPitRoad] },
    SessionTime: { value: [sessionTime] },
    SessionNum: { value: [sessionNum] },
  }) as unknown as Telemetry;

/** Drives a full clean lap for car 0 through the given frame factory. */
const runCleanLap = (
  processor: ReferenceLapProcessor,
  makeFrame: (lapDistPct: number, sessionTime: number) => Telemetry
) => {
  processor.onFrame(makeFrame(0.001, 0));
  processor.onFrame(makeFrame(0.001, 0.01));
  for (let point = 1; point < 100; point += 1) {
    processor.onFrame(makeFrame((point + 0.1) / 100, point * 0.6));
  }
  processor.onFrame(makeFrame(0.001, 60));
};

describe('ReferenceLapProcessor', () => {
  it('records sparse 16x sweeps without relaxing live completeness', () => {
    const live = new ReferenceLapProcessor({ load: () => null, save: vi.fn() });
    const sweep = ReferenceLapProcessor.forReplaySweep();
    for (const p of [live, sweep]) {
      p.init(session());
      for (let k = 0; k <= 40; k++)
        p.onFrame(frame((0.01 + k * 0.025) % 1, (k * 16) / 60));
    }
    expect(live.snapshot().bestLaps).toHaveLength(0);
    expect(sweep.snapshot().bestLaps[0][1].pointsCount).toBe(32);
  });
  it('still rejects gaps larger than a sweep bucket', () => {
    const p = ReferenceLapProcessor.forReplaySweep();
    p.init(session());
    for (let k = 0; k <= 40; k++)
      if (k < 10 || k > 15)
        p.onFrame(frame((0.01 + k * 0.025) % 1, (k * 16) / 60));
    expect(p.snapshot().bestLaps).toHaveLength(0);
  });

  it('retains a wet class reference even when a much faster dry lap exists', () => {
    const dry = { startTime: 0, finishTime: 40 } as never;
    const save = vi.fn();
    const processor = new ReferenceLapProcessor({ load: () => dry, save });
    processor.init(session());
    runCleanLap(processor, (pct, time) =>
      Object.assign(frame(pct, time), { TrackWetness: { value: [4] } })
    );
    expect(processor.snapshot().wetClassLaps?.[0][1].trackWetness).toBe(4);
    expect(processor.snapshot().persistedLaps).toEqual([[12, dry]]);
    expect(save).not.toHaveBeenCalled();
    processor.onLifecycle({ type: 'sessionNumChange' });
    expect(processor.snapshot().wetClassLaps).toBeUndefined();
  });

  it('promotes and persists a complete clean lap', () => {
    const save = vi.fn();
    const processor = new ReferenceLapProcessor({ load: () => null, save });
    processor.init(session());
    processor.onFrame(frame(0.001, 0));
    processor.onFrame(frame(0.001, 0.01));
    for (let point = 1; point < 100; point += 1) {
      processor.onFrame(frame((point + 0.1) / 100, point * 0.6));
    }
    processor.onFrame(frame(0.001, 60));

    const snapshot = processor.snapshot();
    expect(snapshot.bestLaps).toHaveLength(1);
    expect(snapshot.persistedLaps).toHaveLength(1);
    expect(snapshot.bestLaps[0][1].finishTime).toBe(60);
    expect(snapshot.bestLaps[0][1].tangents.every(Number.isFinite)).toBe(true);
    expect(save).toHaveBeenCalledOnce();
  });

  it('saves, loads and publishes a league class car under its sim class', () => {
    const save = vi.fn();
    const load = vi.fn(() => null);
    const processor = new ReferenceLapProcessor({ load, save });
    const leagueSession = session();
    leagueSession.DriverInfo.Drivers = [
      { CarIdx: 0, CarClassID: 900001, SimCarClassID: 12 } as never,
    ];
    processor.init(leagueSession);
    runCleanLap(processor, frame);

    expect(load).toHaveBeenCalledWith(7, 9, 12);
    expect(save).toHaveBeenCalledWith(7, 9, 12, expect.anything());
    expect(processor.snapshot().persistedLaps[0][0]).toBe(12);
  });

  it('shares one sim class lap between league classes and ignores league remaps', () => {
    const stored = { startTime: 0, finishTime: 50 } as never;
    const load = vi.fn(() => stored);
    const processor = new ReferenceLapProcessor({ load, save: vi.fn() });
    const leagueSession = session();
    leagueSession.DriverInfo.Drivers = [
      { CarIdx: 0, CarClassID: 900000, SimCarClassID: 12 } as never,
      { CarIdx: 1, CarClassID: 900001, SimCarClassID: 12 } as never,
    ];
    processor.init(leagueSession);
    expect(load).toHaveBeenCalledOnce();
    expect(processor.snapshot().persistedLaps).toEqual([[12, stored]]);

    const remapped = session();
    remapped.DriverInfo.Drivers = [
      { CarIdx: 0, CarClassID: 900001, SimCarClassID: 12 } as never,
      { CarIdx: 1, CarClassID: 900000, SimCarClassID: 12 } as never,
    ];
    const version = processor.snapshot().version;
    processor.init(remapped);
    expect(load).toHaveBeenCalledOnce();
    expect(processor.snapshot().version).toBe(version);
  });

  it('keeps each sim class lap apart in a league class mixing sim classes', () => {
    const save = vi.fn();
    const fasterCarLap = { startTime: 0, finishTime: 40 } as never;
    const load = vi.fn((_series: number, _track: number, classId: number) =>
      classId === 12 ? fasterCarLap : null
    );
    const processor = new ReferenceLapProcessor({ load, save });
    const mixed = session();
    mixed.DriverInfo.Drivers = [
      { CarIdx: 1, CarClassID: 900000, SimCarClassID: 12 } as never,
      { CarIdx: 0, CarClassID: 900000, SimCarClassID: 13 } as never,
    ];
    processor.init(mixed);
    runCleanLap(processor, frame);

    const snapshot = processor.snapshot();
    expect(snapshot.bestLaps.map(([carIdx]) => carIdx)).toEqual([0]);
    expect(new Map(snapshot.persistedLaps).get(12)).toBe(fasterCarLap);
    expect(new Map(snapshot.persistedLaps).get(13)?.finishTime).toBe(60);
    expect(save).toHaveBeenCalledWith(7, 9, 13, expect.anything());
  });

  it('records a km/h speed trace on the player lap only', () => {
    const twoCarSession = session();
    twoCarSession.DriverInfo.DriverCarIdx = 0;
    twoCarSession.DriverInfo.Drivers.push({
      CarIdx: 1,
      CarClassID: 12,
    } as never);
    const processor = new ReferenceLapProcessor({
      load: () => null,
      save: vi.fn(),
    });
    processor.init(twoCarSession);

    // Both cars run the same line; only the player has a Speed channel.
    runCleanLap(
      processor,
      (pct, time) =>
        ({
          CarIdxLapDistPct: { value: [pct, pct] },
          CarIdxOnPitRoad: { value: [false, false] },
          SessionTime: { value: [time] },
          SessionNum: { value: [1] },
          Speed: { value: [50] },
        }) as unknown as Telemetry
    );

    const bestLaps = new Map(processor.snapshot().bestLaps);
    const playerSpeeds = bestLaps.get(0)?.speedsKph;
    expect(playerSpeeds).toBeDefined();
    // 50 m/s converted to km/h, on every bucket of a complete clean lap.
    const offBy = Array.from(playerSpeeds ?? []).filter(
      (speed) => Math.abs(speed - 180) > 0.01
    );
    expect(offBy).toEqual([]);
    expect(bestLaps.get(1)?.speedsKph).toBeUndefined();
  });

  it('keeps the speed trace in memory but strips it from the saved lap', () => {
    const playerSession = session();
    playerSession.DriverInfo.DriverCarIdx = 0;
    const save = vi.fn();
    const processor = new ReferenceLapProcessor({ load: () => null, save });
    processor.init(playerSession);
    runCleanLap(
      processor,
      (pct, time) =>
        ({
          CarIdxLapDistPct: { value: [pct] },
          CarIdxOnPitRoad: { value: [false] },
          SessionTime: { value: [time] },
          SessionNum: { value: [1] },
          Speed: { value: [50] },
        }) as unknown as Telemetry
    );

    const [, , , savedLap] = save.mock.calls[0];
    expect(savedLap.speedsKph).toBeUndefined();
    // Stripping must not reach through to the live session best.
    expect(processor.snapshot().bestLaps[0][1].speedsKph).toBeDefined();
    // The rest of the lap still has to survive the copy.
    expect(savedLap.finishTime).toBe(60);
    expect(savedLap.pointPos).toBeInstanceOf(Float32Array);
  });

  it('leaves speeds unrecorded when the Speed channel is absent', () => {
    const playerSession = session();
    playerSession.DriverInfo.DriverCarIdx = 0;
    const processor = new ReferenceLapProcessor({
      load: () => null,
      save: vi.fn(),
    });
    processor.init(playerSession);
    runCleanLap(processor, (pct, time) => frame(pct, time));

    expect(processor.snapshot().bestLaps[0]?.[1].speedsKph).toBeUndefined();
  });

  it('records offline-session laps in memory without persisting them', () => {
    // Offline sessions — AI races, test sessions, hosted practice — report
    // SeriesID 0. That is a real session, not missing data, so laps must still
    // be collected; only the disk key (seriesId_trackId_classId) is meaningless
    // there, so persistence is what gets skipped.
    const offlineSession = session();
    offlineSession.WeekendInfo.SeriesID = 0;
    const save = vi.fn();
    const load = vi.fn(() => null);
    const processor = new ReferenceLapProcessor({ load, save });
    processor.init(offlineSession);
    runCleanLap(processor, (pct, time) => frame(pct, time));

    expect(processor.snapshot().bestLaps).toHaveLength(1);
    expect(save).not.toHaveBeenCalled();
    expect(load).not.toHaveBeenCalled();
  });

  it('promotes CarClassID 0 laps in memory but never persists them', () => {
    // iRacing reports CarClassID 0 in test sessions. Class-0 laps from
    // different cars would all collide on one seriesId_trackId_0 disk key, so
    // persistence is skipped — but the session best still has to be usable.
    const classlessSession = session();
    classlessSession.DriverInfo.Drivers[0].CarClassID = 0;
    const save = vi.fn();
    const load = vi.fn(() => null);
    const processor = new ReferenceLapProcessor({ load, save });
    processor.init(classlessSession);
    runCleanLap(processor, (pct, time) => frame(pct, time));

    expect(processor.snapshot().bestLaps).toHaveLength(1);
    expect(processor.snapshot().persistedLaps).toEqual([]);
    expect(save).not.toHaveBeenCalled();
    // The class is also the disk read key, so a class-0 session must not go
    // looking for a persisted lap either.
    expect(load).not.toHaveBeenCalled();
  });

  it('rejects a lap that enters pit road', () => {
    const save = vi.fn();
    const processor = new ReferenceLapProcessor({ load: () => null, save });
    processor.init(session());
    processor.onFrame(frame(0.001, 0));
    processor.onFrame(frame(0.001, 0.01));
    for (let point = 1; point < 100; point += 1) {
      processor.onFrame(frame((point + 0.1) / 100, point, 1, point === 50));
    }
    processor.onFrame(frame(0.001, 100));
    expect(processor.snapshot().bestLaps).toEqual([]);
    expect(save).not.toHaveBeenCalled();
  });

  describe('LMU lap void flag', () => {
    const playerSession = (playerCarIdx: number) =>
      ({
        ...session(),
        DriverInfo: { ...session().DriverInfo, DriverCarIdx: playerCarIdx },
      }) as Session;
    const lmuFrame = (
      lapDistPct: number,
      sessionTime: number,
      voided: boolean
    ) =>
      ({
        ...frame(lapDistPct, sessionTime),
        LmuLapInvalidated: { value: [voided] },
      }) as unknown as Telemetry;

    it("rejects the player's lap once LMU voids it for a track cut", () => {
      const save = vi.fn();
      const processor = new ReferenceLapProcessor({ load: () => null, save });
      processor.init(playerSession(0));
      runCleanLap(processor, (pct, time) => lmuFrame(pct, time, pct > 0.5));

      expect(processor.snapshot().bestLaps).toEqual([]);
      expect(save).not.toHaveBeenCalled();
    });

    it('ignores a void flag still set from the previous lap just after the line', () => {
      const processor = new ReferenceLapProcessor({
        load: () => null,
        save: vi.fn(),
      });
      processor.init(playerSession(0));
      // Set only over the first 3% of the lap, where it is still the last
      // lap's: the lap itself was never voided.
      runCleanLap(processor, (pct, time) => lmuFrame(pct, time, pct < 0.03));

      expect(processor.snapshot().bestLaps).toHaveLength(1);
    });

    it("leaves another car's lap alone: LMU reports the flag for the player only", () => {
      const processor = new ReferenceLapProcessor({
        load: () => null,
        save: vi.fn(),
      });
      processor.init(playerSession(5));
      runCleanLap(processor, (pct, time) => lmuFrame(pct, time, true));

      expect(processor.snapshot().bestLaps).toHaveLength(1);
    });
  });

  it('rejects a lap with unsampled tail buckets', () => {
    const save = vi.fn();
    const processor = new ReferenceLapProcessor({ load: () => null, save });
    processor.init(session());
    processor.onFrame(frame(0.001, 0));
    processor.onFrame(frame(0.001, 0.01));
    for (let point = 1; point < 96; point += 1) {
      processor.onFrame(frame((point + 0.1) / 100, point * 0.6));
    }
    processor.onFrame(frame(0.001, 60));

    expect(processor.snapshot().bestLaps).toEqual([]);
    expect(processor.snapshot().persistedLaps).toEqual([]);
    expect(save).not.toHaveBeenCalled();
  });

  it('loads persisted class laps and resets session-derived bests', () => {
    const persisted = {
      startTime: 0,
      finishTime: 60,
      times: new Float32Array(2),
      pointPos: new Float32Array(2),
      tangents: new Float32Array(2),
      interval: 0.5,
      pointsCount: 2,
      lastTrackedPct: 0.99,
      isCleanLap: true,
    };
    const processor = new ReferenceLapProcessor({
      load: () => persisted,
      save: vi.fn(),
    });
    processor.init(session());
    expect(processor.snapshot().persistedLaps).toEqual([[12, persisted]]);
    processor.onLifecycle({ type: 'sessionNumChange' });
    expect(processor.snapshot()).toMatchObject({
      bestLaps: [],
      persistedLaps: [[12, persisted]],
    });
  });

  it('loads persisted laps for classes that join mid-session', () => {
    const persisted = {
      startTime: 0,
      finishTime: 60,
      times: new Float32Array(2),
      pointPos: new Float32Array(2),
      tangents: new Float32Array(2),
      interval: 0.5,
      pointsCount: 2,
      lastTrackedPct: 0.99,
      isCleanLap: true,
    };
    const load = vi.fn((_seriesId, _trackId, classId) =>
      classId === 13 ? persisted : null
    );
    const processor = new ReferenceLapProcessor({ load, save: vi.fn() });
    const updatedSession = session();
    processor.init(updatedSession);
    updatedSession.DriverInfo.Drivers.push({
      CarIdx: 1,
      CarClassID: 13,
    } as never);
    processor.init(updatedSession);

    expect(load).toHaveBeenCalledWith(7, 9, 13);
    expect(processor.snapshot().persistedLaps).toContainEqual([13, persisted]);
  });

  it('does not aggregate or persist replay-scrubbed telemetry', () => {
    const save = vi.fn();
    const processor = new ReferenceLapProcessor({ load: () => null, save });
    processor.init(session());
    processor.onLifecycle({ type: 'enter', replay: true });
    processor.onFrame(frame(0, 0));
    processor.onFrame(frame(0.99, 60));
    processor.onFrame(frame(0.01, 61));
    expect(processor.snapshot().bestLaps).toEqual([]);
    expect(save).not.toHaveBeenCalled();
  });

  it('skips sparse driver entries without stopping telemetry processing', () => {
    const sparseSession = session();
    sparseSession.DriverInfo.Drivers = [
      undefined,
      { CarIdx: 1, CarClassID: 12 },
    ] as unknown as Session['DriverInfo']['Drivers'];
    const save = vi.fn();
    const processor = new ReferenceLapProcessor({
      load: () => null,
      save,
    });

    expect(() => processor.init(sparseSession)).not.toThrow();
    const sparseFrame = (pct: number, time: number) =>
      ({
        CarIdxLapDistPct: { value: [-1, pct] },
        CarIdxOnPitRoad: { value: [false, false] },
        SessionTime: { value: [time] },
        SessionNum: { value: [1] },
      }) as unknown as Telemetry;
    expect(() => processor.onFrame(sparseFrame(0.001, 0))).not.toThrow();
    processor.onFrame(sparseFrame(0.001, 0.01));
    for (let point = 1; point < 100; point += 1) {
      processor.onFrame(sparseFrame((point + 0.1) / 100, point * 0.6));
    }
    processor.onFrame(sparseFrame(0.001, 60));

    expect(processor.snapshot().bestLaps[0]?.[0]).toBe(1);
    expect(save).toHaveBeenCalledOnce();
  });

  it('reads telemetry arrays directly without mapping per frame', () => {
    const processor = new ReferenceLapProcessor({
      load: () => null,
      save: vi.fn(),
    });
    processor.init(session());
    const distances = [0.001];
    const pitRoad = [false];
    distances.map = vi.fn(() => {
      throw new Error('distance array copied');
    });
    pitRoad.map = vi.fn(() => {
      throw new Error('pit-road array copied');
    });

    expect(() =>
      processor.onFrame({
        CarIdxLapDistPct: { value: distances },
        CarIdxOnPitRoad: { value: pitRoad },
        SessionTime: { value: [0] },
        SessionNum: { value: [1] },
      } as unknown as Telemetry)
    ).not.toThrow();
    expect(distances.map).not.toHaveBeenCalled();
    expect(pitRoad.map).not.toHaveBeenCalled();
  });
});
