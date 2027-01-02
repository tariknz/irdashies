import { describe, it, expect, vi, beforeEach } from 'vitest';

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

import { createSessionLifecycle } from './sessionLifecycle';
import type { Session, Telemetry } from '@irdashies/types';

const makeSession = (driverCarIdxs: number[]): Session =>
  ({
    DriverInfo: {
      Drivers: driverCarIdxs.map((CarIdx) => ({
        CarIdx,
        CarIsPaceCar: 0,
        IsSpectator: 0,
      })),
    },
  }) as unknown as Session;

const makeTelemetry = (sessionNum: number): Telemetry =>
  ({
    SessionNum: { value: [sessionNum] },
  }) as unknown as Telemetry;

const makeEmptySession = (): Session =>
  ({ DriverInfo: { Drivers: [] } }) as unknown as Session;

const makeSessionWithMissingDrivers = (): Session =>
  ({ DriverInfo: {} }) as unknown as Session;

const makeSessionList = (
  sessions: { SessionNum: number; SessionType: string }[],
  subSessionId?: number
): Session =>
  ({
    SessionInfo: { Sessions: sessions },
    DriverInfo: { Drivers: [{ CarIdx: 0, CarIsPaceCar: 0, IsSpectator: 0 }] },
    ...(subSessionId === undefined
      ? {}
      : { WeekendInfo: { SubSessionID: subSessionId } }),
  }) as unknown as Session;

const makeDrivingTelemetry = (
  sessionNum: number,
  flags: Record<string, boolean>
): Telemetry =>
  ({
    SessionNum: { value: [sessionNum] },
    ...Object.fromEntries(
      Object.entries(flags).map(([key, value]) => [key, { value: [value] }])
    ),
  }) as unknown as Telemetry;

