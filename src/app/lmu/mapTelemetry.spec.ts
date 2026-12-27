import { describe, expect, it } from 'vitest';
import {
  CarLeftRight,
  EngineWarnings,
  GlobalFlags,
  TIMED_SESSION_LAPS,
} from '@irdashies/types';
import type { LmuRawTelemetry } from './native';
import { mapLmuSectorTimes, mapLmuTelemetry } from './mapTelemetry';
import { fixture } from './rawFixture';
import { createLmuLapDistanceState } from './lapDistance';
import { createLmuSessionLengthState } from './sessionLength';
import { createLmuSessionIdentity } from './sessionIdentity';

describe('mapLmuTelemetry', () => {
  it('maps session scalars', () => {
    const t = mapLmuTelemetry(fixture());
    // Both clocks are the player's 100 Hz mElapsedTime, not scoring's 5 Hz
    // mCurrentET (1250.5 in the fixture). See the session-clock specs below.
    expect(t.SessionTick.value[0]).toBe(1250.4);
    expect(t.SessionTime.value[0]).toBe(1250.4);
    expect(t.SessionTimeTotal.value[0]).toBe(3600);
    expect(t.SessionTimeRemain.value[0]).toBe(2349.5);
    // The fixture is session 1 -- practice -- which is always timed, so both
    // report the no-lap-limit sentinel however many laps mMaxLaps claims.
    // See the lap-limit specs below.
    expect(t.SessionLapsTotal.value[0]).toBe(TIMED_SESSION_LAPS);
    expect(t.SessionLapsRemain.value[0]).toBe(TIMED_SESSION_LAPS);
    expect(t.SessionNum.value[0]).toBe(1);
    expect(t.SessionState.value[0]).toBe(3);
    expect(t.SessionTimeOfDay.value[0]).toBe(0.45);
  });

  it('reports the race length as SessionTimeTotal through the green', () => {
    const state = createLmuSessionLengthState();
    const frame = (
      gamePhase: number,
      currentET: number,
      endET: number,
      sessionTimeRemaining: number
    ): LmuRawTelemetry => ({
      ...fixture(),
      session: 10,
      gamePhase,
      currentET,
      elapsedTime: currentET,
      endET,
      sessionTimeRemaining,
    });
    const totals = [
      frame(3, 67, -2147483648, 1800),
      frame(3, 127.2, 128, 1800),
      frame(5, 127.8, 1928, 1799.8),
      frame(5, 237.8, 1928, 1689.8),
    ].map(
      (raw) =>
        mapLmuTelemetry(
          raw,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          state
        ).SessionTimeTotal.value[0]
    );

    expect(totals).toEqual([1800, 1800, 1800, 1800]);
  });

  it('keeps the race length through the green with the bridge session identity', () => {
    const state = createLmuSessionLengthState();
    let now = 0;
    const identity = createLmuSessionIdentity({ now: () => now });
    const frame = (
      gamePhase: number,
      currentET: number,
      endET: number,
      sessionTimeRemaining: number
    ): LmuRawTelemetry => ({
      ...fixture(),
      session: 10,
      gamePhase,
      currentET,
      elapsedTime: currentET,
      endET,
      sessionTimeRemaining,
    });
    const totals = [
      frame(0, 10, 64, 1800),
      frame(3, 67, -2147483648, 1800),
      frame(3, 127.2, 128, 1800),
      frame(5, 127.8, 1928, 1799.8),
      frame(5, 237.8, 1928, 1689.8),
    ].map((raw) => {
      now = raw.currentET * 1000;
      identity.observe({
        trackName: raw.trackName,
        session: raw.session,
        serverName: raw.serverName,
        currentET: raw.currentET,
      });
      return mapLmuTelemetry(
        raw,
        undefined,
        undefined,
        undefined,
        identity,
        undefined,
        undefined,
        undefined,
        state
      ).SessionTimeTotal.value[0];
    });

    expect(totals).toEqual([1800, 1800, 1800, 1800, 1800]);
  });

  describe('LmuSessionOver', () => {
    const over = (
      change: Partial<ReturnType<typeof fixture>>,
      gameState?: 'driving' | 'notInSession' | 'notInGame',
      sessionEnded = false
    ) => {
      const raw = { ...fixture(), ...change };
      const identity = createLmuSessionIdentity();
      identity.observe({
        trackName: raw.trackName,
        session: raw.session,
        currentET: raw.currentET,
        sessionEnded,
      });
      return mapLmuTelemetry(
        raw,
        undefined,
        undefined,
        undefined,
        identity,
        undefined,
        undefined,
        gameState
      ).LmuSessionOver?.value[0];
    };

    it.each([
      ['practice under way', { session: 1, gamePhase: 5 }, false],
      ['practice time up', { session: 1, gamePhase: 8 }, true],
      ['qualifying time up', { session: 5, gamePhase: 8 }, true],
      // The leader is home, the rest are still racing.
      ['race flag shown', { session: 10, gamePhase: 8 }, false],
    ])('%s: %s', (_, change, expected) => {
      expect(over(change)).toBe(expected);
    });

    it('ends a race when the sim says so or the player leaves it', () => {
      const race = { session: 10, gamePhase: 5 };
      expect(over(race, 'driving')).toBe(false);
      expect(over(race, 'driving', true)).toBe(true);
      expect(over(race, 'notInSession')).toBe(true);
      expect(over(race, 'notInGame')).toBe(true);
    });
  });

  it('does not open a session on the clock of the one before', () => {
    const clock = (elapsedTime: number, currentET: number) =>
      mapLmuTelemetry({ ...fixture(), elapsedTime, currentET }).SessionTime
        .value[0];
    expect(clock(100.12, 100)).toBe(100.12);
    expect(clock(102.4, 100)).toBe(102.4);
    // Loading the race: the player's clock still reads qualifying's end.
    expect(clock(665.58, 0)).toBe(0);
  });

  it('says when the session clock stands still', () => {
    const stopped = (clockStopped?: boolean) =>
      mapLmuTelemetry(
        fixture(),
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        clockStopped
      ).LmuClockStopped?.value[0];
    expect(stopped()).toBe(false);
    expect(stopped(true)).toBe(true);
  });

  it('maps game phase to iRacing session state', () => {
    const base = fixture();
    const phases: [number, number][] = [
      [0, 0],
      [1, 2],
      [2, 1],
      [3, 3],
      [4, 3],
      [5, 4],
      [6, 4],
      [7, 5],
      [8, 6],
      [9, 4],
    ];
    for (const [phase, state] of phases) {
      expect(
        mapLmuTelemetry({ ...base, gamePhase: phase }).SessionState.value[0]
      ).toBe(state);
    }
  });

  it('maps player telemetry', () => {
    const t = mapLmuTelemetry(fixture());
    expect(t.PlayerCarIdx.value[0]).toBe(1);
    expect(t.Speed.value[0]).toBeCloseTo(51.234);
    expect(t.FuelLevel.value[0]).toBe(42);
    expect(t.FuelLevelPct.value[0]).toBeCloseTo(42 / 110);
    expect(t.WaterTemp.value[0]).toBe(95);
    expect(t.OilTemp.value[0]).toBe(110);
    expect(t.Gear.value[0]).toBe(5);
    expect(t.RPM.value[0]).toBe(8200);
    expect(t.LapCurrentLapTime.value[0]).toBeCloseTo(50.4);
    expect(t.LapDeltaToSessionBestLap.value[0]).toBeCloseTo(0.2);
    expect(t.LapDeltaToSessionBestLap_OK.value[0]).toBe(true);
    expect(t.Throttle.value[0]).toBeCloseTo(0.79);
    expect(t.Brake.value[0]).toBe(0);
    expect(t.Clutch.value[0]).toBe(1);
    expect(t.ClutchRaw.value[0]).toBe(1);
    expect(t.RadioTransmitCarIdx.value[0]).toBe(-1);
    expect(t.BrakeABSactive.value[0]).toBe(true);
    expect(t.Speed).toBeDefined();
    expect(t.SteeringWheelAngle.value[0]).toBeCloseTo(
      0.29 * ((480 * Math.PI) / 360)
    );
    expect(t.dcBrakeBias.value[0]).toBeCloseTo(45);
    expect(t.dcPitSpeedLimiterToggle.value[0]).toBe(false);
    expect(t.LatAccel.value[0]).toBeCloseTo(9.80665);
    expect(t.LongAccel.value[0]).toBeCloseTo(19.6133);
    expect(t.LFtempCL.value[0]).toBe(78);
    expect(t.LFtempCM.value[0]).toBe(80);
    expect(t.LFtempCR.value[0]).toBe(82);
    expect(t.RRtempCL.value[0]).toBe(81);
    expect(t.RRtempCR.value[0]).toBe(85);
    expect(t.RRcoldPressure.value[0]).toBe(183);
    expect(t.LRwearM.value[0]).toBe(0.7);
    expect(t.RFbrakeLinePress.value[0]).toBe(0.5);
    expect(t.RRshockDefl.value[0]).toBe(0.07);
  });

  it('clears best-lap delta when the player has no best lap', () => {
    const t = mapLmuTelemetry({
      ...fixture(),
      deltaBest: 0.5,
      vehBestLapTime: new Float64Array([134.5, 0, 137.1]),
    });
    expect(t.LapDeltaToSessionBestLap.value[0]).toBe(0);
    expect(t.LapDeltaToSessionBestLap_OK.value[0]).toBe(false);
  });

  it('maps the LMU pit limiter switch, not only active intervention', () => {
    const t = mapLmuTelemetry({
      ...fixture(),
      speedLimiter: 1,
      speedLimiterActive: false,
    });

    expect(t.dcPitSpeedLimiterToggle.value[0]).toBe(true);
    expect(t.EngineWarnings.value[0] & EngineWarnings.PitSpeedLimiter).toBe(
      EngineWarnings.PitSpeedLimiter
    );
  });

  it('sets PitSpeedLimiter on EngineWarnings when the cut is active', () => {
    const t = mapLmuTelemetry({
      ...fixture(),
      speedLimiter: 0,
      speedLimiterActive: true,
    });

    expect(t.dcPitSpeedLimiterToggle.value[0]).toBe(false);
    expect(t.EngineWarnings.value[0] & EngineWarnings.PitSpeedLimiter).toBe(
      EngineWarnings.PitSpeedLimiter
    );
  });

  it('sets WaterTempWarning while LMU reports the engine overheating', () => {
    const hot = mapLmuTelemetry({
      ...fixture(),
      speedLimiter: 1,
      overheating: true,
    });
    const cool = mapLmuTelemetry({ ...fixture(), overheating: false });

    expect(hot.EngineWarnings.value[0]).toBe(
      EngineWarnings.PitSpeedLimiter | EngineWarnings.WaterTempWarning
    );
    expect(cool.EngineWarnings.value[0] & EngineWarnings.WaterTempWarning).toBe(
      0
    );
  });

  it('clears PitSpeedLimiter when the limiter is off', () => {
    const t = mapLmuTelemetry({
      ...fixture(),
      speedLimiter: 0,
      speedLimiterActive: false,
    });

    expect(t.EngineWarnings.value[0] & EngineWarnings.PitSpeedLimiter).toBe(0);
  });

  it('handles the no-player case', () => {
    const rest: Record<string, unknown> = { ...fixture() };
    delete rest.speed;
    rest.playerHasVehicle = false;
    rest.playerVehicleIdx = -1;
    const t = mapLmuTelemetry(rest as unknown as LmuRawTelemetry);
    expect(t.PlayerCarIdx.value[0]).toBe(-1);
    expect(t.Speed.value[0]).toBe(0);
    expect(t.OnPitRoad.value[0]).toBe(false);
    expect(t.IsOnTrack.value[0]).toBe(false);
  });

  it('maps per-car arrays by slot', () => {
    const t = mapLmuTelemetry(fixture());
    expect(t.CarIdxPosition.value).toEqual([2, 1, 3]);
    expect(t.CarIdxLapDistPct.value).toEqual([0.4, 0.6, 0.2]);
    expect(t.CarIdxLap.value).toEqual([2, 3, 1]);
    expect(t.CarIdxClass.value).toEqual([0, 0, 1]);
    expect(t.CarIdxBestLapTime.value).toEqual([134.5, 132.8, 137.1]);
    expect(t.CarIdxEstTime.value).toEqual([50, 60, 20]);
    expect(t.CarIdxOnPitRoad.value).toEqual([false, false, true]);
    expect(t.CarIdxTrackSurface.value).toEqual([3, 3, 1]);
  });

  it('clamps LMU lap distance progress for map positioning', () => {
    const t = mapLmuTelemetry({
      ...fixture(),
      vehLapDistPct: new Float64Array([-0.1, 0.6, 1.2]),
    });
    expect(t.CarIdxLapDistPct.value).toEqual([-1, 0.6, 1]);
    expect(t.LapDistPct.value[0]).toBe(0.6);
  });

  it('maps nearby world positions to iRacing blind-spot states', () => {
    const base = {
      ...fixture(),
      playerVehicleIdx: 0,
      vehTelemetryAvailable: new Uint8Array([1, 1, 1]),
      vehPosX: new Float64Array([0, 3, 20]),
      vehPosZ: new Float64Array([0, 0, 20]),
      vehOriX: new Float64Array([0, 0, 0]),
      vehOriZ: new Float64Array([1, 1, 1]),
    };

    expect(mapLmuTelemetry(base).CarLeftRight.value[0]).toBe(
      CarLeftRight.CarLeft
    );
    expect(
      mapLmuTelemetry({
        ...base,
        vehPosX: new Float64Array([0, -3, 20]),
      }).CarLeftRight.value[0]
    ).toBe(CarLeftRight.CarRight);
    expect(
      mapLmuTelemetry({
        ...base,
        vehPosX: new Float64Array([0, 3, -3]),
        vehPosZ: new Float64Array([0, 0, 0]),
      }).CarLeftRight.value[0]
    ).toBe(CarLeftRight.CarLeftRight);
  });

  it('rotates world positions into the player frame', () => {
    const t = mapLmuTelemetry({
      ...fixture(),
      playerVehicleIdx: 0,
      vehTelemetryAvailable: new Uint8Array([1, 1]),
      vehPosX: new Float64Array([0, 0]),
      vehPosZ: new Float64Array([0, 3]),
      vehOriX: new Float64Array([1, 1]),
      vehOriZ: new Float64Array([0, 0]),
    });

    expect(t.CarLeftRight.value[0]).toBe(CarLeftRight.CarLeft);
  });

  it('turns the blind-spot signal off when native position data is missing', () => {
    const t = mapLmuTelemetry({
      ...fixture(),
      vehTelemetryAvailable: new Uint8Array([0, 0, 0]),
    });

    expect(t.CarLeftRight.value[0]).toBe(CarLeftRight.Off);
  });

  it('leaves unsupported humidity absent instead of synthesizing a zero reading', () => {
    const raw = fixture();
    const first = mapLmuTelemetry(raw);
    expect(first).not.toHaveProperty('RelativeHumidity');

    // Each mapping builds a fresh record; a previous source's reading cannot
    // leak into later LMU frames.
    first.RelativeHumidity = { value: [0.45] };
    expect(mapLmuTelemetry(raw)).not.toHaveProperty('RelativeHumidity');
  });

  it('publishes no wind, which LMU does not simulate', () => {
    const t = mapLmuTelemetry(fixture());
    expect(t).not.toHaveProperty('WindVel');
    expect(t).not.toHaveProperty('WindDir');
  });

  it('reports track wetness as a level, not as a wetness fraction', () => {
    // The bug this covers: the 0..1 fraction went through untouched, and
    // every consumer indexes a 1..7 record -- so 0.05 found no key and the
    // cell rendered empty all session. The level, not the fraction, is the
    // contract.
    const base = fixture();
    expect(base.avgPathWetness).toBe(0.05);
    expect(mapLmuTelemetry(base).TrackWetness.value[0]).toBe(2);

    expect(
      mapLmuTelemetry({ ...base, avgPathWetness: 0 }).TrackWetness.value[0]
    ).toBe(1);
    expect(
      mapLmuTelemetry({ ...base, avgPathWetness: 0.8 }).TrackWetness.value[0]
    ).toBe(7);
  });

  it('maps tyre compounds per car and per wheel', () => {
    // The bug this covers: both channels were numArr(undefined), so every row
    // fell back to index 0 and rendered whatever sat there -- the player's own
    // tyre, since DriverTires held one entry at 0.
    const t = mapLmuTelemetry(fixture());
    // Front-left per car, which is all the iRacing-shaped channel can hold.
    expect(t.CarIdxTireCompound.value).toEqual([1, 3, 0]);
    // The whole set, flat, four per car.
    expect(t.LmuCarIdxWheelCompounds?.value).toEqual([
      1, 1, 1, 1, 3, 3, 0, 0, 0, 0, 0, 0,
    ]);
  });

  it('reports the player’s own compound', () => {
    const base = fixture();
    // The fixture's player is car 1, on a wet front.
    expect(base.vehIsPlayer?.[1]).toBeTruthy();
    expect(mapLmuTelemetry(base).PlayerTireCompound.value[0]).toBe(3);
  });

  it('reports no compound rather than compound 0 when the sim is silent', () => {
    const base = fixture();
    const t = mapLmuTelemetry({ ...base, vehWheelCompounds: undefined });
    expect(t.CarIdxTireCompound.value).toEqual([]);
    expect(t.PlayerTireCompound.value[0]).toBe(-1);
  });

  it('maps track-limits points, converted from the sim’s steps', () => {
    // The fixture is four steps to a point and twelve to a penalty, so car 0
    // sits at 0.25 of three and car 2 is one step away.
    const t = mapLmuTelemetry(fixture());
    expect(t.LmuCarIdxTrackLimitsPoints?.value).toEqual([0.25, 0, 2.75]);
    expect(t.LmuTrackLimitsPointsMax?.value[0]).toBe(3);
  });

  it('keeps a car with no reading apart from a clean one', () => {
    const base = fixture();
    const t = mapLmuTelemetry({ ...base, vehTrackLimitsSteps: [-1, 0, 4] });
    expect(t.LmuCarIdxTrackLimitsPoints?.value).toEqual([-1, 0, 1]);
  });

  it('publishes no points at all when the session states no scale', () => {
    // Without a divisor there is no points figure, and zeroes would show the
    // whole grid as clean.
    const base = fixture();
    const t = mapLmuTelemetry({ ...base, trackLimitsStepsPerPoint: 0 });
    expect(t.LmuCarIdxTrackLimitsPoints?.value).toEqual([-1, -1, -1]);
    expect(t.LmuTrackLimitsPointsMax?.value[0]).toBe(0);
  });

  it('carries one budget per car, whichever limits it', () => {
    // Two quantities that are not comparable, but only one of them limits any
    // given car -- so one channel can hold both.
    const t = mapLmuTelemetry(fixture());
    const value = t.LmuCarIdxEnergyRemaining?.value ?? [];
    // Car 0 runs on energy, so its full fuel byte is ignored.
    expect(value[0]).toBe(0.42);
    // Car 1 has no energy, so its fuel byte is what counts.
    expect(value[1]).toBeCloseTo(51 / 255, 6);
    // Car 2 reports neither, which is not an empty tank.
    expect(value[2]).toBe(-1);
  });

  it('gives two tracks two session ids', () => {
    // The frame's id has to move with the session snapshot's, because the
    // consumers that detect a session change compare the two halves of the
    // same fact. LMU's own session number is the type and never moves here.
    const raw = fixture();
    const first = mapLmuTelemetry(raw).SessionUniqueID.value[0];
    const second = mapLmuTelemetry({
      ...raw,
      trackName: 'Circuit of the Americas',
    }).SessionUniqueID.value[0];

    expect(first).not.toBe(second);
    expect(mapLmuTelemetry(raw).SessionNum.value[0]).toBe(raw.session);
  });

  it('maps LMU race flags', () => {
    const base = fixture();
    expect(
      mapLmuTelemetry({ ...base, gamePhase: 5 }).SessionFlags.value[0]
    ).toBe(0);
    expect(
      mapLmuTelemetry({
        ...base,
        sectorFlags: new Uint8Array([0, 1, 0]),
      }).SessionFlags.value[0]
    ).toBe(8);
    expect(
      mapLmuTelemetry({ ...base, gamePhase: 8 }).SessionFlags.value[0]
    ).toBe(1);
    expect(
      mapLmuTelemetry({
        ...base,
        gamePhase: 5,
        sectorFlags: new Uint8Array([255, 0, 0]),
      }).SessionFlags.value[0]
    ).toBe(0);
    expect(
      mapLmuTelemetry({
        ...base,
        gamePhase: 5,
        vehFlag: new Uint8Array([0, 6, 0]),
      }).SessionFlags.value[0]
    ).toBe(32);
  });

  it.each([
    { gamePhase: 6, yellowFlagState: 0 },
    ...[1, 2, 3, 4, 5, 6].map((yellowFlagState) => ({
      gamePhase: 5,
      yellowFlagState,
    })),
  ])(
    'distinguishes full-course caution state %j from local yellows',
    (state) => {
      const mapped = mapLmuTelemetry({ ...fixture(), ...state });
      expect(mapped.SessionFlags.value[0]).toBe(
        GlobalFlags.Yellow | GlobalFlags.Caution
      );
    }
  );

  it.each([-1, 0, 7, 8])(
    'keeps sector yellows local with non-FCY yellow state %i',
    (yellowFlagState) => {
      const mapped = mapLmuTelemetry({
        ...fixture(),
        gamePhase: 5,
        yellowFlagState,
        sectorFlags: new Uint8Array([0, 1, 0]),
      });
      expect(mapped.SessionFlags.value[0]).toBe(GlobalFlags.Yellow);
    }
  );

  it('converts cumulative LMU sector times and invalid sentinels', () => {
    const times = mapLmuSectorTimes(32.4, 73.4, 133.4);
    expect(times[0]).toBeCloseTo(32.4);
    expect(times[1]).toBeCloseTo(41);
    expect(times[2]).toBeCloseTo(60);
    expect(mapLmuSectorTimes(-1, -1, -1)).toEqual([null, null, null]);
    expect(mapLmuSectorTimes(32.4, -1, 133.4)).toEqual([32.4, null, null]);
  });

  it('maps direct LMU sector timing telemetry', () => {
    const t = mapLmuTelemetry(fixture());
    expect(t.LmuSectorIdx?.value[0]).toBe(1);
    expect(t.LmuCurrentSectorTimes?.value[0]).toBeCloseTo(32.8);
    expect(t.LmuCurrentSectorTimes?.value[1]).toBeCloseTo(41.4);
    expect(t.LmuCurrentSectorTimes?.value[2]).toBeNull();
    expect(t.LmuLastSectorTimes?.value[0]).toBeCloseTo(32.4);
    expect(t.LmuLastSectorTimes?.value[1]).toBeCloseTo(41);
    expect(t.LmuLastSectorTimes?.value[2]).toBeCloseTo(60);
  });
});

