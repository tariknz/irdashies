import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Session, Telemetry } from '@irdashies/types';
import { IncidentProcessor } from './IncidentProcessor';
import { rememberSimSession } from '../league/simSession';
import { type Incident, IncidentType } from '../../types/raceControl';
import { TrackLocation, SessionState } from '../../types/irSdk/enums';

const raceSession = (overrides: Record<string, unknown> = {}): Session =>
  ({
    WeekendInfo: { TrackLength: '5.000 km' },
    SessionInfo: { Sessions: [{ SessionNum: 0, SessionType: 'Race' }] },
    DriverInfo: {
      Drivers: [
        {
          CarIdx: 0,
          UserName: 'Test',
          CarNumber: '99',
          TeamName: '',
          CarIsPaceCar: 0,
        },
      ],
    },
    ...overrides,
  }) as unknown as Session;

const frame = (overrides: Record<string, unknown> = {}): Telemetry =>
  ({
    SessionTime: { value: [100] },
    SessionNum: { value: [0] },
    SessionState: { value: [SessionState.Racing] },
    ReplayFrameNum: { value: [6000] },
    CarIdxLapDistPct: { value: [0.5] },
    CarIdxLap: { value: [3] },
    CarIdxTrackSurface: { value: [TrackLocation.OnTrack] },
    CarIdxSessionFlags: { value: [0] },
    CarIdxOnPitRoad: { value: [false] },
    ...overrides,
  }) as unknown as Telemetry;

// Frame step for the pit-entry helpers. These run on the shipped defaults, so
// three consecutive frames must span more than pitEntryDurationSeconds (0.6s)
// while two must not.
const PIT_STEP = 0.4;

/** Drives a pit entry: one off-pit frame, then three on-pit frames. */
const pitEntryAt = (
  processor: IncidentProcessor,
  startTime: number,
  extra: Record<string, unknown> = {}
) => {
  processor.onFrame(
    frame({
      CarIdxOnPitRoad: { value: [false] },
      SessionTime: { value: [startTime] },
      ...extra,
    })
  );
  for (let i = 1; i <= 3; i++) {
    processor.onFrame(
      frame({
        CarIdxOnPitRoad: { value: [true] },
        SessionTime: { value: [startTime + i * PIT_STEP] },
        ...extra,
      })
    );
  }
};