describe('sessionLifecycle', () => {
  let lifecycle: ReturnType<typeof createSessionLifecycle>;

  beforeEach(() => {
    mockLoggerInfo.mockReset();
    mockLoggerWarn.mockReset();
    mockLoggerError.mockReset();
    lifecycle = createSessionLifecycle();
  });

  describe('session entry', () => {
    it('identifies recorded telemetry independently from live telemetry', () => {
      const enterSpy = vi.fn();
      lifecycle.onEnter(enterSpy);

      lifecycle._onEnter({ replay: true });
      lifecycle._onEnter({ replay: false });

      expect(enterSpy).toHaveBeenNthCalledWith(1, { replay: true });
      expect(enterSpy).toHaveBeenNthCalledWith(2, { replay: false });
    });
  });

  describe('driver joins', () => {
    it('fires onDriverJoined for each new carIdx', () => {
      const joinSpy = vi.fn();
      lifecycle.onDriverJoined(joinSpy);

      lifecycle._onSession(makeSession([0, 1, 2]));

      expect(joinSpy).toHaveBeenCalledTimes(3);
      expect(joinSpy).toHaveBeenCalledWith(0);
      expect(joinSpy).toHaveBeenCalledWith(1);
      expect(joinSpy).toHaveBeenCalledWith(2);
    });

    it('only fires for newly-joined carIdxs on subsequent sessions', () => {
      const joinSpy = vi.fn();
      lifecycle.onDriverJoined(joinSpy);

      lifecycle._onSession(makeSession([0, 1]));
      joinSpy.mockClear();
      lifecycle._onSession(makeSession([0, 1, 2]));

      expect(joinSpy).toHaveBeenCalledTimes(1);
      expect(joinSpy).toHaveBeenCalledWith(2);
    });

    it('ignores pace cars and spectators', () => {
      const joinSpy = vi.fn();
      lifecycle.onDriverJoined(joinSpy);

      const session = {
        DriverInfo: {
          Drivers: [
            { CarIdx: 0, CarIsPaceCar: 0, IsSpectator: 0 },
            { CarIdx: 1, CarIsPaceCar: 1, IsSpectator: 0 },
            { CarIdx: 2, CarIsPaceCar: 0, IsSpectator: 1 },
            { CarIdx: 3, CarIsPaceCar: 0, IsSpectator: 0 },
          ],
        },
      } as unknown as Session;
      lifecycle._onSession(session);

      expect(joinSpy).toHaveBeenCalledTimes(2);
      expect(joinSpy).toHaveBeenCalledWith(0);
      expect(joinSpy).toHaveBeenCalledWith(3);
    });
  });

  describe('driver leaves', () => {
    it('fires onDriverLeft when a carIdx is no longer in the session', () => {
      const leftSpy = vi.fn();
      lifecycle.onDriverLeft(leftSpy);

      lifecycle._onSession(makeSession([0, 1, 2]));
      lifecycle._onSession(makeSession([0, 2]));

      expect(leftSpy).toHaveBeenCalledTimes(1);
      expect(leftSpy).toHaveBeenCalledWith(1);
    });
  });

  describe('disconnect', () => {
    it('emits synthetic onDriverLeft for every known driver before firing onDisconnect', () => {
      const leftSpy = vi.fn();
      const disconnectSpy = vi.fn();
      lifecycle.onDriverLeft(leftSpy);
      lifecycle.onDisconnect(disconnectSpy);

      lifecycle._onSession(makeSession([0, 5, 17]));
      lifecycle._onDisconnect();

      expect(leftSpy).toHaveBeenCalledTimes(3);
      expect(leftSpy).toHaveBeenCalledWith(0);
      expect(leftSpy).toHaveBeenCalledWith(5);
      expect(leftSpy).toHaveBeenCalledWith(17);
      expect(disconnectSpy).toHaveBeenCalledTimes(1);
      // Leave events must fire before the generic disconnect event so
      // per-driver subscribers can release state before app-level resets.
      const leftCallOrders = leftSpy.mock.invocationCallOrder;
      const disconnectCallOrder = disconnectSpy.mock.invocationCallOrder[0];
      for (const callOrder of leftCallOrders) {
        expect(callOrder).toBeLessThan(disconnectCallOrder);
      }
    });

    it('clears known driver state so reconnect emits fresh join events', () => {
      const joinSpy = vi.fn();
      lifecycle.onDriverJoined(joinSpy);

      lifecycle._onSession(makeSession([0, 1]));
      lifecycle._onDisconnect();
      joinSpy.mockClear();

      // Same drivers reconnect — they should fire join events again.
      lifecycle._onSession(makeSession([0, 1]));
      expect(joinSpy).toHaveBeenCalledTimes(2);
    });

    it('does not double-fire leave events if disconnect is called twice in a row', () => {
      const leftSpy = vi.fn();
      lifecycle.onDriverLeft(leftSpy);

      lifecycle._onSession(makeSession([0, 1]));
      lifecycle._onDisconnect();
      leftSpy.mockClear();
      lifecycle._onDisconnect();

      expect(leftSpy).not.toHaveBeenCalled();
    });

    it('logs a Driver left line for each synthetic leave on disconnect', () => {
      lifecycle._onSession(makeSession([3, 7, 9]));
      mockLoggerInfo.mockClear();
      lifecycle._onDisconnect();

      const logMessages = mockLoggerInfo.mock.calls.map(
        (call) => call[0] as string
      );
      expect(logMessages).toContain(
        '[sessionLifecycle] Disconnect detected (3 known drivers)'
      );
      expect(logMessages).toContain(
        '[sessionLifecycle] Driver left (disconnect): carIdx=3'
      );
      expect(logMessages).toContain(
        '[sessionLifecycle] Driver left (disconnect): carIdx=7'
      );
      expect(logMessages).toContain(
        '[sessionLifecycle] Driver left (disconnect): carIdx=9'
      );
      expect(logMessages).toContain(
        '[sessionLifecycle] Released 3 per-driver slots on disconnect'
      );
    });

    it('does not log a Released summary when zero drivers were known', () => {
      lifecycle._onDisconnect();

      const logMessages = mockLoggerInfo.mock.calls.map(
        (call) => call[0] as string
      );
      expect(logMessages).toContain(
        '[sessionLifecycle] Disconnect detected (0 known drivers)'
      );
      expect(
        logMessages.some((m) => m.startsWith('[sessionLifecycle] Released'))
      ).toBe(false);
    });
  });

  describe('transient empty-Drivers guard', () => {
    it('ignores an empty Drivers list when drivers are currently known', () => {
      const leftSpy = vi.fn();
      const joinSpy = vi.fn();
      lifecycle.onDriverLeft(leftSpy);
      lifecycle.onDriverJoined(joinSpy);

      lifecycle._onSession(makeSession([1, 2, 3]));
      joinSpy.mockClear();
      lifecycle._onSession(makeEmptySession());
      lifecycle._onSession(makeSession([1, 2, 3]));

      expect(leftSpy).not.toHaveBeenCalled();
      expect(joinSpy).not.toHaveBeenCalled();
    });

    it('warns when an empty Drivers list is received while drivers are tracked', () => {
      lifecycle._onSession(makeSession([1, 2]));
      mockLoggerWarn.mockClear();
      lifecycle._onSession(makeEmptySession());

      expect(mockLoggerWarn).toHaveBeenCalledWith(
        '[sessionLifecycle] Session published with no drivers; ignoring (2 still tracked)'
      );
    });

    it('silently ignores an empty Drivers list when none were tracked', () => {
      lifecycle._onSession(makeEmptySession());

      expect(mockLoggerWarn).not.toHaveBeenCalled();
    });

    it('also guards when DriverInfo.Drivers is missing entirely', () => {
      const leftSpy = vi.fn();
      lifecycle.onDriverLeft(leftSpy);

      lifecycle._onSession(makeSession([4]));
      lifecycle._onSession(makeSessionWithMissingDrivers());

      expect(leftSpy).not.toHaveBeenCalled();
    });
  });

  describe('session number changes', () => {
    it('fires onSessionNumChange when SessionNum transitions to a new value', () => {
      const changeSpy = vi.fn();
      lifecycle.onSessionNumChange(changeSpy);

      // First observation does not fire (no prior baseline to compare to).
      lifecycle._onTelemetry(makeTelemetry(0));
      expect(changeSpy).not.toHaveBeenCalled();

      lifecycle._onTelemetry(makeTelemetry(1));
      expect(changeSpy).toHaveBeenCalledTimes(1);

      // No change — no fire.
      lifecycle._onTelemetry(makeTelemetry(1));
      expect(changeSpy).toHaveBeenCalledTimes(1);

      lifecycle._onTelemetry(makeTelemetry(2));
      expect(changeSpy).toHaveBeenCalledTimes(2);
    });
  });

  describe('subscription cleanup', () => {
    it('unsubscribes via the returned disposer', () => {
      const joinSpy = vi.fn();
      const unsub = lifecycle.onDriverJoined(joinSpy);

      lifecycle._onSession(makeSession([0]));
      expect(joinSpy).toHaveBeenCalledTimes(1);

      unsub();
      lifecycle._onSession(makeSession([0, 1]));
      expect(joinSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe('error isolation', () => {
    it('continues firing remaining callbacks if one throws', () => {
      const goodSpy = vi.fn();
      lifecycle.onDriverJoined(() => {
        throw new Error('boom');
      });
      lifecycle.onDriverJoined(goodSpy);

      lifecycle._onSession(makeSession([0]));

      expect(goodSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe('session type', () => {
    it('fires for the first session, because entering an event is the transition', () => {
      const typeSpy = vi.fn();
      lifecycle.onSessionTypeChange(typeSpy);

      lifecycle._onSession(
        makeSessionList([{ SessionNum: 0, SessionType: 'Practice' }])
      );
      lifecycle._onTelemetry(makeTelemetry(0));

      expect(typeSpy).toHaveBeenCalledWith('Practice');
    });

    it('resolves when the session list arrives after the telemetry tick', () => {
      const typeSpy = vi.fn();
      lifecycle.onSessionTypeChange(typeSpy);

      lifecycle._onTelemetry(makeTelemetry(2));
      expect(typeSpy).not.toHaveBeenCalled();

      lifecycle._onSession(
        makeSessionList([{ SessionNum: 2, SessionType: 'Race' }])
      );

      expect(typeSpy).toHaveBeenCalledWith('Race');
    });

    it('does not fire when the session number changes but the type does not', () => {
      const typeSpy = vi.fn();
      lifecycle.onSessionTypeChange(typeSpy);
      lifecycle._onSession(
        makeSessionList([
          { SessionNum: 0, SessionType: 'Practice' },
          { SessionNum: 1, SessionType: 'Practice' },
        ])
      );

      lifecycle._onTelemetry(makeTelemetry(0));
      lifecycle._onTelemetry(makeTelemetry(1));

      expect(typeSpy).toHaveBeenCalledTimes(1);
    });

    it('fires as the event moves from practice to qualifying to race', () => {
      const typeSpy = vi.fn();
      lifecycle.onSessionTypeChange(typeSpy);
      lifecycle._onSession(
        makeSessionList([
          { SessionNum: 0, SessionType: 'Practice' },
          { SessionNum: 1, SessionType: 'Open Qualify' },
          { SessionNum: 2, SessionType: 'Race' },
        ])
      );

      lifecycle._onTelemetry(makeTelemetry(0));
      lifecycle._onTelemetry(makeTelemetry(1));
      lifecycle._onTelemetry(makeTelemetry(2));

      expect(typeSpy.mock.calls).toEqual([
        ['Practice'],
        ['Open Qualify'],
        ['Race'],
      ]);
    });

    it('starts clean after a disconnect', () => {
      const typeSpy = vi.fn();
      lifecycle.onSessionTypeChange(typeSpy);
      lifecycle._onSession(
        makeSessionList([{ SessionNum: 0, SessionType: 'Race' }])
      );
      lifecycle._onTelemetry(makeTelemetry(0));
      typeSpy.mockClear();

      lifecycle._onDisconnect();
      lifecycle._onSession(
        makeSessionList([{ SessionNum: 0, SessionType: 'Race' }])
      );
      lifecycle._onTelemetry(makeTelemetry(0));

      expect(typeSpy).toHaveBeenCalledWith('Race');
    });
  });

  describe('driving state', () => {
    const drivingCases: [string, Record<string, boolean>, boolean][] = [
      ['on track', { IsOnTrack: true }, true],
      ['stationary in the pit box', { PlayerCarInPitStall: true }, true],
      ['rolling down pit lane', { OnPitRoad: true }, true],
      ['in the garage', { IsOnTrack: true, IsInGarage: true }, false],
      ['watching a replay', { IsOnTrack: true, IsReplayPlaying: true }, false],
      ['spotting for a team-mate', { IsOnTrack: false }, false],
      [
        'LMU, at the monitor with the car left in its pit box',
        { PlayerCarInPitStall: true, LmuOutOfCar: true },
        false,
      ],
      [
        'LMU, at the monitor with the car left on pit road',
        { OnPitRoad: true, LmuOutOfCar: true },
        false,
      ],
      [
        'LMU, in the car in its pit box',
        { PlayerCarInPitStall: true, LmuOutOfCar: false },
        true,
      ],
      [
        'LMU, on track whatever the out-of-car flag says',
        { IsOnTrack: true, LmuOutOfCar: true },
        true,
      ],
    ];

    it.each(drivingCases)(
      'reports %s as driving=%o -> %s',
      (_label, flags, expected) => {
        const drivingSpy = vi.fn();
        lifecycle.onDrivingStateChange(drivingSpy);

        lifecycle._onTelemetry(makeDrivingTelemetry(0, flags));

        // Asserted the same way for both outcomes. The driving state starts
        // unknown rather than false, so the first frame is an edge either way
        // and must fire exactly once with the state it found — a "did not fire
        // with true" assertion would also pass if nothing fired at all, and the
        // spotting dwell timer depends on that first false arriving.
        expect(drivingSpy).toHaveBeenCalledTimes(1);
        expect(drivingSpy).toHaveBeenCalledWith(expected);
      }
    );

    it('fires only on the edge, not on every tick', () => {
      const drivingSpy = vi.fn();
      lifecycle.onDrivingStateChange(drivingSpy);

      lifecycle._onTelemetry(makeDrivingTelemetry(0, { IsOnTrack: true }));
      lifecycle._onTelemetry(makeDrivingTelemetry(0, { IsOnTrack: true }));
      lifecycle._onTelemetry(makeDrivingTelemetry(0, { IsOnTrack: true }));

      expect(drivingSpy).toHaveBeenCalledTimes(1);
    });

    it('fires both ways when the player hands the car over and takes it back', () => {
      const drivingSpy = vi.fn();
      lifecycle.onDrivingStateChange(drivingSpy);

      lifecycle._onTelemetry(makeDrivingTelemetry(0, { IsOnTrack: true }));
      lifecycle._onTelemetry(makeDrivingTelemetry(0, { IsOnTrack: false }));
      lifecycle._onTelemetry(makeDrivingTelemetry(0, { IsOnTrack: true }));

      expect(drivingSpy.mock.calls).toEqual([[true], [false], [true]]);
    });
  });

  describe('watching state', () => {
    const watchingCases: [string, Record<string, boolean>, boolean][] = [
      ['iRacing, in the car', { IsOnTrack: true }, true],
      ['iRacing, a replay', { IsReplayPlaying: true }, true],
      ['iRacing, spectating', {}, true],
      ['iRacing, at the garage screen', { IsGarageVisible: true }, false],
      [
        'LMU, in the car',
        { LmuNotInSession: false, IsOnTrack: true, LmuDataStale: false },
        true,
      ],
      [
        'LMU, at the monitor, with the car in its garage stall',
        { LmuNotInSession: false, IsGarageVisible: true, LmuDataStale: false },
        true,
      ],
      [
        'LMU, after the session ended',
        { LmuNotInSession: false, LmuDataStale: true },
        false,
      ],
      ['LMU, at its menus', { LmuNotInSession: true }, false],
    ];

    it.each(watchingCases)('reports %s -> %s', (_label, flags, expected) => {
      const watchingSpy = vi.fn();
      lifecycle.onWatchingStateChange(watchingSpy);

      lifecycle._onTelemetry(makeDrivingTelemetry(0, flags));

      expect(watchingSpy).toHaveBeenCalledExactlyOnceWith(expected);
    });

    it('fires only on the edge, not on every tick', () => {
      const watchingSpy = vi.fn();
      lifecycle.onWatchingStateChange(watchingSpy);

      lifecycle._onTelemetry(makeDrivingTelemetry(0, { IsOnTrack: true }));
      lifecycle._onTelemetry(makeDrivingTelemetry(0, { IsOnTrack: true }));
      lifecycle._onTelemetry(
        makeDrivingTelemetry(0, { IsGarageVisible: true })
      );
      lifecycle._onTelemetry(
        makeDrivingTelemetry(0, { IsGarageVisible: true })
      );

      expect(watchingSpy.mock.calls).toEqual([[true], [false]]);
    });

    it('stops at a disconnect, and starts again with the next session', () => {
      const watchingSpy = vi.fn();
      lifecycle.onWatchingStateChange(watchingSpy);

      lifecycle._onTelemetry(makeDrivingTelemetry(0, { IsOnTrack: true }));
      lifecycle._onDisconnect();
      expect(lifecycle.getCurrentState().isWatching).toBeUndefined();
      lifecycle._onTelemetry(makeDrivingTelemetry(0, { IsOnTrack: true }));

      expect(watchingSpy.mock.calls).toEqual([[true], [false], [true]]);
    });
  });

  /**
   * Joining a different event — open practice into the race subsession — swaps
   * the whole session list without disconnecting the SDK, so nothing else
   * clears the state keyed to the old one. Reported from a rig: a race event
   * opening with a warmup, which iRacing reports as SessionType 'Practice',
   * never announced itself after a practice session of the same type, leaving
   * the mapped profile unapplied.
   */
  describe('moving between subsessions', () => {
    it('announces a new event whose first session repeats the old type', () => {
      const lifecycle = createSessionLifecycle();
      const typeSpy = vi.fn();
      lifecycle.onSessionTypeChange(typeSpy);

      lifecycle._onSession(
        makeSessionList([{ SessionNum: 0, SessionType: 'Practice' }], 1001)
      );
      lifecycle._onTelemetry(makeTelemetry(0));
      expect(typeSpy).toHaveBeenCalledTimes(1);

      // The race event: a warmup at session 0, reported as Practice again.
      lifecycle._onSession(
        makeSessionList(
          [
            { SessionNum: 0, SessionType: 'Practice' },
            { SessionNum: 1, SessionType: 'Race' },
          ],
          2002
        )
      );
      lifecycle._onTelemetry(makeTelemetry(0));

      expect(typeSpy).toHaveBeenCalledTimes(2);
      expect(typeSpy).toHaveBeenLastCalledWith('Practice');
    });

    it('does not announce a session the new event does not have yet', () => {
      const lifecycle = createSessionLifecycle();
      const typeSpy = vi.fn();
      lifecycle.onSessionTypeChange(typeSpy);

      lifecycle._onSession(
        makeSessionList(
          [
            { SessionNum: 0, SessionType: 'Practice' },
            { SessionNum: 1, SessionType: 'Race' },
          ],
          1001
        )
      );
      lifecycle._onTelemetry(makeTelemetry(1));
      typeSpy.mockClear();

      // A new event whose session 1 is qualifying rather than the race. The
      // stale session number must not be resolved against the new list.
      lifecycle._onSession(
        makeSessionList(
          [
            { SessionNum: 0, SessionType: 'Practice' },
            { SessionNum: 1, SessionType: 'Open Qualify' },
          ],
          2002
        )
      );

      expect(typeSpy).not.toHaveBeenCalled();

      lifecycle._onTelemetry(makeTelemetry(0));
      expect(typeSpy).toHaveBeenCalledExactlyOnceWith('Practice');
    });

    it('tells of a new session number that comes with the session info', () => {
      const lifecycle = createSessionLifecycle();
      const numberSpy = vi.fn();
      lifecycle.onSessionNumChange(numberSpy);
      const enter = (subSession: number, sessionNum: number) => {
        lifecycle._onSession(
          makeSessionList(
            [{ SessionNum: sessionNum, SessionType: 'Practice' }],
            subSession
          ),
          sessionNum
        );
        lifecycle._onTelemetry(makeTelemetry(sessionNum));
      };

      enter(1001, 1);
      expect(numberSpy).not.toHaveBeenCalled();
      enter(2002, 5);
      expect(numberSpy).toHaveBeenCalledTimes(1);
      // The same kind of session again, and the same session again.
      enter(3003, 5);
      enter(3003, 5);
      expect(numberSpy).toHaveBeenCalledTimes(1);
    });

    it('stays quiet while the event is the same', () => {
      const lifecycle = createSessionLifecycle();
      const typeSpy = vi.fn();
      lifecycle.onSessionTypeChange(typeSpy);

      const list = [
        { SessionNum: 0, SessionType: 'Practice' },
        { SessionNum: 1, SessionType: 'Race' },
      ];
      lifecycle._onSession(makeSessionList(list, 1001));
      lifecycle._onTelemetry(makeTelemetry(0));
      lifecycle._onSession(makeSessionList(list, 1001));
      lifecycle._onSession(makeSessionList(list, 1001));

      expect(typeSpy).toHaveBeenCalledExactlyOnceWith('Practice');
    });

    it('reports the state a late subscriber missed', () => {
      const lifecycle = createSessionLifecycle();

      lifecycle._onSession(
        makeSessionList([{ SessionNum: 0, SessionType: 'Race' }], 1001)
      );
      lifecycle._onTelemetry(makeDrivingTelemetry(0, { IsOnTrack: true }));

      expect(lifecycle.getCurrentState()).toEqual({
        sessionType: 'Race',
        isDriving: true,
        isWatching: true,
      });
    });

    it('knows nothing before the SDK has published', () => {
      expect(createSessionLifecycle().getCurrentState()).toEqual({
        sessionType: undefined,
        isDriving: undefined,
        isWatching: undefined,
      });
    });
  });
});