describe('mapLmuTelemetry lap validity', () => {
  it("carries the sim's lap-void flag", () => {
    expect(mapLmuTelemetry(fixture()).LmuLapInvalidated?.value[0]).toBe(false);
    const voided = { ...fixture(), lapInvalidated: true } as LmuRawTelemetry;
    expect(mapLmuTelemetry(voided).LmuLapInvalidated?.value[0]).toBe(true);
  });

  it('reads an absent flag as a valid lap', () => {
    const raw = { ...fixture() } as LmuRawTelemetry;
    delete raw.lapInvalidated;
    expect(mapLmuTelemetry(raw).LmuLapInvalidated?.value[0]).toBe(false);
  });

  it('still reports no incident count, which LMU does not keep', () => {
    // The void flag is the replacement signal, not a synthetic incident
    // count: anything reading incidents for LMU would still see nothing.
    const voided = { ...fixture(), lapInvalidated: true } as LmuRawTelemetry;
    expect(mapLmuTelemetry(voided).PlayerCarMyIncidentCount.value[0]).toBe(0);
  });
});

describe('mapLmuTelemetry delta to best lap', () => {
  it("maps LMU's delta to the player's best lap once there is one", () => {
    const t = mapLmuTelemetry({ ...fixture(), deltaBest: -0.35 });
    expect(t.LapDeltaToSessionBestLap?.value[0]).toBe(-0.35);
    expect(t.LapDeltaToSessionBestLap_OK?.value[0]).toBe(true);
  });

  it('marks the delta invalid before the player has a best lap', () => {
    // LMU reports 0 then, which would otherwise read as dead level.
    const raw = fixture();
    const noBest = {
      ...raw,
      vehBestLapTime: raw.vehBestLapTime.map(() => -1),
      deltaBest: 0,
    } as LmuRawTelemetry;
    const t = mapLmuTelemetry(noBest);
    expect(t.LapDeltaToSessionBestLap_OK?.value[0]).toBe(false);
    expect(t.LapDeltaToSessionBestLap?.value[0]).toBe(0);
  });

  it('marks an absent or non-finite delta invalid', () => {
    const absent = { ...fixture() } as LmuRawTelemetry;
    delete absent.deltaBest;
    expect(mapLmuTelemetry(absent).LapDeltaToSessionBestLap_OK?.value[0]).toBe(
      false
    );
    expect(
      mapLmuTelemetry({ ...fixture(), deltaBest: Number.NaN })
        .LapDeltaToSessionBestLap_OK?.value[0]
    ).toBe(false);
  });
});

