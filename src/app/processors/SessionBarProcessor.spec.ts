import { describe, expect, it } from 'vitest';
import type { Driver, Session, Telemetry } from '@irdashies/types';
import { SessionBarProcessor } from './SessionBarProcessor';

describe('SessionBarProcessor', () => {
  it('refreshes incidents after a clock rewind and keeps the 5 Hz cadence', () => {
    const processor = new SessionBarProcessor();
    processor.init({} as Session);
    const frame = (time: number, incidents: number): Telemetry =>
      ({
        SessionTime: { value: [time] },
        SessionNum: { value: [2] },
        PlayerCarTeamIncidentCount: { value: [incidents] },
      }) as unknown as Telemetry;

    processor.onFrame(frame(600, 4));
    expect(processor.snapshot().incidents).toBe(4);
    const version = processor.snapshotVersion();
    processor.onFrame(frame(600.1, 5));
    expect(processor.snapshotVersion()).toBe(version);

    processor.onFrame(frame(0, 0));
    expect(processor.snapshot()).toMatchObject({ sessionNum: 2, incidents: 0 });
    const restartVersion = processor.snapshotVersion();
    expect(restartVersion).toBeGreaterThan(version);

    processor.onFrame(frame(0.1, 1));
    expect(processor.snapshot().incidents).toBe(0);
    expect(processor.snapshotVersion()).toBe(restartVersion);
    processor.onFrame(frame(0.2, 1));
    expect(processor.snapshot().incidents).toBe(1);
    expect(processor.snapshotVersion()).toBeGreaterThan(restartVersion);
    processor.onFrame(frame(30, 2));
    expect(processor.snapshot().incidents).toBe(2);
  });

  it('returns snapshots detached from reusable processor buffers', () => {
    const processor = new SessionBarProcessor();
    processor.init({
      DriverInfo: {
        DriverCarIdx: 0,
        Drivers: [{ CarIdx: 0, CarID: 67, CarClassID: 1 }],
      },
    } as unknown as Session);
    processor.onFrame({
      SessionTime: { value: [1] },
      SessionNum: { value: [1] },
      CarIdxPosition: { value: [1] },
    } as unknown as Telemetry);
    const published = processor.snapshot();
    processor.onFrame({
      SessionTime: { value: [1.2] },
      SessionNum: { value: [1] },
      CarIdxPosition: { value: [2] },
    } as unknown as Telemetry);
    expect(published.competitorPositions).toEqual([1]);
    expect(processor.snapshot().competitorPositions).toEqual([2]);
  });

  it('recomputes positions for a new session while time stands still', () => {
    const processor = new SessionBarProcessor();
    const session = {
      DriverInfo: {
        DriverCarIdx: 1,
        Drivers: [
          { CarIdx: 0, CarID: 1, CarClassID: 1 },
          { CarIdx: 1, CarID: 1, CarClassID: 1 },
        ],
      },
      SessionInfo: { Sessions: [{ SessionNum: 1, SessionType: 'Race' }] },
    } as unknown as Session;
    const frame = (positions: number[]) =>
      ({
        SessionTime: { value: [5] },
        SessionNum: { value: [1] },
        CarIdxPosition: { value: positions },
        CarIdxClassPosition: { value: positions },
      }) as unknown as Telemetry;
    processor.init(session);
    processor.onFrame(frame([1, 2]));
    expect(processor.snapshot()).toMatchObject({
      playerClassPosition: 2,
      playerClassSize: 2,
    });

    processor.init({
      ...session,
      DriverInfo: {
        ...session.DriverInfo,
        Drivers: [{ CarIdx: 1, CarID: 1, CarClassID: 1 }],
      },
    } as unknown as Session);
    processor.onFrame(frame([0, 1]));
    expect(processor.snapshot()).toMatchObject({
      playerClassPosition: 1,
      playerClassSize: 1,
    });

    processor.onFrame(frame([0, 2]));
    expect(processor.snapshot().playerClassPosition).toBe(1);
  });

  it('recomputes for a new session when a pause lands between samples', () => {
    const processor = new SessionBarProcessor();
    const drivers = [
      { CarIdx: 0, CarID: 1, CarClassID: 1 },
      { CarIdx: 1, CarID: 1, CarClassID: 1 },
    ];
    const session = (list: typeof drivers) =>
      ({
        DriverInfo: { DriverCarIdx: 1, Drivers: list },
        SessionInfo: { Sessions: [{ SessionNum: 1, SessionType: 'Race' }] },
      }) as unknown as Session;
    const frame = (time: number, positions: number[]) =>
      ({
        SessionTime: { value: [time] },
        SessionNum: { value: [1] },
        CarIdxPosition: { value: positions },
        CarIdxClassPosition: { value: positions },
      }) as unknown as Telemetry;
    processor.init(session(drivers));
    processor.onFrame(frame(5, [1, 2]));
    processor.onFrame(frame(5.1, [1, 2]));
    processor.init(session([drivers[1]]));
    processor.onFrame(frame(5.1, [0, 1]));
    expect(processor.snapshot()).toMatchObject({
      playerClassPosition: 1,
      playerClassSize: 1,
    });
  });

  it('projects the auxiliary session bar state and resets with lifecycle', () => {
    const processor = new SessionBarProcessor();
    processor.init({
      WeekendInfo: {
        TrackDisplayName: 'Okayama',
        WeekendOptions: { IncidentLimit: 17 },
      },
      DriverInfo: {
        DriverCarIdx: 0,
        Drivers: [{ CarIdx: 0, CarID: 67, CarClassID: 1 }],
      },
      SessionInfo: {
        Sessions: [{ SessionNum: 1, SessionName: 'Race', SessionType: 'Race' }],
      },
    } as unknown as Session);
    processor.onFrame({
      SessionTime: { value: [1] },
      SessionNum: { value: [1] },
      DisplayUnits: { value: [1] },
      FuelLevel: { value: [30] },
      PlayerCarTeamIncidentCount: { value: [2] },
      CarIdxPosition: { value: [1] },
      CarIdxClassPosition: { value: [1] },
      CarIdxBestLapTime: { value: [90] },
      Lap: { value: [2] },
      Speed: { value: [50] },
    } as unknown as Telemetry);
    expect(processor.snapshot()).toMatchObject({
      sessionName: 'Race',
      trackDisplayName: 'Okayama',
      fuelLevel: 30,
      incidents: 2,
      playerClassPosition: 1,
      playerClassSize: 1,
      sessionBestLap: 90,
    });
    processor.onFrame({
      SessionTime: { value: [1.05] },
      SessionNum: { value: [1] },
      Lap: { value: [2] },
      Speed: { value: [70] },
    } as unknown as Telemetry);
    processor.onFrame({
      SessionTime: { value: [1.2] },
      SessionNum: { value: [1] },
      Lap: { value: [3] },
      Speed: { value: [40] },
    } as unknown as Telemetry);
    expect(processor.snapshot()).toMatchObject({
      lastLapTopSpeed: 70,
      sessionBestTopSpeed: 70,
    });
    processor.onLifecycle({ type: 'disconnect' });
    expect(processor.snapshot()).toMatchObject({
      sessionNum: null,
      incidents: 0,
    });
  });
});