describe('IncidentProcessor', () => {
  it.each([
    // local pace, current wetness, starting speed, crash count, wet class pace
    [200, 1, 140, 1, 0],
    [200, 4, 140, 1, 200],
    [60, 1, 140, 0, 0],
    [200, 4, 140, 0, 0],
    [200, 1, 40, 0, 0],
  ])(
    'checks a drop to 40 against %i km/h at wetness %i from %i (expect %i, wet reference %i)',
    (pace, wetness, initial, count, wetPace) => {
      const session = raceSession();
      session.DriverInfo.Drivers[0].CarClassID = 12;
      const lap = {
        times: Float32Array.from({ length: 500 }, (_, i) => (i * 36) / pace),
        pointPos: Float32Array.from({ length: 500 }, (_, i) => i / 500),
        pointsCount: 500,
        interval: 1 / 500,
        startTime: 0,
        finishTime: 18000 / pace,
        isCleanLap: true,
        lastTrackedPct: 0.998,
        tangents: new Float32Array(500),
        trackWetness: 1,
      };
      const processor = new IncidentProcessor({
        referenceLaps: () => ({
          bestLaps: [],
          persistedLaps: [[12, lap]],
          wetClassLaps: wetPace ? [[12, { ...lap, trackWetness: 4 }]] : [],
          sessionNum: 0,
          version: 1,
        }),
      });
      processor.init(session);
      const events: Incident[] = [];
      let pos = 0.2;
      for (let i = 0; i < 240; i++) {
        const time = i / 20;
        const speed = Math.max(40, initial - Math.max(0, time - 1) * 80);
        pos += speed / 3.6 / 20 / 5000;
        processor.onFrame(
          frame({
            SessionTime: { value: [time] },
            CarIdxLapDistPct: { value: [pos] },
            TrackWetness: { value: [wetness] },
          })
        );
        events.push(...processor.snapshot());
      }
      expect(events.filter((e) => e.type === IncidentType.Crash)).toHaveLength(
        count
      );
    }
  );

  afterEach(() => {
    vi.useRealTimers();
  });

  it('does nothing until track length is known from init()', () => {
    const processor = new IncidentProcessor();
    processor.onFrame(frame({ CarIdxOnPitRoad: { value: [true] } }));
    expect(processor.snapshot()).toEqual([]);
  });

  describe('stopping after a finish', () => {
    const setupFinish = (session = raceSession()) => {
      const processor = new IncidentProcessor();
      const leader = session.DriverInfo.Drivers[0];
      session.DriverInfo.Drivers.push({
        ...leader,
        CarIdx: 1,
        CarNumber: '10',
      });
      processor.init(session);
      const incidents: Incident[] = [];
      const progress = [3.985, 2.99];
      let tick = 0;
      const drive = (
        state: SessionState,
        ticks: number,
        speedAt: (tick: number) => number = () => 120,
        sessionNum = 0
      ) => {
        for (let i = 0; i < ticks; i++) {
          const advance = speedAt(i) / 3.6 / 20 / 5000;
          progress[0] += advance;
          progress[1] += advance;
          const laps = progress.map(Math.floor);
          processor.onFrame(
            frame({
              SessionTime: { value: [100 + tick++ / 20] },
              SessionNum: { value: [sessionNum] },
              SessionState: { value: [state] },
              CarIdxLap: { value: laps.map((lap) => lap + 1) },
              CarIdxLapCompleted: { value: laps },
              CarIdxLapDistPct: {
                value: progress.map((pct, car) => pct - laps[car]),
              },
              CarIdxPosition: { value: [1, 2] },
              CarIdxTrackSurface: {
                value: [TrackLocation.OnTrack, TrackLocation.OnTrack],
              },
              CarIdxOnPitRoad: { value: [false, false] },
            })
          );
          incidents.push(...processor.snapshot());
        }
      };
      const resumeAt = (frameTick: number) => {
        tick = frameTick;
        processor.resetDetectionHistory();
      };
      return { processor, session, incidents, progress, drive, resumeAt };
    };

    const braking = (tick: number) => Math.max(120 - tick * 1.5, 0);

    it('ignores the winner slowing to exit while detecting a stopped lapped car still racing', () => {
      const { processor, drive, incidents } = setupFinish();
      drive(SessionState.Racing, 10);
      // The lapped car crosses before the winner, so it still owes a lap.
      drive(SessionState.Checkered, 40);
      drive(SessionState.Checkered, 140, braking);
      processor.onFrame(
        frame({
          SessionTime: { value: [110] },
          SessionState: { value: [SessionState.Checkered] },
          CarIdxTrackSurface: { value: [TrackLocation.NotInWorld] },
        })
      );
      incidents.push(...processor.snapshot());

      expect(
        incidents.map((i) => [i.carIdx, i.type, i.debug?.trigger])
      ).toEqual([[1, IncidentType.Crash, 'sustained-slow']]);
    });

    it('keeps reporting a real impact after a car finishes', () => {
      const { drive, incidents } = setupFinish();
      drive(SessionState.Racing, 10);
      drive(SessionState.Checkered, 40);
      drive(SessionState.Checkered, 60, () => 200);
      drive(SessionState.Checkered, 60, () => 0);

      expect(incidents.find((i) => i.carIdx === 0)?.debug?.trigger).toBe(
        'impact'
      );
    });

    it('ignores cooldown stops even when no finish crossing was observed', () => {
      const { drive, incidents } = setupFinish();
      drive(SessionState.CoolDown, 40);
      drive(SessionState.CoolDown, 140, braking);

      expect(incidents).toEqual([]);
    });

    it('does not infer a finish across a replay seek', () => {
      const { processor, progress, drive, incidents } = setupFinish();
      progress[0] = 3.9992;
      drive(SessionState.Racing, 1);
      drive(SessionState.Checkered, 1);
      processor.resumeAfterSeek();
      drive(SessionState.Checkered, 40);
      drive(SessionState.Checkered, 140, braking);

      expect(incidents.find((i) => i.carIdx === 0)?.debug?.trigger).toBe(
        'sustained-slow'
      );
    });

    it('reports a stopped car when replay resumes before its known finish', () => {
      const { progress, drive, incidents, resumeAt } = setupFinish();
      progress[1] = 2.92;
      drive(SessionState.Racing, 10);
      drive(SessionState.Checkered, 250);

      // The leader has finished at this replay point, but the lapped car
      // still has part of its last lap to run.
      resumeAt(60);
      progress[0] = 4.005;
      progress[1] = 2.94;
      drive(SessionState.Checkered, 20);
      drive(SessionState.Checkered, 140, braking);

      expect(incidents.map((i) => [i.carIdx, i.debug?.trigger])).toEqual([
        [1, 'sustained-slow'],
      ]);
    });

    it('requires a crossing time to apply official results to a checkered frame', () => {
      const { drive, incidents } = setupFinish(
        raceSession({
          SessionInfo: {
            Sessions: [
              {
                SessionNum: 0,
                SessionType: 'Race',
                ResultsOfficial: 1,
                ResultsPositions: [
                  { CarIdx: 0, Position: 1, LapsComplete: 4, Time: 0 },
                ],
              },
            ],
          },
        })
      );
      drive(SessionState.Checkered, 40);
      drive(SessionState.Checkered, 140, braking);

      expect(incidents.find((i) => i.carIdx === 0)?.debug?.trigger).toBe(
        'sustained-slow'
      );
    });

    it.each(['phase switch', 'disconnect'] as const)(
      'clears finishes after a %s',
      (boundary) => {
        const { processor, session, drive, incidents } = setupFinish();
        drive(SessionState.Racing, 10);
        drive(SessionState.Checkered, 40);
        if (boundary === 'disconnect') {
          processor.onLifecycle({ type: 'disconnect' });
          processor.init(session);
        }
        const sessionNum = boundary === 'phase switch' ? 1 : 0;
        drive(SessionState.Checkered, 40, () => 120, sessionNum);
        drive(SessionState.Checkered, 140, braking, sessionNum);

        expect(incidents.find((i) => i.carIdx === 0)?.debug?.trigger).toBe(
          'sustained-slow'
        );
      }
    );
  });

  it.each(['3590.354736328125 m', '3.590354736328125 km'])(
    'reports one driven pit entry at 80 km/h with a track length of %s',
    (trackLength) => {
      const processor = new IncidentProcessor();
      processor.init(
        raceSession({ WeekendInfo: { TrackLength: trackLength } })
      );
      const incidents: Incident[] = [];

      // Simulated 60 Hz entry using Laguna Seca's length in LMU and iRacing units.
      for (let i = 0; i < 180; i++) {
        const elapsed = i / 60;
        const onPitRoad = i >= 60;
        processor.onFrame(
          frame({
            SessionTime: { value: [100 + elapsed] },
            CarIdxLapDistPct: {
              value: [0.5 + ((80 / 3.6) * elapsed) / 3590.354736328125],
            },
            CarIdxTrackSurface: {
              value: [
                onPitRoad
                  ? TrackLocation.ApproachingPits
                  : TrackLocation.OnTrack,
              ],
            },
            CarIdxOnPitRoad: { value: [onPitRoad] },
          })
        );
        incidents.push(...processor.snapshot());
      }

      expect(incidents.map((i) => i.type)).toEqual([IncidentType.PitEntry]);
      expect(
        incidents[0].debug?.carStateAtDetection.currentAvgSpeed
      ).toBeCloseTo(80);
    }
  );

  describe('LMU start line', () => {
    // Reproduce a lap-zero position that stops advancing while the
    // per-car telemetry block continues to publish speed in m/s.
    const atStartLine = (approachKmh: number, finalSpeedMs: number) => {
      const processor = new IncidentProcessor();
      processor.init(raceSession({ WeekendInfo: { TrackLength: '3590 m' } }));
      const incidents: Incident[] = [];
      const approachMs = approachKmh / 3.6;
      for (let i = 0; i < 120; i++) {
        const elapsed = i / 20;
        processor.onFrame(
          frame({
            SessionTime: { value: [100 + elapsed] },
            CarIdxLap: { value: [0] },
            CarIdxLapDistPct: {
              value: [(Math.min(elapsed, 1.5) * approachMs) / 3590],
            },
            LmuCarIdxSpeed: {
              value: [elapsed < 1.5 ? approachMs : finalSpeedMs],
            },
          })
        );
        incidents.push(...processor.snapshot());
      }
      return incidents.map((incident) => incident.debug?.trigger);
    };

    it.each([60, 180])(
      'ignores a flat position while still driving at %i km/h',
      (kmh) => {
        expect(atStartLine(kmh, kmh / 3.6)).toEqual([]);
      }
    );

    it('retains a genuine stop and an impact even on lap zero', () => {
      expect(atStartLine(60, 0)).toEqual(['sustained-slow']);
      expect(atStartLine(180, 0)).toEqual(['impact']);
    });

    it('uses lap distance when per-car speed is unavailable', () => {
      expect(atStartLine(180, -1)).toEqual(['impact']);
    });
  });

  it('emits a PitEntry incident once the car has been on pit road for pitEntryDurationSeconds', () => {
    const processor = new IncidentProcessor();
    processor.init(raceSession());

    processor.onFrame(frame({ CarIdxOnPitRoad: { value: [false] } }));
    expect(processor.snapshot()).toEqual([]);

    for (let i = 0; i < 2; i++) {
      processor.onFrame(
        frame({
          CarIdxOnPitRoad: { value: [true] },
          SessionTime: { value: [100 + (i + 1) * PIT_STEP] },
        })
      );
      expect(processor.snapshot()).toEqual([]);
    }

    processor.onFrame(
      frame({
        CarIdxOnPitRoad: { value: [true] },
        SessionTime: { value: [100 + 3 * PIT_STEP] },
      })
    );

    const emitted = processor.snapshot();
    expect(emitted).toHaveLength(1);
    expect(emitted[0].type).toBe(IncidentType.PitEntry);
  });

  it('records a hidden league car under its real name', () => {
    const sim = raceSession();
    const leagueSession = raceSession({
      DriverInfo: { Drivers: [], LeagueHiddenDrivers: [] },
    });
    rememberSimSession(leagueSession, sim);
    const processor = new IncidentProcessor();
    processor.init(leagueSession);
    pitEntryAt(processor, 100);

    const emitted = processor.snapshot();
    expect(emitted).toHaveLength(1);
    expect(emitted[0]).toMatchObject({ carIdx: 0, driverName: 'Test' });
  });

  it('snapshot() is pure — repeated calls without an intervening onFrame return the same result', () => {
    const processor = new IncidentProcessor();
    processor.init(raceSession());
    processor.onFrame(frame({ CarIdxOnPitRoad: { value: [false] } }));
    for (let i = 0; i < 3; i++) {
      processor.onFrame(
        frame({
          CarIdxOnPitRoad: { value: [true] },
          SessionTime: { value: [100 + (i + 1) * PIT_STEP] },
        })
      );
    }

    const first = processor.snapshot();
    const second = processor.snapshot();
    expect(second).toBe(first);
    expect(second).toEqual(first);
  });

  it('clears emitted incidents on the next onFrame with no new incident', () => {
    const processor = new IncidentProcessor();
    processor.init(raceSession());
    processor.onFrame(frame({ CarIdxOnPitRoad: { value: [false] } }));
    for (let i = 0; i < 3; i++) {
      processor.onFrame(
        frame({
          CarIdxOnPitRoad: { value: [true] },
          SessionTime: { value: [100 + (i + 1) * PIT_STEP] },
        })
      );
    }
    expect(processor.snapshot()).toHaveLength(1);

    processor.onFrame(
      frame({
        CarIdxOnPitRoad: { value: [true] },
        SessionTime: { value: [100 + 4 * PIT_STEP] },
      })
    );
    expect(processor.snapshot()).toEqual([]);
  });

  it('re-runs updateSession when SessionNum changes mid-stream', () => {
    const processor = new IncidentProcessor();
    const session = raceSession();
    processor.init(session);

    // Seed frame in SessionNum 0.
    processor.onFrame(frame({ SessionNum: { value: [0] } }));

    // A car state was building up off-track frames in SessionNum 0.
    processor.onFrame(
      frame({
        SessionNum: { value: [0] },
        CarIdxTrackSurface: { value: [TrackLocation.OffTrack] },
      })
    );

    // SessionNum changes (e.g. Qualifying -> Race) — detector state resets,
    // so the off-track counter above must not carry over.
    processor.onFrame(
      frame({
        SessionNum: { value: [1] },
        CarIdxTrackSurface: { value: [TrackLocation.OffTrack] },
        SessionTime: { value: [200] },
      })
    );
    processor.onFrame(
      frame({
        SessionNum: { value: [1] },
        CarIdxTrackSurface: { value: [TrackLocation.OffTrack] },
        SessionTime: { value: [200.04] },
      })
    );

    // Only 0.04s off track since the reset — below the default
    // offTrackDurationSeconds, so nothing should have fired yet.
    expect(processor.snapshot()).toEqual([]);
  });

  it('resets retained state on disconnect', () => {
    const processor = new IncidentProcessor();
    processor.init(raceSession());
    processor.onFrame(frame({ CarIdxOnPitRoad: { value: [false] } }));

    processor.onLifecycle({ type: 'disconnect' });

    // Track length is now unknown again, so onFrame should no-op.
    processor.onFrame(frame({ CarIdxOnPitRoad: { value: [true] } }));
    expect(processor.snapshot()).toEqual([]);
  });

  describe('replay review and spectating', () => {
    const rewindDuringStop = () => {
      const processor = new IncidentProcessor();
      processor.init(raceSession());
      const incidents: Incident[] = [];
      let pct = 0.4;
      const tick = (time: number, extra: Record<string, unknown> = {}) => {
        processor.onFrame(
          frame({
            SessionTime: { value: [time] },
            CarIdxLapDistPct: { value: [pct] },
            ...extra,
          })
        );
        incidents.push(...processor.snapshot());
      };

      // Brake from 125 km/h at 25 km/h/s and stay stopped for one second.
      // Slow detection has qualified but the tow check is still pending.
      for (let i = 0; i <= 160; i++) {
        const brakingSeconds = Math.max(0, i / 20 - 2);
        const kmh = Math.max(0, 125 - 25 * brakingSeconds);
        pct += kmh / 3.6 / 20 / 5000;
        tick(100 + i / 20);
      }
      tick(90);
      expect(incidents).toEqual([]);
      return { processor, incidents, tick };
    };

    it('reports a pending stop once when the same car is still stopped after review', () => {
      const { incidents, tick } = rewindDuringStop();
      for (let i = 0; i <= 140; i++) tick(110 + i / 20);
      expect(incidents.map((i) => i.debug?.trigger)).toEqual([
        'sustained-slow',
      ]);
      expect(incidents[0].sessionTime).toBe(110.5);
      expect(
        incidents[0].debug?.carStateAtDetection.slowForSeconds
      ).toBeGreaterThan(3);

      tick(90);
      for (let i = 0; i <= 140; i++) tick(120 + i / 20);
      expect(incidents).toHaveLength(1);
    });

    it('cancels a pending stop when live speed contradicts a frozen position', () => {
      const { incidents, tick } = rewindDuringStop();
      for (let i = 0; i <= 80; i++) {
        tick(110 + i / 20, { LmuCarIdxSpeed: { value: [25] } });
      }
      expect(incidents).toEqual([]);
    });

    it('still allows a tow before the pending stop is confirmed', () => {
      const { incidents, tick } = rewindDuringStop();
      tick(108.05, { LmuCarIdxSpeed: { value: [0] } });
      for (let i = 0; i <= 40; i++) {
        tick(108.1 + i / 20, {
          CarIdxLapDistPct: { value: [0.9] },
          CarIdxTrackSurface: { value: [TrackLocation.InPitStall] },
          CarIdxOnPitRoad: { value: [true] },
        });
      }
      expect(incidents).toEqual([]);
    });

    it.each(['disconnect', 'enter', 'session change'])(
      'discards a pending stop on %s during review',
      (change) => {
        const { processor, incidents, tick } = rewindDuringStop();
        if (change === 'disconnect') {
          processor.onLifecycle({ type: 'disconnect' });
          processor.init(raceSession());
        } else if (change === 'enter') {
          processor.onLifecycle({ type: 'enter', replay: false });
        }
        const sessionNum = change === 'session change' ? 1 : 0;
        for (let i = 0; i <= 80; i++) {
          tick(110 + i / 20, { SessionNum: { value: [sessionNum] } });
        }
        expect(incidents).toEqual([]);
      }
    );

    it.each([TrackLocation.InPitStall, TrackLocation.OnTrack])(
      'drops the pending stop when the car relocated during review to surface %i',
      (surface) => {
        const { incidents, tick } = rewindDuringStop();
        for (let i = 0; i <= 80; i++) {
          tick(110 + i / 20, {
            CarIdxLapDistPct: { value: [0.9] },
            CarIdxTrackSurface: { value: [surface] },
            CarIdxOnPitRoad: { value: [surface === TrackLocation.InPitStall] },
          });
        }
        expect(incidents).toEqual([]);
      }
    );

    it('still detects while spectating, when IsReplayPlaying is set', () => {
      // Spectating a session without a car of your own reports as replay
      // playing for the whole race. Detection must not be disabled by it.
      const processor = new IncidentProcessor();
      processor.init(raceSession());

      pitEntryAt(processor, 100, { IsReplayPlaying: { value: [true] } });

      expect(processor.snapshot()).toHaveLength(1);
    });

    it('does not re-detect frames replayed from earlier in the session', () => {
      const processor = new IncidentProcessor();
      processor.init(raceSession());

      pitEntryAt(processor, 300);
      expect(processor.snapshot()).toHaveLength(1);

      // Operator rewinds to review it. These session times are behind the
      // high-water mark, so they must not produce a second incident.
      pitEntryAt(processor, 100);
      expect(processor.snapshot()).toEqual([]);
    });

    it('resumes detecting once playback passes the point already covered', () => {
      const processor = new IncidentProcessor();
      processor.init(raceSession());

      processor.onFrame(frame({ SessionTime: { value: [100] } }));
      // Rewind.
      processor.onFrame(frame({ SessionTime: { value: [50] } }));
      expect(processor.snapshot()).toEqual([]);

      // Past the high-water mark again: a fresh pit entry is real.
      pitEntryAt(processor, 200);
      expect(processor.snapshot()).toHaveLength(1);
    });

    it('re-seeds after a rewind so stale state cannot fire', () => {
      const processor = new IncidentProcessor();
      processor.init(raceSession());

      // Two off-track frames live — one short of the debounce of 3.
      for (let i = 0; i < 2; i++) {
        processor.onFrame(
          frame({
            CarIdxTrackSurface: { value: [TrackLocation.OffTrack] },
            SessionTime: { value: [100 + i * 0.04] },
          })
        );
      }
      expect(processor.snapshot()).toEqual([]);

      // Rewind, then resume beyond the mark. The counter restarted, so this
      // must not complete the pre-rewind debounce.
      processor.onFrame(frame({ SessionTime: { value: [50] } }));
      processor.onFrame(
        frame({
          CarIdxTrackSurface: { value: [TrackLocation.OffTrack] },
          SessionTime: { value: [200] },
        })
      );
      expect(processor.snapshot()).toEqual([]);
    });

    it('does not treat a session change as a rewind', () => {
      const processor = new IncidentProcessor();
      processor.init(raceSession());

      pitEntryAt(processor, 900);
      expect(processor.snapshot()).toHaveLength(1);

      // New session: time restarts near zero but detection must continue.
      pitEntryAt(processor, 10, { SessionNum: { value: [1] } });
      expect(processor.snapshot()).toHaveLength(1);
    });
  });

  describe('debug snapshot', () => {
    it('carries the debug snapshot so the evidence can be copied', () => {
      const processor = new IncidentProcessor();
      processor.init(raceSession());

      pitEntryAt(processor, 100);

      const [incident] = processor.snapshot();
      expect(incident.debug).toBeDefined();
      expect(incident.debug?.evidence).toBeTruthy();
      expect(incident.debug?.thresholds).toBeDefined();
    });
  });

  describe('sustained conditions report once', () => {
    it('reports a car parked on pit road only once', () => {
      const processor = new IncidentProcessor();
      processor.init(raceSession());

      processor.onFrame(
        frame({
          CarIdxOnPitRoad: { value: [false] },
          SessionTime: { value: [100] },
        })
      );

      // Sit in the box well beyond the 5s cooldown.
      let emitted = 0;
      for (let i = 1; i <= 400; i++) {
        processor.onFrame(
          frame({
            CarIdxOnPitRoad: { value: [true] },
            SessionTime: { value: [100 + i * 0.05] },
          })
        );
        emitted += processor.snapshot().length;
      }

      expect(emitted).toBe(1);
    });

    it('reports a car beached off track only once', () => {
      const processor = new IncidentProcessor();
      processor.init(raceSession());

      // The car has to arrive under power. Detection is not gated on session
      // type or state any more; what separates a beached car from a parked one
      // is that it was moving beforehand, so a fixture that starts stationary
      // is correctly reported as nothing at all.
      let emitted = 0;
      let t = 100;
      let pct = 0.5;
      const feed = (kmh: number) => {
        t += 0.05;
        pct += ((kmh / 3.6) * 0.05) / 5000;
        processor.onFrame(
          frame({
            CarIdxTrackSurface: { value: [TrackLocation.OffTrack] },
            CarIdxLapDistPct: { value: [pct] },
            SessionTime: { value: [t] },
          })
        );
        emitted += processor.snapshot().length;
      };

      // Slides off at speed, coasts to a halt, then sits for 20s.
      for (let i = 0; i < 30; i++) feed(100);
      for (let v = 100; v > 0; v -= 2) feed(v);
      for (let i = 0; i < 400; i++) feed(0);

      expect(emitted).toBe(1);
    });

    it('does not report a car that was already in the pits when seeding', () => {
      // Exiting and re-entering your own car re-seeds the detector. A car that
      // was parked in its box throughout must not look like a fresh entry.
      const processor = new IncidentProcessor();
      processor.init(raceSession());

      let emitted = 0;
      for (let i = 0; i < 20; i++) {
        processor.onFrame(
          frame({
            CarIdxOnPitRoad: { value: [true] },
            SessionTime: { value: [100 + i * 0.05] },
          })
        );
        emitted += processor.snapshot().length;
      }

      expect(emitted).toBe(0);
    });

    it('reports again after the car leaves and re-enters the pits', () => {
      const processor = new IncidentProcessor();
      processor.init(raceSession());

      pitEntryAt(processor, 100);
      expect(processor.snapshot()).toHaveLength(1);

      // Leave pit road, which re-arms the latch.
      processor.onFrame(
        frame({
          CarIdxOnPitRoad: { value: [false] },
          SessionTime: { value: [200] },
        })
      );
      pitEntryAt(processor, 300);
      expect(processor.snapshot()).toHaveLength(1);
    });
  });

  describe('on LMU', () => {
    const TICK = 0.05;
    interface LmuCar {
      kmh?: number;
      off?: boolean;
      pit?: boolean;
      garage?: boolean;
      finish?: number;
      penalties?: number;
      contact?: [time: number, strength: number];
    }
    const setup = () => {
      const processor = new IncidentProcessor();
      processor.init(raceSession());
      const incidents: Incident[] = [];
      let time = 100;
      let progress = 0.2;
      const lmuFrame = (
        car: LmuCar,
        { over = false, state = SessionState.Racing } = {}
      ) =>
        frame({
          SessionTime: { value: [time] },
          SessionState: { value: [state] },
          CarIdxLapDistPct: { value: [progress] },
          CarIdxTrackSurface: {
            value: [
              car.garage ? TrackLocation.InPitStall : TrackLocation.OnTrack,
            ],
          },
          CarIdxOnPitRoad: { value: [car.pit === true || car.garage === true] },
          LmuCarIdxSpeed: { value: [(car.kmh ?? 150) / 3.6] },
          LmuCarIdxOffTrack: { value: [car.off ? 1 : 0] },
          LmuCarIdxFinishStatus: { value: [car.finish ?? 0] },
          LmuCarIdxPenalties: { value: [car.penalties ?? 0] },
          LmuCarIdxContactTime: { value: [car.contact?.[0] ?? 0] },
          LmuCarIdxContactStrength: { value: [car.contact?.[1] ?? 0] },
          LmuSessionOver: { value: [over] },
        });
      const read = (built: Telemetry) => {
        processor.onFrame(built);
        incidents.push(...processor.snapshot());
      };
      const drive = (
        seconds: number,
        car: LmuCar = {},
        options: { over?: boolean; state?: number; readsPerTick?: number } = {}
      ) => {
        for (let i = 0; i < Math.round(seconds / TICK); i += 1) {
          time += TICK;
          progress += ((car.kmh ?? 150) / 3.6) * (TICK / 5000);
          const built = lmuFrame(car, options);
          for (let n = 0; n < (options.readsPerTick ?? 1); n += 1) read(built);
        }
      };
      /** Hard race braking, 75 km/h per second, to a standstill. */
      const stop = (from = 150, car: LmuCar = {}) => {
        for (let kmh = from; kmh > 0; kmh -= 75 * TICK)
          drive(TICK, { ...car, kmh });
      };
      return {
        incidents,
        types: () => incidents.map((incident) => incident.type),
        drive,
        stop,
        now: () => time,
        moveTo: (pct: number) => {
          progress = pct;
        },
      };
    };

    it('keeps detecting when the same clock reading arrives twice', () => {
      const car = setup();
      car.drive(2, {}, { readsPerTick: 2 });
      car.drive(1, { off: true }, { readsPerTick: 2 });
      car.drive(1, { kmh: 80, pit: true }, { readsPerTick: 2 });
      expect(car.types()).toEqual([
        IncidentType.OffTrack,
        IncidentType.PitEntry,
      ]);
    });

    it('reports a car off track, but not on the way to the grid or once finished', () => {
      const car = setup();
      car.drive(1, { off: true }, { state: SessionState.ParadeLaps });
      car.drive(1);
      expect(car.types()).toEqual([]);
      car.drive(1, { off: true });
      expect(car.types()).toEqual([IncidentType.OffTrack]);
      car.drive(6);
      car.drive(1, { off: true, finish: 1 });
      expect(car.types()).toEqual([IncidentType.OffTrack]);
    });

    it('reports a hard contact once and leaves a light one out', () => {
      const car = setup();
      car.drive(2);
      car.drive(2, { contact: [car.now(), 1082] });
      expect(car.types()).toEqual([]);
      car.drive(2, { contact: [car.now(), 2630] });
      expect(car.types()).toEqual([IncidentType.Crash]);
      expect(car.incidents[0].debug?.trigger).toBe('impact');
    });

    it('ignores a contact from before the car was first seen', () => {
      const car = setup();
      car.drive(10, { contact: [95, 4000] });
      expect(car.types()).toEqual([]);
    });

    it('does not report the stop a contact caused as a second crash', () => {
      const car = setup();
      car.drive(2);
      const contact: [number, number] = [car.now(), 3764];
      car.drive(5, { contact });
      car.stop(150, { contact });
      car.drive(12, { kmh: 0, contact });
      expect(car.types()).toEqual([IncidentType.Crash]);
    });

    it('lists a car sliding off after its crash as off track, not as another crash', () => {
      const session = raceSession();
      const driver = session.DriverInfo.Drivers[0];
      session.DriverInfo.Drivers.push({ ...driver, CarIdx: 1, CarNumber: '7' });
      const processor = new IncidentProcessor();
      processor.init(session);
      const seen: string[] = [];
      for (let i = 0; i < 200; i += 1) {
        const time = 100 + i * TICK;
        const progress = 0.2 + i * 0.0004;
        const hit = time > 102;
        processor.onFrame(
          frame({
            SessionTime: { value: [time] },
            CarIdxLapDistPct: { value: [progress, progress] },
            CarIdxLap: { value: [3, 3] },
            CarIdxTrackSurface: {
              value: [TrackLocation.OnTrack, TrackLocation.OnTrack],
            },
            CarIdxSessionFlags: { value: [0, 0] },
            CarIdxOnPitRoad: { value: [false, false] },
            LmuCarIdxOffTrack: { value: [time > 107.2 ? 1 : 0, 0] },
            LmuCarIdxFinishStatus: { value: [0, 0] },
            LmuCarIdxContactTime: {
              value: [hit ? 102 : 0, time > 107 ? 107 : 0],
            },
            LmuCarIdxContactStrength: {
              value: [hit ? 3000 : 0, time > 107 ? 3000 : 0],
            },
          })
        );
        for (const incident of processor.snapshot())
          seen.push(`${incident.carIdx} ${incident.type}`);
      }
      expect(seen).toEqual(['0 Crash', '1 Crash', '0 OffTrack']);
    });

    it('does not report a driver who stops and returns to the garage', () => {
      const car = setup();
      car.drive(2);
      car.stop();
      car.drive(6, { kmh: 0 });
      car.moveTo(0.95);
      car.drive(5, { kmh: 0, garage: true });
      expect(car.types()).toEqual([]);
    });

    it('reports a car that stays stopped, or drives on after a stop', () => {
      const stranded = setup();
      stranded.drive(2);
      stranded.stop();
      stranded.drive(7, { kmh: 0 });
      expect(stranded.types()).toEqual([]);
      stranded.drive(20, { kmh: 0 });
      expect(stranded.types()).toEqual([IncidentType.Crash]);

      const spun = setup();
      spun.drive(2);
      spun.stop();
      spun.drive(3, { kmh: 0 });
      spun.drive(3, { kmh: 60 });
      expect(spun.types()).toEqual([IncidentType.Crash]);
    });

    it('does not wait for the garage after contact', () => {
      const car = setup();
      car.drive(2);
      const contact: [number, number] = [car.now(), 400];
      car.stop(150, { contact });
      car.drive(2, { kmh: 0, contact });
      expect(car.types()).toEqual([IncidentType.Crash]);
    });

    it('leaves out the drive in after the finish and after time is up', () => {
      const finished = setup();
      finished.drive(2, { finish: 1 });
      finished.drive(5, { kmh: 80, pit: true, finish: 1 });
      expect(finished.types()).toEqual([]);

      const timeUp = setup();
      timeUp.drive(2);
      timeUp.drive(5, { kmh: 80, pit: true }, { over: true });
      expect(timeUp.types()).toEqual([]);
    });

    it('still reports a car racing to the line after the leader has finished', () => {
      const car = setup();
      car.drive(2, {}, { state: SessionState.CoolDown });
      car.stop();
      car.drive(10, { kmh: 0 }, { state: SessionState.CoolDown });
      expect(car.types()).toEqual([IncidentType.Crash]);
    });

    it('reports each new penalty, but not one already there or served', () => {
      const car = setup();
      car.drive(2, { penalties: 1 });
      expect(car.types()).toEqual([]);
      car.drive(6, { penalties: 2 });
      expect(car.types()).toEqual([IncidentType.BlackFlag]);
      car.drive(6, { penalties: 1 });
      expect(car.types()).toEqual([IncidentType.BlackFlag]);
    });
  });

  it('clears car state when entering a session', () => {
    const processor = new IncidentProcessor();
    processor.init(raceSession());

    for (let i = 0; i < 2; i++) {
      processor.onFrame(
        frame({
          CarIdxTrackSurface: { value: [TrackLocation.OffTrack] },
          SessionTime: { value: [100 + i * 0.04] },
        })
      );
    }

    processor.onLifecycle({ type: 'enter', replay: false });

    processor.onFrame(
      frame({
        CarIdxTrackSurface: { value: [TrackLocation.OffTrack] },
        SessionTime: { value: [100.08] },
      })
    );
    expect(processor.snapshot()).toEqual([]);
  });
});