describe('mapLmuTelemetry lap-distance reconstruction', () => {
  it('advances the fraction between scoring updates', () => {
    // LMU only publishes lap distance at 5 Hz, so two polls 15 ms apart carry
    // a byte-identical scoring fraction. Without the integrator LapTrace's
    // sample buffer drops the second one.
    const state = createLmuLapDistanceState();
    const first = fixture();
    const second = fixture();
    second.elapsedTime = (first.elapsedTime ?? 0) + 0.015;

    const a = mapLmuTelemetry(first, state).LapDistPct?.value[0] as number;
    const b = mapLmuTelemetry(second, state).LapDistPct?.value[0] as number;

    expect(b).toBeGreaterThan(a);
  });

  it('smooths the player slot of CarIdxLapDistPct and no other', () => {
    // The per-car array feeds the blind-spot monitor and the relative-gap
    // processor. Only the player can be smoothed: per-car speed is not
    // exported, so there is nothing to integrate the others with.
    const state = createLmuLapDistanceState();
    const first = fixture();
    const second = fixture();
    second.elapsedTime = (first.elapsedTime ?? 0) + 0.015;

    mapLmuTelemetry(first, state);
    const t = mapLmuTelemetry(second, state);
    const perCar = t.CarIdxLapDistPct?.value as number[];

    // playerVehicleIdx is 1 in the fixture.
    expect(perCar[1]).toBe(t.LapDistPct?.value[0]);
    expect(perCar[1]).toBeGreaterThan(0.6);
    expect(perCar[0]).toBe(0.4);
    expect(perCar[2]).toBe(0.2);
  });

  it('leaves the per-car array alone when there is no integrator', () => {
    const t = mapLmuTelemetry(fixture());
    expect(t.CarIdxLapDistPct?.value).toEqual([0.4, 0.6, 0.2]);
  });

  it('is byte-identical to the raw scoring value without a state object', () => {
    const withoutState = mapLmuTelemetry(fixture());
    expect(withoutState.LapDistPct?.value[0]).toBe(0.6);
  });

  it('leaves the no-player path untouched even when given a state object', () => {
    // Spectating or in the garage there is no elapsedTime either, so feeding
    // the integrator would anchor it on a fabricated (pct 0, t -1) pair.
    const state = createLmuLapDistanceState();
    const raw = fixture();
    raw.playerHasVehicle = false;
    raw.playerVehicleIdx = -1;

    const bare = fixture();
    bare.playerHasVehicle = false;
    bare.playerVehicleIdx = -1;

    expect(mapLmuTelemetry(raw, state).LapDistPct?.value[0]).toBe(
      mapLmuTelemetry(bare).LapDistPct?.value[0]
    );
  });

  it('moves the lap counts in the frame LapDistPct wraps, not when the counters flip', () => {
    // LMU's counters flip at the timing line, here 20 m before scoring's
    // distance wraps. The fuel calculator pairs Lap with LapDistPct, and seeing
    // the counter and then the wrap left it ignoring live usage all lap; the
    // standings and race projections take lap plus fraction from CarIdxLap.
    const state = createLmuLapDistanceState();
    const lapDist = 7004;
    const speed = 51.234;
    const frameAt = (i: number) => {
      const raw = fixture();
      raw.speed = speed;
      const trueM = lapDist - 60 + speed * (i * 0.01);
      raw.elapsedTime = 250 + i * 0.01;
      raw.lapNumber = trueM >= lapDist - 20 ? 4 : 3;
      raw.vehTotalLaps = new Int32Array([2, raw.lapNumber, 1]);
      // Scoring updates every 200 ms with the true position.
      const scoringM = lapDist - 60 + speed * (Math.floor(i / 20) * 0.2);
      raw.vehLapDistPct = new Float64Array([
        0.4,
        (scoringM % lapDist) / lapDist,
        0.2,
      ]);
      return mapLmuTelemetry(raw, state);
    };

    let previousPct = -1;
    let previousLap = -1;
    let wraps = 0;
    for (let i = 0; i <= 200; i += 1) {
      const t = frameAt(i);
      const pct = t.LapDistPct?.value[0] as number;
      const lap = t.Lap?.value[0] as number;
      const wrapped = previousPct >= 0 && pct < previousPct - 0.5;
      if (wrapped) wraps += 1;
      if (previousLap >= 0) expect(lap !== previousLap).toBe(wrapped);
      // The completed counts move with it, for the player's slots too.
      expect(t.LapCompleted?.value[0]).toBe(lap);
      expect((t.CarIdxLap?.value as number[])[1]).toBe(lap);
      expect((t.CarIdxLapCompleted?.value as number[])[1]).toBe(lap);
      previousPct = pct;
      previousLap = lap;
    }
    expect(wraps).toBe(1);
    expect(previousLap).toBe(4);
  });

  it('never publishes a backward step within a lap', () => {
    // A reversal reaches LapTrace as a dirty lap, which is then never promoted
    // to a reference -- silently. See lapDistance.spec.ts for the unit-level
    // property; this is the same invariant at the mapper boundary.
    const state = createLmuLapDistanceState();
    let previous = -Infinity;
    for (let i = 0; i < 200; i += 1) {
      const raw = fixture();
      raw.elapsedTime = 1250.4 + i * 0.008;
      const value = mapLmuTelemetry(raw, state).LapDistPct?.value[0] as number;
      expect(value).toBeGreaterThanOrEqual(previous);
      previous = value;
    }
  });
});