describe('SessionBarProcessor strength of field', () => {
  const player = { CarIdx: 0, CarClassID: 1, IRating: 1000 };
  const teammate = { CarIdx: 1, CarClassID: 1, IRating: 2000, UserID: 10 };
  const opponent = { CarIdx: 2, CarClassID: 1, IRating: 3000 };
  const session = (drivers: Partial<Driver>[], subSessionId = 1) =>
    ({
      WeekendInfo: { SubSessionID: subSessionId },
      DriverInfo: { DriverCarIdx: 0, Drivers: drivers },
    }) as Session;
  const frame = (time: number, sessionNum = 2) =>
    ({
      SessionTime: { value: [time] },
      SessionNum: { value: [sessionNum] },
      CamCarIdx: { value: [3] },
    }) as unknown as Telemetry;

  it('uses only rated participants in the player’s class', () => {
    const processor = new SessionBarProcessor();
    processor.init(
      session([
        player,
        teammate,
        { CarIdx: 3, CarClassID: 2, IRating: 5000 },
        { CarIdx: 4, CarClassID: 1, IRating: 3000, IsSpectator: 1 },
        { CarIdx: 5, CarClassID: 1, IRating: 3000, CarIsPaceCar: 1 },
        { CarIdx: 6, CarClassID: 1, IRating: 3000, CarIsAI: 1 },
        { CarIdx: 7, CarClassID: 1, IRating: -1 },
      ])
    );
    processor.onFrame(frame(1));

    expect(processor.snapshot().playerStrengthOfField).toBe(1446);
  });

  it('rates the player’s sim class, hidden league cars included', () => {
    const processor = new SessionBarProcessor();
    processor.init({
      WeekendInfo: { SubSessionID: 1 },
      DriverInfo: {
        DriverCarIdx: 0,
        Drivers: [
          { ...player, CarClassID: 900000, SimCarClassID: 1 },
          { CarIdx: 3, CarClassID: 900000, SimCarClassID: 2, IRating: 5000 },
        ],
        LeagueHiddenDrivers: [teammate],
      },
    } as unknown as Session);
    processor.onFrame(frame(1));

    expect(processor.snapshot().playerStrengthOfField).toBe(1446);
  });

  it('retains a retiring car and replaces the rating for a swapped driver', () => {
    const processor = new SessionBarProcessor();
    processor.init(session([player, teammate, opponent]));
    processor.onFrame(frame(1));
    expect(processor.snapshot().playerStrengthOfField).toBe(1858);

    processor.init(session([player, teammate, { ...opponent, IRating: -1 }]));
    processor.onFrame(frame(2));
    expect(processor.snapshot().playerStrengthOfField).toBe(1858);

    processor.init(
      session([player, { ...teammate, UserID: 11, IRating: 4000 }])
    );
    processor.onFrame(frame(3));
    expect(processor.snapshot().playerStrengthOfField).toBe(2321);
  });

  it('clears lap speeds and retains field ratings across a pause', () => {
    const processor = new SessionBarProcessor();
    const speedFrame = (time: number, lap: number, speed: number) =>
      ({
        ...frame(time),
        Lap: { value: [lap] },
        Speed: { value: [speed] },
      }) as Telemetry;
    processor.init(session([player, teammate]));
    processor.onFrame(speedFrame(1, 1, 70));
    processor.onFrame(speedFrame(2, 2, 90));
    expect(processor.snapshot().lastLapTopSpeed).toBe(70);

    processor.pause();
    expect(processor.snapshot()).toMatchObject({
      lastLapTopSpeed: null,
      sessionBestTopSpeed: null,
    });

    processor.init(session([player]));
    processor.onFrame(speedFrame(100, 4, 60));
    expect(processor.snapshot()).toMatchObject({
      lastLapTopSpeed: null,
      sessionBestTopSpeed: null,
      playerStrengthOfField: 1446,
    });

    processor.onFrame(speedFrame(101, 5, 50));
    expect(processor.snapshot()).toMatchObject({
      lastLapTopSpeed: 60,
      sessionBestTopSpeed: 60,
      playerStrengthOfField: 1446,
    });
  });

  it.each(['session number', 'subsession', 'rewind', 'disconnect'] as const)(
    'clears retained ratings on %s',
    (boundary) => {
      const processor = new SessionBarProcessor();
      processor.init(session([player, teammate]), 2);
      processor.onFrame(frame(10));
      expect(processor.snapshot().playerStrengthOfField).toBe(1446);

      if (boundary === 'disconnect') {
        processor.onLifecycle({ type: 'disconnect' });
        expect(processor.snapshot().playerStrengthOfField).toBeUndefined();
      }
      const nextSessionNum = boundary === 'session number' ? 3 : 2;
      processor.init(
        session([player], boundary === 'subsession' ? 2 : 1),
        nextSessionNum
      );
      processor.onFrame(frame(boundary === 'rewind' ? 1 : 11, nextSessionNum));

      expect(processor.snapshot().playerStrengthOfField).toBe(1000);
    }
  );

  it.each([
    ['the frame', false],
    ['the lifecycle event', true],
  ] as const)(
    'waits for new driver data when %s arrives before it',
    (_, emitLifecycleEvent) => {
      const processor = new SessionBarProcessor();
      processor.init(session([player, teammate]), 2);
      processor.onFrame(frame(10));
      expect(processor.snapshot().playerStrengthOfField).toBe(1446);

      processor.init(session([player, { ...teammate, IRating: 2200 }]), 2);
      if (emitLifecycleEvent) {
        processor.onLifecycle({ type: 'sessionNumChange' });
      }
      processor.onFrame(frame(11, 3));
      expect(processor.snapshot().playerStrengthOfField).toBeUndefined();

      processor.init(session([player, opponent]), 3);
      processor.onFrame(frame(12, 3));
      expect(processor.snapshot().playerStrengthOfField).toBe(1790);
    }
  );

  it('uses a matching roster already received before the lifecycle transition', () => {
    const processor = new SessionBarProcessor();
    processor.init(session([player, teammate]), 2);
    processor.onFrame(frame(10));

    processor.init(session([player, opponent]), 3);
    processor.onLifecycle({ type: 'sessionNumChange' });
    processor.onFrame(frame(11, 3));
    expect(processor.snapshot().playerStrengthOfField).toBe(1790);
  });

  it('waits for a matching roster when activated after a phase change', () => {
    const processor = new SessionBarProcessor();
    processor.init(session([player, teammate]), 2);
    processor.onFrame(frame(10, 3));
    expect(processor.snapshot().playerStrengthOfField).toBeUndefined();

    processor.init(session([player]), 3);
    processor.onFrame(frame(11, 3));
    expect(processor.snapshot().playerStrengthOfField).toBe(1000);
  });

  it('restores live field strength after replay without receiving new driver data', () => {
    const processor = new SessionBarProcessor();
    processor.init(session([player, teammate]));
    processor.onFrame(frame(1));
    processor.init(session([player]));
    processor.onFrame(frame(2));

    processor.onLifecycle({ type: 'enter', replay: true });
    processor.onFrame(frame(3));
    expect(processor.snapshot().playerStrengthOfField).toBeUndefined();

    processor.onLifecycle({ type: 'enter', replay: false });
    processor.onFrame(frame(4));
    expect(processor.snapshot().playerStrengthOfField).toBe(1446);
  });

  it('omits the value when no iRatings are available', () => {
    const processor = new SessionBarProcessor();
    processor.init(session([{ ...player, IRating: 0 }]));
    processor.onFrame(frame(1));

    expect(processor.snapshot().playerStrengthOfField).toBeUndefined();
  });
});