describe('mapLmuTelemetry session clock', () => {
  it('takes the clock from the 100 Hz telemetry block', () => {
    // Scoring's currentET only moves at 5 Hz, so LapTrace stamped every
    // sample inside a 200 ms window with an identical time.
    const raw = fixture();
    raw.currentET = 1250.5;
    raw.elapsedTime = 1250.4;

    const t = mapLmuTelemetry(raw);

    expect(t.SessionTime?.value[0]).toBe(1250.4);
    expect(t.SessionTick?.value[0]).toBe(1250.4);
  });

  it('falls back to scoring when there is no player car', () => {
    // mElapsedTime is absent spectating and in the garage.
    const raw = fixture();
    raw.currentET = 1250.5;
    raw.elapsedTime = undefined;

    const t = mapLmuTelemetry(raw);

    expect(t.SessionTime?.value[0]).toBe(1250.5);
  });
});

describe('mapLmuTelemetry absent-value sentinels', () => {
  /**
   * Slot 0 as the addon really leaves a hole: every array keeps the zero it
   * was created with, except vehLapDistPct, which is explicitly filled -1.
   */
  const withHole = () => {
    const raw = fixture();
    const hole = <T>(values: T) => values;
    raw.vehLapDistPct = hole([
      -1, 0.6, 0.2,
    ]) as unknown as typeof raw.vehLapDistPct;
    raw.vehBestLapTime = hole([
      0, 132.8, 137.1,
    ]) as unknown as typeof raw.vehBestLapTime;
    raw.vehLastLapTime = hole([
      0, 133.4, 138.9,
    ]) as unknown as typeof raw.vehLastLapTime;
    raw.vehTotalLaps = hole([0, 3, 1]) as unknown as typeof raw.vehTotalLaps;
    raw.vehClass = hole([0, 0, 1]) as unknown as typeof raw.vehClass;
    return raw;
  };

  it('reports an empty slot as absent, not as zero', () => {
    // The addon sizes per-car arrays to max(mID)+1 and writes only real cars,
    // so a hole keeps the zero the array was created with. formatTime renders
    // 0 as "0:00.000" and only treats a negative as absent, which is why an
    // empty slot used to show a lap time of zero in the standings.
    const t = mapLmuTelemetry(withHole());

    expect((t.CarIdxBestLapTime?.value as number[])[0]).toBe(-1);
    expect((t.CarIdxLastLapTime?.value as number[])[0]).toBe(-1);
    expect((t.CarIdxLap?.value as number[])[0]).toBe(-1);
    expect((t.CarIdxLapCompleted?.value as number[])[0]).toBe(-1);
    expect((t.CarIdxClass?.value as number[])[0]).toBe(-1);
    expect((t.CarIdxTrackSurface?.value as number[])[0]).toBe(-1);
  });

  it('leaves real cars in the same frame untouched', () => {
    const t = mapLmuTelemetry(withHole());

    expect((t.CarIdxBestLapTime?.value as number[])[1]).toBe(132.8);
    expect((t.CarIdxLastLapTime?.value as number[])[2]).toBe(138.9);
    expect((t.CarIdxLap?.value as number[])[1]).toBe(3);
    expect((t.CarIdxClass?.value as number[])[2]).toBe(1);
    // Occupied cars keep a real class of 0 -- only the hole is sentinelled.
    expect((t.CarIdxClass?.value as number[])[1]).toBe(0);
  });

  it('keeps a real zero lap count but not a zero lap time', () => {
    // The two fields need different rules. A car on its first lap genuinely
    // has 0 completed laps, and createStandings normalises a falsy lap count
    // to 1 -- turning that into -1 would corrupt the lap-gap arithmetic. A
    // lap time of 0 is never real, so it is absent whoever wrote it.
    const raw = fixture();
    raw.vehTotalLaps = [0, 3, 1] as unknown as typeof raw.vehTotalLaps;
    raw.vehBestLapTime = [
      0, 132.8, 137.1,
    ] as unknown as typeof raw.vehBestLapTime;

    const t = mapLmuTelemetry(raw);

    expect((t.CarIdxLap?.value as number[])[0]).toBe(0);
    expect((t.CarIdxBestLapTime?.value as number[])[0]).toBe(-1);
  });

  it('reports the player as absent when there is no player car', () => {
    const raw = fixture();
    raw.playerHasVehicle = false;
    raw.playerVehicleIdx = -1;

    const t = mapLmuTelemetry(raw);

    expect(t.LapBestLapTime?.value[0]).toBe(-1);
    expect(t.LapLastLapTime?.value[0]).toBe(-1);
    expect(t.PlayerTrackSurface?.value[0]).toBe(-1);
  });

  it('leaves the gap fields at zero, which is what iRacing uses there', () => {
    // CarIdxF2Time and CarIdxEstTime are 0-for-absent in iRacing's own
    // telemetry, so a sentinel here would be the bug.
    const t = mapLmuTelemetry(withHole());

    expect((t.CarIdxF2Time?.value as number[])[0]).toBe(0);
    expect((t.CarIdxEstTime?.value as number[])[0]).toBe(50);
  });
});

describe('mapLmuTelemetry fuel', () => {
  it('derives the fraction from litres and capacity', () => {
    const t = mapLmuTelemetry(fixture());
    expect(t.FuelLevel?.value[0]).toBe(42);
    expect(t.FuelLevelPct?.value[0]).toBeCloseTo(42 / 110);
  });

  it('reports zero rather than a wrong fraction when capacity is unknown', () => {
    // Nothing better is expressible here: the fuel processor coerces a
    // missing value to 0 on its way out and FuelProjectionSnapshot requires
    // a number, so absence cannot cross that boundary. The fuel calculator
    // only trusts a fraction between 0.01 and 0.99, so a 0 makes it estimate
    // the tank -- which is exactly what it would do for an absent value.
    const raw = fixture();
    raw.fuelCapacity = undefined;

    const t = mapLmuTelemetry(raw);

    expect(t.FuelLevel?.value[0]).toBe(42);
    expect(t.FuelLevelPct?.value[0]).toBe(0);
  });

  it('does not divide by a zero capacity', () => {
    const raw = fixture();
    raw.fuelCapacity = 0;

    const t = mapLmuTelemetry(raw);

    expect(t.FuelLevelPct?.value[0]).toBe(0);
    expect(Number.isFinite(t.FuelLevelPct?.value[0] as number)).toBe(true);
  });
});

describe('mapLmuTelemetry session lap limit', () => {
  /** Session ids below 10 are practice and qualifying; 10 and up are races. */
  const RACE = 10;

  it('counts down the laps of a lap-limited race', () => {
    const raw = fixture();
    raw.session = RACE;

    const t = mapLmuTelemetry(raw);

    // maxLaps 12, and the player (index 1) has completed 3.
    expect(t.SessionLapsTotal?.value[0]).toBe(12);
    expect(t.SessionLapsRemain?.value[0]).toBe(9);
  });

  it('reports no lap limit in practice and qualifying', () => {
    // The bug this fixes: mMaxLaps is not a lap count in a timed session, and
    // passing it through made the fuel calculator cap it at 1000 laps and ask
    // for thousands of litres.
    for (const session of [0, 1, 5, 8]) {
      const raw = fixture();
      raw.session = session;

      const t = mapLmuTelemetry(raw);

      expect(t.SessionLapsRemain?.value[0]).toBe(TIMED_SESSION_LAPS);
      expect(t.SessionLapsTotal?.value[0]).toBe(TIMED_SESSION_LAPS);
    }
  });

  it('reports no lap limit for a timed race', () => {
    // An endurance race is a race, but still has no lap limit. rF2 signals
    // that with a value far beyond any real race.
    const raw = fixture();
    raw.session = RACE;
    raw.maxLaps = 2147483647;

    const t = mapLmuTelemetry(raw);

    expect(t.SessionLapsRemain?.value[0]).toBe(TIMED_SESSION_LAPS);
    expect(t.SessionLapsTotal?.value[0]).toBe(TIMED_SESSION_LAPS);
  });

  it('reports no lap limit when a race reports zero laps', () => {
    const raw = fixture();
    raw.session = RACE;
    raw.maxLaps = 0;

    const t = mapLmuTelemetry(raw);

    expect(t.SessionLapsRemain?.value[0]).toBe(TIMED_SESSION_LAPS);
  });

  it('never reports a negative remaining count', () => {
    // Past the limit on the last lap.
    const raw = fixture();
    raw.session = RACE;
    raw.maxLaps = 2;

    const t = mapLmuTelemetry(raw);

    expect(t.SessionLapsRemain?.value[0]).toBe(0);
  });
});

describe('mapLmuTelemetry brake bias', () => {
  /**
   * LMU publishes only mRearBrakeBias, as a 0-1 fraction; there is no
   * mFrontBrakeBias, front is simply its complement. dcBrakeBias is percent
   * front, which is how the widget formats it, so the complement has to be
   * scaled -- otherwise a 50.8:49.2 split in LMU's own UI showed as "0.5%"
   * and looked frozen as it was adjusted.
   */
  it('reports percent front, matching the split LMU shows', () => {
    const raw = { ...fixture(), rearBrakeBias: 0.492 };

    const t = mapLmuTelemetry(raw);

    expect(t.dcBrakeBias.value[0]).toBeCloseTo(50.8, 4);
  });

  it('does not publish the bias a second time as a rear brake valve', () => {
    // It used to, which put a Rear Brake Valve column on screen reading the
    // same percentage as the Brake Bias column next to it.
    const t = mapLmuTelemetry({ ...fixture(), rearBrakeBias: 0.492 });

    expect(t.dcPeakBrakeBias).toBeUndefined();
  });

  it('moves a full point of bias as a full point', () => {
    const forward = mapLmuTelemetry({ ...fixture(), rearBrakeBias: 0.46 });
    const back = mapLmuTelemetry({ ...fixture(), rearBrakeBias: 0.47 });

    expect(
      (forward.dcBrakeBias.value[0] as number) -
        (back.dcBrakeBias.value[0] as number)
    ).toBeCloseTo(1, 4);
  });

  it('reports no bias when the sim omits it', () => {
    const t = mapLmuTelemetry({ ...fixture(), rearBrakeBias: undefined });

    expect(t.dcBrakeBias.value[0]).toBe(0);
  });
});

describe('mapLmuTelemetry REST channels', () => {
  it('omits the channels entirely when no REST data is supplied', () => {
    // What keeps iRacing and every pre-existing spec unaffected: absent, not
    // present-and-zero.
    const t = mapLmuTelemetry(fixture());

    expect(t.LmuPitStopTime).toBeUndefined();
    expect(t.LmuRepairTime).toBeUndefined();
  });

  it('publishes the cells it is given', () => {
    const t = mapLmuTelemetry(fixture(), undefined, undefined, {
      pitStopTime: { value: [32.5] },
      repairTime: { value: [12.25] },
    });

    expect(t.LmuPitStopTime?.value[0]).toBe(32.5);
    expect(t.LmuRepairTime?.value[0]).toBe(12.25);
  });

  it('hands the cell over by reference rather than copying it', () => {
    // The zero-allocation read path depends on this. The poller replaces a
    // cell on change, so there is nothing to clone per frame.
    const cell = { value: [32.5] } as const;
    const t = mapLmuTelemetry(fixture(), undefined, undefined, {
      pitStopTime: cell,
    });

    expect(t.LmuPitStopTime).toBe(cell);
  });

  it('publishes only the cells present, leaving the rest absent', () => {
    const t = mapLmuTelemetry(fixture(), undefined, undefined, {
      repairTime: { value: [5] },
    });

    expect(t.LmuPitStopTime).toBeUndefined();
    expect(t.LmuRepairTime?.value[0]).toBe(5);
  });
});

describe('mapLmuTelemetry virtual energy', () => {
  it('publishes the shared-memory energy channels', () => {
    const t = mapLmuTelemetry({
      ...fixture(),
      virtualEnergy: 0.62,
      stateOfCharge: 0.4,
      regen: 0.1,
    });

    expect(t.LmuVirtualEnergy?.value[0]).toBeCloseTo(0.62, 5);
    expect(t.LmuStateOfCharge?.value[0]).toBeCloseTo(0.4, 5);
    expect(t.LmuRegen?.value[0]).toBeCloseTo(0.1, 5);
  });

  it('publishes a zero rather than treating it as absent', () => {
    // A car with no hybrid system reports 0, and that is a real reading. Only
    // a tape or a pre-export build omits the field entirely.
    const t = mapLmuTelemetry({ ...fixture(), virtualEnergy: 0 });

    expect(t.LmuVirtualEnergy?.value[0]).toBe(0);
  });

  it('omits the channels when the addon does not export them', () => {
    const t = mapLmuTelemetry({
      ...fixture(),
      virtualEnergy: undefined,
      stateOfCharge: undefined,
      regen: undefined,
    });

    expect(t.LmuVirtualEnergy).toBeUndefined();
    expect(t.LmuStateOfCharge).toBeUndefined();
    expect(t.LmuRegen).toBeUndefined();
  });
});

describe('mapLmuTelemetry class position', () => {
  it('ranks a practice session by best lap time, within class', () => {
    // Session 1 is practice. Best laps are 134.5, 132.8, 137.1 and the classes
    // are [0, 0, 1], so slot 1 leads class 0 ahead of slot 0, and slot 2 is
    // alone in class 1.
    const t = mapLmuTelemetry(fixture());
    const positions = t.CarIdxClassPosition.value as number[];

    expect(positions).toEqual([2, 1, 1]);
  });

  it('does not simply echo the slot order', () => {
    // The symptom this guards: a column counting 1,2,3 down the car list
    // regardless of who is quickest.
    const t = mapLmuTelemetry(fixture());
    const positions = t.CarIdxClassPosition.value as number[];

    expect(positions).not.toEqual([1, 2, 3]);
  });

  it('publishes a non-empty array, so the fallback is not reached', () => {
    // Empty means useDriverPositions falls through to the qualifying grid,
    // which under LMU practice is entry order.
    const t = mapLmuTelemetry(fixture());

    expect((t.CarIdxClassPosition.value as number[]).length).toBeGreaterThan(0);
  });
});

describe('mapLmuTelemetry outright position', () => {
  it('orders practice by best lap, not by the entry order LMU reports', () => {
    // The symptom: the standings sort rows on CarIdxPosition, so while this
    // echoed mPlace the class column was right and the list still read as
    // car-number order. Fixture best laps are 134.5, 132.8, 137.1.
    const t = mapLmuTelemetry(fixture());

    expect(t.CarIdxPosition.value).toEqual([2, 1, 3]);
  });

  it('keeps the sim-reported places in a race', () => {
    // mPlace already accounts for laps completed and sector order, which a
    // best-lap sort would throw away.
    const raw = {
      ...fixture(),
      session: 10,
      vehPlaces: new Int32Array([3, 1, 2]),
    };

    const t = mapLmuTelemetry(raw);

    expect(t.CarIdxPosition.value).toEqual([3, 1, 2]);
  });

  it('agrees with the class column about who is ahead', () => {
    // Both come from one ordering pass, so they cannot disagree.
    const t = mapLmuTelemetry(fixture());
    const outright = t.CarIdxPosition.value as number[];
    const inClass = t.CarIdxClassPosition.value as number[];

    // Slot 1 leads class 0 and is also outright first.
    expect(inClass[1]).toBe(1);
    expect(outright[1]).toBe(1);
    expect(outright[0]).toBeGreaterThan(outright[1]);
  });
});

describe('mapLmuTelemetry adjustable dials', () => {
  // Several of these dc* channels are absent from the generated Telemetry
  // type, which covers only the variables iRacing's own capture listed.
  // CarSystemsProcessor reads them by string key, so this does too.
  const dial = (t: ReturnType<typeof mapLmuTelemetry>, key: string) =>
    (t as unknown as Record<string, { value: unknown[] } | undefined>)[key];

  it('publishes a dial the car has', () => {
    const t = mapLmuTelemetry({
      ...fixture(),
      abs: 4,
      absMax: 10,
      motorMap: 3,
      motorMapMax: 9,
      frontAntiSway: 2,
      frontAntiSwayMax: 5,
      rearAntiSway: 1,
      rearAntiSwayMax: 5,
    });

    expect(dial(t, 'dcABS')?.value[0]).toBe(4);
    expect(dial(t, 'dcEnginePower')?.value[0]).toBe(3);
    expect(dial(t, 'dcAntiRollFront')?.value[0]).toBe(2);
    expect(dial(t, 'dcAntiRollRear')?.value[0]).toBe(1);
  });

  it('omits a dial the car does not have', () => {
    // Setting and max both zero is how LMU reports a control that is not
    // fitted. Publishing it would give the car a row reading "off" forever,
    // and the row is latched for the session once discovered.
    const t = mapLmuTelemetry({ ...fixture(), abs: 0, absMax: 0 });

    expect(dial(t, 'dcABS')).toBeUndefined();
  });

  it('keeps a dial the driver has switched off', () => {
    const t = mapLmuTelemetry({ ...fixture(), abs: 0, absMax: 10 });

    expect(dial(t, 'dcABS')?.value[0]).toBe(0);
  });

  it('publishes each traction dial on its own channel and leaves TC2 empty', () => {
    const t = mapLmuTelemetry({
      ...fixture(),
      tc: 5,
      tcMax: 11,
      tcSlip: 3,
      tcSlipMax: 6,
      tcCut: 2,
      tcCutMax: 6,
    });

    expect(dial(t, 'dcTractionControl')?.value[0]).toBe(5);
    expect(dial(t, 'LmuTCSlip')?.value[0]).toBe(3);
    expect(dial(t, 'LmuTCCut')?.value[0]).toBe(2);
    expect(dial(t, 'dcTractionControl2')).toBeUndefined();
  });

  it('keeps slip and cut off the TC column when the car has no overall level', () => {
    const t = mapLmuTelemetry({
      ...fixture(),
      tcSlip: 3,
      tcSlipMax: 6,
      tcCut: 2,
      tcCutMax: 6,
    });

    expect(dial(t, 'dcTractionControl')).toBeUndefined();
    expect(dial(t, 'LmuTCSlip')?.value[0]).toBe(3);
    expect(dial(t, 'LmuTCCut')?.value[0]).toBe(2);
  });

  it('publishes no traction row for a car with no traction control', () => {
    const t = mapLmuTelemetry(fixture());

    expect(dial(t, 'dcTractionControl')).toBeUndefined();
    expect(dial(t, 'dcTractionControl2')).toBeUndefined();
    expect(dial(t, 'LmuTCSlip')).toBeUndefined();
    expect(dial(t, 'LmuTCCut')).toBeUndefined();
  });
});

describe('LmuDentSeverity', () => {
  it('publishes LMU dent order and wheel flags from the fixture', () => {
    const t = mapLmuTelemetry(fixture());
    expect(t.LmuDentSeverity?.value).toEqual([0, 1, 0, 0, 0, 0, 2, 0]);
    expect(t.LmuWheelDetached?.value).toEqual([false, false, false, false]);
    expect(t.LmuBodyDetached?.value[0]).toBe(false);
    expect(t.LmuLastImpactET?.value[0]).toBe(240.1);
    expect(t.LmuLastImpactPos?.value).toEqual([0.4, 0, -1.2]);
  });

  it('keeps a detached wheel in its own slot', () => {
    const t = mapLmuTelemetry({
      ...fixture(),
      wheelDetached: new Uint8Array([0, 1, 0, 0]),
    });
    expect(t.LmuWheelDetached?.value).toEqual([false, true, false, false]);
  });

  it('republishes the same damage cells while nothing is damaged further', () => {
    const first = mapLmuTelemetry(fixture());
    const second = mapLmuTelemetry(fixture());

    expect(second.LmuDentSeverity).toBe(first.LmuDentSeverity);
    expect(second.LmuWheelDetached).toBe(first.LmuWheelDetached);
    expect(second.LmuBodyDetached).toBe(first.LmuBodyDetached);
    expect(second.LmuLastImpactET).toBe(first.LmuLastImpactET);
    expect(second.LmuLastImpactPos).toBe(first.LmuLastImpactPos);
  });

  it('publishes a new damage cell when a value changes', () => {
    const before = mapLmuTelemetry(fixture());
    const after = mapLmuTelemetry({ ...fixture(), lastImpactET: 300.5 });

    expect(after.LmuLastImpactET).not.toBe(before.LmuLastImpactET);
    expect(after.LmuLastImpactET?.value[0]).toBe(300.5);
    expect(after.LmuDentSeverity).toBe(before.LmuDentSeverity);
  });

  it('keeps the same damage cell across an unrelated change', () => {
    const before = mapLmuTelemetry(fixture());
    const after = mapLmuTelemetry({ ...fixture(), filteredThrottle: 0.1 });

    expect(after.LmuWheelDetached).toBe(before.LmuWheelDetached);
    expect(after.LmuLastImpactPos).toBe(before.LmuLastImpactPos);
  });

  it('does not force rear-center when the body is detached', () => {
    const t = mapLmuTelemetry({
      ...fixture(),
      dentSeverity: new Uint8Array([0, 0, 0, 0, 1, 0, 0, 0]),
      bodyDetached: true,
    });
    expect(t.LmuDentSeverity?.value?.[4]).toBe(1);
    expect(t.LmuBodyDetached?.value[0]).toBe(true);
  });
});

describe('mapLmuTelemetry held cells', () => {
  it('republishes the same scalar cells while nothing changes', () => {
    const first = mapLmuTelemetry(fixture());
    const second = mapLmuTelemetry(fixture());

    expect(second.Throttle).toBe(first.Throttle);
    expect(second.SessionTime).toBe(first.SessionTime);
    expect(second.IsOnTrack).toBe(first.IsOnTrack);
    expect(second.LFtempCL).toBe(first.LFtempCL);
  });

  it('publishes a new scalar cell when the value changes', () => {
    const before = mapLmuTelemetry(fixture());
    const after = mapLmuTelemetry({ ...fixture(), filteredThrottle: 0.25 });

    expect(after.Throttle).not.toBe(before.Throttle);
    expect(after.Throttle.value[0]).toBe(0.25);
    expect(before.Throttle.value[0]).toBe(0.79);
    expect(after.SessionTime).toBe(before.SessionTime);
  });

  it('republishes the same per-car arrays while no car changes', () => {
    const first = mapLmuTelemetry(fixture());
    const second = mapLmuTelemetry(fixture());

    expect(second.CarIdxLapDistPct).toBe(first.CarIdxLapDistPct);
    expect(second.CarIdxLastLapTime).toBe(first.CarIdxLastLapTime);
    expect(second.CarIdxOnPitRoad).toBe(first.CarIdxOnPitRoad);
    expect(second.LmuCarIdxRelativeLateral).toBe(
      first.LmuCarIdxRelativeLateral
    );
    expect(second.LmuCurrentSectorTimes).toBe(first.LmuCurrentSectorTimes);
  });

  it('publishes a new per-car array when one car changes', () => {
    const before = mapLmuTelemetry(fixture());
    const after = mapLmuTelemetry({
      ...fixture(),
      vehLastLapTime: Float64Array.from([135.6, 133.4, 137.2]),
    });

    expect(after.CarIdxLastLapTime).not.toBe(before.CarIdxLastLapTime);
    expect(after.CarIdxLastLapTime.value).toEqual([135.6, 133.4, 137.2]);
    expect(after.CarIdxBestLapTime).toBe(before.CarIdxBestLapTime);
  });

  it('leaves a frame already handed out exactly as it was', () => {
    const before = mapLmuTelemetry(fixture());
    const laps = [...(before.CarIdxLastLapTime.value as number[])];
    const pits = [...(before.CarIdxOnPitRoad.value as boolean[])];
    const lateral = [...(before.LmuCarIdxRelativeLateral?.value ?? [])];

    mapLmuTelemetry({
      ...fixture(),
      vehLastLapTime: Float64Array.from([0, 0, 0]),
      vehInPits: Uint8Array.from([1, 1, 0]),
      vehPosX: Float64Array.from([2, 0, 20]),
    });

    expect(before.CarIdxLastLapTime.value).toEqual(laps);
    expect(before.CarIdxOnPitRoad.value).toEqual(pits);
    expect(before.LmuCarIdxRelativeLateral?.value).toEqual(lateral);
  });

  it('never publishes the arrays it fills internally', () => {
    const first = mapLmuTelemetry(fixture());
    const second = mapLmuTelemetry({
      ...fixture(),
      vehLapDistPct: Float64Array.from([0.41, 0.61, 0.21]),
    });

    expect(second.CarIdxLapDistPct.value).not.toBe(
      first.CarIdxLapDistPct.value
    );
    expect(first.CarIdxLapDistPct.value).toEqual([0.4, 0.6, 0.2]);
    expect(second.CarIdxLapDistPct.value).toEqual([0.41, 0.61, 0.21]);
  });
});

describe('LmuDentSeverity', () => {
  it('publishes LMU dent order and wheel flags from the fixture', () => {
    const t = mapLmuTelemetry(fixture());
    expect(t.LmuDentSeverity?.value).toEqual([0, 1, 0, 0, 0, 0, 2, 0]);
    expect(t.LmuWheelDetached?.value).toEqual([false, false, false, false]);
    expect(t.LmuBodyDetached?.value[0]).toBe(false);
    expect(t.LmuLastImpactET?.value[0]).toBe(240.1);
    expect(t.LmuLastImpactPos?.value).toEqual([0.4, 0, -1.2]);
  });

  it('keeps a detached wheel in its own slot', () => {
    const t = mapLmuTelemetry({
      ...fixture(),
      wheelDetached: new Uint8Array([0, 1, 0, 0]),
    });
    expect(t.LmuWheelDetached?.value).toEqual([false, true, false, false]);
  });

  it('republishes the same damage cells while nothing is damaged further', () => {
    const first = mapLmuTelemetry(fixture());
    const second = mapLmuTelemetry(fixture());

    expect(second.LmuDentSeverity).toBe(first.LmuDentSeverity);
    expect(second.LmuWheelDetached).toBe(first.LmuWheelDetached);
    expect(second.LmuBodyDetached).toBe(first.LmuBodyDetached);
    expect(second.LmuLastImpactET).toBe(first.LmuLastImpactET);
    expect(second.LmuLastImpactPos).toBe(first.LmuLastImpactPos);
  });

  it('publishes a new damage cell when a value changes', () => {
    const before = mapLmuTelemetry(fixture());
    const after = mapLmuTelemetry({ ...fixture(), lastImpactET: 300.5 });

    expect(after.LmuLastImpactET).not.toBe(before.LmuLastImpactET);
    expect(after.LmuLastImpactET?.value[0]).toBe(300.5);
    expect(after.LmuDentSeverity).toBe(before.LmuDentSeverity);
  });

  it('keeps the same damage cell across an unrelated change', () => {
    const before = mapLmuTelemetry(fixture());
    const after = mapLmuTelemetry({ ...fixture(), filteredThrottle: 0.1 });

    expect(after.LmuWheelDetached).toBe(before.LmuWheelDetached);
    expect(after.LmuLastImpactPos).toBe(before.LmuLastImpactPos);
  });

  it('does not force rear-center when the body is detached', () => {
    const t = mapLmuTelemetry({
      ...fixture(),
      dentSeverity: new Uint8Array([0, 0, 0, 0, 1, 0, 0, 0]),
      bodyDetached: true,
    });
    expect(t.LmuDentSeverity?.value?.[4]).toBe(1);
    expect(t.LmuBodyDetached?.value[0]).toBe(true);
  });
});

describe('mapLmuTelemetry held cells', () => {
  it('republishes the same scalar cells while nothing changes', () => {
    const first = mapLmuTelemetry(fixture());
    const second = mapLmuTelemetry(fixture());

    expect(second.Throttle).toBe(first.Throttle);
    expect(second.SessionTime).toBe(first.SessionTime);
    expect(second.IsOnTrack).toBe(first.IsOnTrack);
    expect(second.LFtempCL).toBe(first.LFtempCL);
  });

  it('publishes a new scalar cell when the value changes', () => {
    const before = mapLmuTelemetry(fixture());
    const after = mapLmuTelemetry({ ...fixture(), filteredThrottle: 0.25 });

    expect(after.Throttle).not.toBe(before.Throttle);
    expect(after.Throttle.value[0]).toBe(0.25);
    expect(before.Throttle.value[0]).toBe(0.79);
    expect(after.SessionTime).toBe(before.SessionTime);
  });

  it('republishes the same per-car arrays while no car changes', () => {
    const first = mapLmuTelemetry(fixture());
    const second = mapLmuTelemetry(fixture());

    expect(second.CarIdxLapDistPct).toBe(first.CarIdxLapDistPct);
    expect(second.CarIdxLastLapTime).toBe(first.CarIdxLastLapTime);
    expect(second.CarIdxOnPitRoad).toBe(first.CarIdxOnPitRoad);
    expect(second.LmuCarIdxRelativeLateral).toBe(
      first.LmuCarIdxRelativeLateral
    );
    expect(second.LmuCurrentSectorTimes).toBe(first.LmuCurrentSectorTimes);
  });

  it('publishes a new per-car array when one car changes', () => {
    const before = mapLmuTelemetry(fixture());
    const after = mapLmuTelemetry({
      ...fixture(),
      vehLastLapTime: Float64Array.from([135.6, 133.4, 137.2]),
    });

    expect(after.CarIdxLastLapTime).not.toBe(before.CarIdxLastLapTime);
    expect(after.CarIdxLastLapTime.value).toEqual([135.6, 133.4, 137.2]);
    expect(after.CarIdxBestLapTime).toBe(before.CarIdxBestLapTime);
  });

  it('leaves a frame already handed out exactly as it was', () => {
    const before = mapLmuTelemetry(fixture());
    const laps = [...(before.CarIdxLastLapTime.value as number[])];
    const pits = [...(before.CarIdxOnPitRoad.value as boolean[])];
    const lateral = [...(before.LmuCarIdxRelativeLateral?.value ?? [])];

    mapLmuTelemetry({
      ...fixture(),
      vehLastLapTime: Float64Array.from([0, 0, 0]),
      vehInPits: Uint8Array.from([1, 1, 0]),
      vehPosX: Float64Array.from([2, 0, 20]),
    });

    expect(before.CarIdxLastLapTime.value).toEqual(laps);
    expect(before.CarIdxOnPitRoad.value).toEqual(pits);
    expect(before.LmuCarIdxRelativeLateral?.value).toEqual(lateral);
  });

  it('never publishes the arrays it fills internally', () => {
    const first = mapLmuTelemetry(fixture());
    const second = mapLmuTelemetry({
      ...fixture(),
      vehLapDistPct: Float64Array.from([0.41, 0.61, 0.21]),
    });

    expect(second.CarIdxLapDistPct.value).not.toBe(
      first.CarIdxLapDistPct.value
    );
    expect(first.CarIdxLapDistPct.value).toEqual([0.4, 0.6, 0.2]);
    expect(second.CarIdxLapDistPct.value).toEqual([0.41, 0.61, 0.21]);
  });
});

describe('mapLmuTelemetry penalty kinds', () => {
  const channels = {
    kind: { value: [0, 1, 2, 3] },
    penaltySeconds: { value: [0, 0, 0, 30] },
  };

  const mapped = () =>
    mapLmuTelemetry(
      fixture(),
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      channels
    );

  it('publishes the per-car cells the caller built', () => {
    const t = mapped();
    expect(t.LmuCarIdxPenaltyKind?.value).toEqual([0, 1, 2, 3]);
    expect(t.LmuCarIdxPenaltySeconds?.value).toEqual([0, 0, 0, 30]);
  });

  it('hands the cells over by reference rather than copying them', () => {
    // The loop runs every 8 ms. A copy per frame is an allocation per frame,
    // for a value that changes a handful of times a session.
    expect(mapped().LmuCarIdxPenaltyKind?.value).toBe(channels.kind.value);
  });

  it('leaves both channels absent when nothing is known', () => {
    // The websocket is the only source of a kind, so a build or a moment
    // without it publishes nothing rather than a grid of zeroes -- which
    // every consumer would read as "known clean".
    const t = mapLmuTelemetry(fixture());
    expect(t.LmuCarIdxPenaltyKind).toBeUndefined();
    expect(t.LmuCarIdxPenaltySeconds).toBeUndefined();
  });

  it('still publishes the count, which comes from scoring', () => {
    expect(
      Array.isArray(mapLmuTelemetry(fixture()).LmuCarIdxPenalties?.value)
    ).toBe(true);
  });
});

describe('mapLmuTelemetry contacts', () => {
  it('publishes the contacts it is given, and no channel without them', () => {
    const contacts = {
      time: { value: [-1, 1249.5] },
      strength: { value: [-1, 2630] },
    };
    const t = mapLmuTelemetry(
      fixture(),
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      contacts
    );
    expect(t.LmuCarIdxContactTime).toBe(contacts.time);
    expect(t.LmuCarIdxContactStrength).toBe(contacts.strength);
    expect(mapLmuTelemetry(fixture()).LmuCarIdxContactTime).toBeUndefined();
  });
});

describe('mapLmuTelemetry finish status', () => {
  it("publishes each car's mFinishStatus as it stands", () => {
    // 0 none, 1 finished, 2 DNF, 3 DQ: the codes go out unchanged and the
    // renderer names them.
    const raw = { ...fixture(), vehFinishStatus: Int32Array.from([1, 2, 3]) };
    expect(mapLmuTelemetry(raw).LmuCarIdxFinishStatus?.value).toEqual([
      1, 2, 3,
    ]);
  });

  it('still raises Disqualify for a DQ, which race control reads', () => {
    const raw = { ...fixture(), vehFinishStatus: Int32Array.from([0, 0, 3]) };
    const flags = mapLmuTelemetry(raw).CarIdxSessionFlags.value as number[];
    expect(flags[2] & 0x00020000).toBe(0x00020000);
  });
});

describe('mapLmuTelemetry spectator focus', () => {
  const cells = (focus?: number) =>
    focus === undefined ? {} : { focusCarIdx: { value: [focus] } };

  const camCarIdx = (focus?: number, raw = fixture()) =>
    mapLmuTelemetry(raw, undefined, undefined, cells(focus)).CamCarIdx
      ?.value[0];

  it('follows the spectator camera', () => {
    // Every processor derives its focus from CamCarIdx, so this one channel
    // is the whole of following the camera.
    expect(camCarIdx(2)).toBe(2);
  });

  it('focuses slot 0 when the camera is on the first car', () => {
    expect(camCarIdx(0)).toBe(0);
  });

  it('falls back to the player when nothing is focused', () => {
    const playerIdx = mapLmuTelemetry(fixture()).PlayerCarIdx?.value[0];
    expect(camCarIdx(-1)).toBe(playerIdx);
    expect(camCarIdx(undefined)).toBe(playerIdx);
  });

  it('leaves the player index alone, which is a different fact', () => {
    // iRacing keeps DriverCarIdx and CamCarIdx apart; so do we. Fuel, inputs
    // and sector times stay the player's.
    const t = mapLmuTelemetry(fixture(), undefined, undefined, cells(2));
    expect(t.PlayerCarIdx?.value[0]).not.toBe(2);
  });

  it('focuses the watched car even with no player car at all', () => {
    // The case this exists for: while spectating, playerHasVehicle is false,
    // so the player index is -1 and there is nothing to fall back to.
    const spectating = { ...fixture(), playerHasVehicle: false };
    expect(camCarIdx(2, spectating as never)).toBe(2);
    expect(camCarIdx(undefined, spectating as never)).toBe(-1);
  });
});

describe('mapLmuTelemetry per-car speed', () => {
  it("publishes each car's own speed, and -1 where it reported no telemetry", () => {
    const raw = {
      ...fixture(),
      vehSpeed: Float64Array.from([41.5, 0, 63]),
      vehTelemetryAvailable: Uint8Array.from([1, 1, 0]),
    };
    expect(mapLmuTelemetry(raw).LmuCarIdxSpeed?.value).toEqual([41.5, 0, -1]);
  });

  it('leaves the channel absent without per-car speeds', () => {
    expect(mapLmuTelemetry(fixture()).LmuCarIdxSpeed).toBeUndefined();
  });
});

describe('mapLmuTelemetry per-car inputs', () => {
  const withInputs = () => ({
    ...fixture(),
    vehElapsedTime: Float64Array.from([100.5, 101.25, 99]),
    vehUnfilteredThrottle: Float64Array.from([1, 0.25, 0.5]),
    vehUnfilteredBrake: Float64Array.from([0, 0.75, 0.5]),
    vehGear: Int32Array.from([5, 2, -1]),
    vehAbsActive: Uint8Array.from([0, 1, 1]),
    vehLapInvalidated: Uint8Array.from([0, 1, 0]),
    vehCountLapFlag: Uint8Array.from([2, 2, 1]),
    vehTelemetryAvailable: Uint8Array.from([1, 1, 0]),
  });

  it("packs each car's clock, pedals and ABS, with -1 where it reported no telemetry", () => {
    expect(mapLmuTelemetry(withInputs()).LmuCarIdxInputs?.value).toEqual([
      100.5, 1, 0, 0, 101.25, 0.25, 0.75, 1, -1, -1, -1, 0,
    ]);
  });

  it('reuses two arrays for the inputs instead of allocating each poll', () => {
    const at = (elapsed: number) =>
      mapLmuTelemetry({
        ...withInputs(),
        vehElapsedTime: Float64Array.from([elapsed, 101.25, 99]),
      }).LmuCarIdxInputs;

    const first = at(200);
    expect(at(200)).toBe(first);
    const second = at(201);
    expect(second).not.toBe(first);
    expect(second?.value[0]).toBe(201);
    const third = at(202);
    expect(third).toBe(first);
    expect(third?.value[0]).toBe(202);
    expect(at(203)?.value).toBe(second?.value);
  });

  it("publishes each car's gear, lap-void flag and count-lap flag", () => {
    const t = mapLmuTelemetry(withInputs());
    expect(t.CarIdxGear?.value).toEqual([5, 2, -1]);
    expect(t.LmuCarIdxLapInvalidated?.value).toEqual([0, 1, 0]);
    expect(t.LmuCarIdxCountLapFlag?.value).toEqual([2, 2, 1]);
  });

  it('leaves the channels absent, and gears empty, without per-car inputs', () => {
    const t = mapLmuTelemetry(fixture());
    expect(t.LmuCarIdxInputs).toBeUndefined();
    expect(t.LmuCarIdxLapInvalidated).toBeUndefined();
    expect(t.LmuCarIdxCountLapFlag).toBeUndefined();
    expect(t.CarIdxGear?.value).toEqual([]);
  });
});
