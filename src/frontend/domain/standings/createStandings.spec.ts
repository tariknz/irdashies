import { describe, it, expect } from 'vitest';
import {
  createDriverStandings,
  groupStandingsByClass,
  sliceRelevantDrivers,
  augmentStandingsWithPositionChange,
  augmentStandingsWithGap,
  augmentStandingsWithInterval,
  lapForProgress,
  augmentStandingsWithDriverRankGain,
  standingsHaveLmuDriverRanks,
} from './createStandings';
import { augmentStandingsWithIRating } from './createStandings';
import type { Standings } from './createStandings';
import { calculateIRatingGain } from '@irdashies/utils/iratingGain';
import { useReferenceLapStore } from '@irdashies/context';
import type {
  Session,
  Telemetry,
  SessionInfo,
  SessionResults,
  Driver,
} from '@irdashies/types';

describe('createStandings', () => {
  const mockSessionData: Session = {
    DriverInfo: {
      DriverCarIdx: 1,
      Drivers: [
        {
          CarIdx: 0,
          UserName: 'Driver 1',
          CarNumber: '1',
          CarClassID: 1,
          CarClassShortName: 'Class 1',
          CarClassRelSpeed: 1.0,
        },
        {
          CarIdx: 1,
          UserName: 'Driver 2',
          CarNumber: '2',
          CarClassID: 2,
          CarClassShortName: 'Class 2',
          CarClassRelSpeed: 0.9,
        },
      ],
    },
    SessionInfo: {
      Sessions: [
        {
          SessionType: 'Race',
          ResultsPositions: [
            {
              CarIdx: 0,
              ClassPosition: 0,
              FastestTime: 100,
              LastTime: 105,
            },
            {
              CarIdx: 1,
              ClassPosition: 1,
              FastestTime: 110,
              LastTime: 115,
            },
          ],
          ResultsFastestLap: [
            {
              CarIdx: 0,
              FastestTime: 100,
            },
          ],
        },
      ],
    },
  } as Session;

  const mockTelemetry: Telemetry = {
    CarIdxF2Time: {
      value: [0, 10],
    },
  } as Telemetry;

  const mockCurrentSession: SessionInfo =
    mockSessionData.SessionInfo.Sessions[0];

  it('assigns unranked cars by number after the highest known class position', () => {
    const baseDriver = mockSessionData.DriverInfo.Drivers[0];
    const drivers = ['42', '7', '12', '3'].map((CarNumber, index) => ({
      ...baseDriver,
      CarIdx: index + 1,
      CarNumber,
    }));
    const baseResult = mockCurrentSession.ResultsPositions?.[0];
    if (!baseResult) throw new Error('Missing fixture result');
    const results = [0, 1, 3, 2].map((CarIdx) => ({
      ...baseResult,
      CarIdx,
      Position: CarIdx + 2,
      ClassPosition: CarIdx < 2 ? CarIdx : -1,
      LastTime: 100 + CarIdx,
    }));
    const standings = createDriverStandings(
      { drivers },
      {},
      {
        sessionType: 'Practice',
        resultsPositions: results,
      },
      [],
      [],
      []
    );
    expect(
      standings.map((s) => [s.carIdx, s.position, s.classPosition, s.lastTime])
    ).toEqual([
      [1, 3, 2, 101],
      [4, 6, 3, -1],
      [2, 4, 4, 102],
      [3, 5, 5, 103],
    ]);
  });

  it('should create standings with correct data', () => {
    const standings = createStandings(
      mockSessionData,
      mockTelemetry,
      mockCurrentSession
    );
    expect(standings).toHaveLength(2);
    expect(standings[0][1][0].driver.name).toBe('Driver 1');
    expect(standings[0][1][0].delta).toBe(0);
    expect(standings[1][1][0].driver.name).toBe('Driver 2');
    expect(standings[1][1][0].delta).toBe(10);
  });

  it('should group standings by class', () => {
    const standings = createStandings(
      mockSessionData,
      mockTelemetry,
      mockCurrentSession
    );
    expect(standings).toHaveLength(2);
    expect(standings[0][0]).toBe('1');
    expect(standings[1][0]).toBe('2');
  });

  it('should slice relevant drivers correctly', () => {
    const standings = createStandings(
      mockSessionData,
      mockTelemetry,
      mockCurrentSession
    );
    expect(standings[0][1]).toHaveLength(1);
    expect(standings[1][1]).toHaveLength(1);
  });

  it('should show as on pit road when CarIdx is in PitRoadLane', () => {
    const mockTelemetryWithPitRoad = {
      ...mockTelemetry,
      CarIdxOnPitRoad: {
        value: [true],
      },
    } as Telemetry;

    const standings = createStandings(
      mockSessionData,
      mockTelemetryWithPitRoad,
      mockCurrentSession
    );

    expect(standings[0][1][0].onPitRoad).toBe(true);
  });

  it('should not show as on pit road when not in CarIdxOnPitRoad', () => {
    const mockTelemetryWithPitRoad = {
      ...mockTelemetry,
      CarIdxOnPitRoad: {
        value: [false],
      },
    } as Telemetry;

    const standings = createStandings(
      mockSessionData,
      mockTelemetryWithPitRoad,
      mockCurrentSession
    );

    expect(standings[0][1][0].onPitRoad).toBe(false);
  });

  it('should show as onTrack when CarIdxTrackSurface is positive', () => {
    const mockTelemetryWithConnected = {
      ...mockTelemetry,
      CarIdxTrackSurface: {
        value: [1],
      },
    } as Telemetry;

    const standings = createStandings(
      mockSessionData,
      mockTelemetryWithConnected,
      mockCurrentSession
    );

    expect(standings[0][1][0].onTrack).toBe(true);
  });

  it('should show all drivers from session when no results positions exist yet, sorted by car number', () => {
    const sessionWithNoResults: Session = {
      DriverInfo: {
        DriverCarIdx: 2,
        Drivers: [
          {
            CarIdx: 2,
            UserName: 'Driver B',
            CarNumber: '42',
            CarClassID: 1,
            CarClassShortName: 'Class 1',
            CarClassRelSpeed: 1.0,
            IRating: 1800,
            LicString: 'B 3.50',
            CarIsPaceCar: 0,
            IsSpectator: 0,
          },
          {
            CarIdx: 0,
            UserName: 'Driver A',
            CarNumber: '3',
            CarClassID: 1,
            CarClassShortName: 'Class 1',
            CarClassRelSpeed: 1.0,
            IRating: 2000,
            LicString: 'A 4.99',
            CarIsPaceCar: 0,
            IsSpectator: 0,
          },
          {
            CarIdx: 1,
            UserName: 'Driver C',
            CarNumber: '7',
            CarClassID: 1,
            CarClassShortName: 'Class 1',
            CarClassRelSpeed: 1.0,
            IRating: 1500,
            LicString: 'B 2.00',
            CarIsPaceCar: 0,
            IsSpectator: 0,
          },
        ],
      },
      SessionInfo: {
        Sessions: [
          {
            SessionType: 'Race',
            ResultsPositions: [],
            ResultsFastestLap: [],
          },
        ],
      },
    } as unknown as Session;

    const standings = createDriverStandings(
      {
        playerIdx: 2,
        drivers: sessionWithNoResults.DriverInfo.Drivers,
      },
      {},
      {
        resultsPositions: [],
        resultsFastestLap: [],
        sessionType: 'Race',
      },
      [],
      [],
      []
    );

    expect(standings).toHaveLength(3);
    // Sorted by car number: 3, 7, 42
    expect(standings[0].driver.carNum).toBe('3');
    expect(standings[0].driver.name).toBe('Driver A');
    expect(standings[0].position).toBe(1);
    expect(standings[1].driver.carNum).toBe('7');
    expect(standings[1].driver.name).toBe('Driver C');
    expect(standings[1].position).toBe(2);
    expect(standings[2].driver.carNum).toBe('42');
    expect(standings[2].driver.name).toBe('Driver B');
    expect(standings[2].position).toBe(3);
    expect(standings[2].isPlayer).toBe(true);
  });

  it('should order drivers by qualifying grid (QualifyPositions) at heat race start when no race results exist yet', () => {
    // Simulates heat race format: ResultsPositions is null, QualifyResultsInfo.Results is null,
    // but Sessions[n].QualifyPositions holds the starting grid. useDriverStandings normalizes
    // these to SessionResults-compatible objects (Position becomes 1-based) before passing them.
    const makeDriver = (carIdx: number, carNumber: string) => ({
      CarIdx: carIdx,
      UserName: `Driver ${carNumber}`,
      CarNumber: carNumber,
      CarClassID: 1,
      CarClassShortName: 'Class 1',
      CarClassRelSpeed: 1.0,
      IRating: 1500,
      LicString: 'B 2.00',
      CarIsPaceCar: 0,
      IsSpectator: 0,
    });

    // Cars are deliberately listed out of car-number order to prove sorting is by
    // qualifying position, not car number.
    const drivers = [
      makeDriver(0, '42'), // car 42 qualifies P1
      makeDriver(1, '3'), // car 3  qualifies P2
      makeDriver(2, '7'), // car 7  qualifies P3
    ] as unknown as Driver[];

    // Normalized QualifyPositions (Position already converted to 1-based by useDriverStandings)
    const normalizedQualifyPositions = [
      {
        CarIdx: 0,
        Position: 1,
        ClassPosition: 0,
        Lap: 2,
        Time: 80.0,
        FastestLap: 2,
        FastestTime: 80.0,
        LastTime: -1,
        LapsLed: 0,
        LapsComplete: 0,
        JokerLapsComplete: 0,
        LapsDriven: 0,
        Incidents: 0,
        ReasonOutId: 0,
        ReasonOutStr: 'Running',
      },
      {
        CarIdx: 1,
        Position: 2,
        ClassPosition: 1,
        Lap: 2,
        Time: 81.0,
        FastestLap: 2,
        FastestTime: 81.0,
        LastTime: -1,
        LapsLed: 0,
        LapsComplete: 0,
        JokerLapsComplete: 0,
        LapsDriven: 0,
        Incidents: 0,
        ReasonOutId: 0,
        ReasonOutStr: 'Running',
      },
      {
        CarIdx: 2,
        Position: 3,
        ClassPosition: 2,
        Lap: 1,
        Time: 82.0,
        FastestLap: 1,
        FastestTime: 82.0,
        LastTime: -1,
        LapsLed: 0,
        LapsComplete: 0,
        JokerLapsComplete: 0,
        LapsDriven: 0,
        Incidents: 0,
        ReasonOutId: 0,
        ReasonOutStr: 'Running',
      },
    ];

    const standings = createDriverStandings(
      { playerIdx: 0, drivers, qualifyingResults: normalizedQualifyPositions },
      {},
      { resultsPositions: [], resultsFastestLap: [], sessionType: 'Race' },
      [],
      [],
      []
    );

    expect(standings).toHaveLength(3);
    // P1 = car 42 (CarIdx 0), P2 = car 3 (CarIdx 1), P3 = car 7 (CarIdx 2)
    expect(standings[0].driver.carNum).toBe('42');
    expect(standings[0].classPosition).toBe(1);
    expect(standings[1].driver.carNum).toBe('3');
    expect(standings[1].classPosition).toBe(2);
    expect(standings[2].driver.carNum).toBe('7');
    expect(standings[2].classPosition).toBe(3);
  });

  it('should show drivers with laps first, then drivers without laps sorted by car number', () => {
    const makeDriver = (carIdx: number, carNumber: string) => ({
      CarIdx: carIdx,
      UserName: `Driver ${carNumber}`,
      CarNumber: carNumber,
      CarClassID: 1,
      CarClassShortName: 'Class 1',
      CarClassRelSpeed: 1.0,
      IRating: 1500,
      LicString: 'B 2.00',
      CarIsPaceCar: 0,
      IsSpectator: 0,
    });

    // Cars 5 and 8 have done a lap and appear in resultsPositions.
    // Cars 1-4 and 6 haven't done a lap so they are absent from resultsPositions.
    const standings = createDriverStandings(
      {
        playerIdx: 0,
        drivers: [1, 2, 3, 4, 5, 6, 8].map((n) =>
          makeDriver(n, String(n))
        ) as unknown as Driver[],
      },
      {},
      {
        resultsPositions: [
          // Car 8 is faster
          {
            CarIdx: 8,
            Position: 1,
            ClassPosition: 0,
            FastestTime: 90,
            LastTime: 90,
            LapsComplete: 1,
          },
          {
            CarIdx: 5,
            Position: 2,
            ClassPosition: 1,
            FastestTime: 95,
            LastTime: 95,
            LapsComplete: 1,
          },
        ] as unknown as SessionResults[],
        resultsFastestLap: [{ CarIdx: 8, FastestLap: 1, FastestTime: 90 }],
        sessionType: 'Practice',
      },
      [],
      [],
      []
    );

    // First come the cars with laps, ordered by position
    expect(standings[0].driver.carNum).toBe('8');
    expect(standings[1].driver.carNum).toBe('5');
    // Then cars without laps, sorted by car number ascending
    expect(standings[2].driver.carNum).toBe('1');
    expect(standings[3].driver.carNum).toBe('2');
    expect(standings[4].driver.carNum).toBe('3');
    expect(standings[5].driver.carNum).toBe('4');
    expect(standings[6].driver.carNum).toBe('6');
  });

  it('should exclude pace car and spectators from fallback standings', () => {
    const sessionWithPaceCar: Session = {
      DriverInfo: {
        DriverCarIdx: 1,
        Drivers: [
          {
            CarIdx: 0,
            UserName: 'Pace Car',
            CarNumber: '0',
            CarClassID: 1,
            CarClassShortName: 'Class 1',
            CarClassRelSpeed: 1.0,
            CarIsPaceCar: 1,
            IsSpectator: 0,
          },
          {
            CarIdx: 1,
            UserName: 'Driver 1',
            CarNumber: '1',
            CarClassID: 1,
            CarClassShortName: 'Class 1',
            CarClassRelSpeed: 1.0,
            CarIsPaceCar: 0,
            IsSpectator: 0,
          },
          {
            CarIdx: 2,
            UserName: 'Spectator',
            CarNumber: '99',
            CarClassID: 1,
            CarClassShortName: 'Class 1',
            CarClassRelSpeed: 1.0,
            CarIsPaceCar: 0,
            IsSpectator: 1,
          },
        ],
      },
      SessionInfo: {
        Sessions: [
          {
            SessionType: 'Race',
            ResultsPositions: [],
            ResultsFastestLap: [],
          },
        ],
      },
    } as unknown as Session;

    const standings = createDriverStandings(
      {
        playerIdx: 1,
        drivers: sessionWithPaceCar.DriverInfo.Drivers,
      },
      {},
      {
        resultsPositions: [],
        resultsFastestLap: [],
        sessionType: 'Race',
      },
      [],
      [],
      []
    );

    expect(standings).toHaveLength(1);
    expect(standings[0].driver.name).toBe('Driver 1');
  });

  describe('augmentStandingsWithGap', () => {
    const makeStanding = (
      carIdx: number,
      delta: number | undefined,
      onTrack: boolean,
      sessionType = 'Practice'
    ): Standings =>
      ({
        carIdx,
        classPosition: carIdx + 1,
        delta,
        onTrack,
        currentSessionType: sessionType,
        isPlayer: false,
        driver: {
          name: `Driver ${carIdx}`,
          carNum: `${carIdx}`,
          license: 'A',
          rating: 1000,
        },
        carClass: {
          id: 1,
          color: 0,
          name: 'GT3',
          relativeSpeed: 1,
          estLapTime: 0,
        },
        dnf: false,
        repair: false,
        penalty: false,
        slowdown: false,
        relativePct: 0,
        fastestTime: 0,
        hasFastestTime: false,
        lastTime: 0,
        onPitRoad: !onTrack,
        tireCompound: 0,
      }) as Standings;

    it('practice: shows gap for drivers in pits using fastest-lap delta', () => {
      // P1 delta=0, P2 delta=1.5s (both in pits)
      const grouped: [string, Standings[]][] = [
        [
          '1',
          [
            makeStanding(0, 0, false), // leader, in pits
            makeStanding(1, 1.5, false), // 1.5s behind, also in pits
          ],
        ],
      ];
      const result = augmentStandingsWithGap(
        grouped,
        [],
        [],
        [],
        [],
        false,
        'Practice'
      );
      expect(result[0][1][0].gap?.value).toBeUndefined(); // leader = dash
      expect(result[0][1][1].gap?.value).toBeCloseTo(1.5); // 1.5s gap
      expect(result[0][1][1].gap?.laps).toBe(0); // no laps behind in practice
    });

    it('practice: driver with no fastest lap shows undefined gap', () => {
      const grouped: [string, Standings[]][] = [
        [
          '1',
          [
            makeStanding(0, 0, false),
            makeStanding(1, undefined, false), // no lap yet
          ],
        ],
      ];
      const result = augmentStandingsWithGap(
        grouped,
        [],
        [],
        [],
        [],
        false,
        'Practice'
      );
      expect(result[0][1][1].gap?.value).toBeUndefined();
    });

    it('practice: shows gap when driver is on track too', () => {
      const grouped: [string, Standings[]][] = [
        ['1', [makeStanding(0, 0, true), makeStanding(1, 2.3, true)]],
      ];
      const result = augmentStandingsWithGap(
        grouped,
        [],
        [],
        [],
        [],
        false,
        'Practice'
      );
      expect(result[0][1][1].gap?.value).toBeCloseTo(2.3);
    });

    it('race: hides gap when class leader is not on track', () => {
      const grouped: [string, Standings[]][] = [
        [
          '1',
          [
            makeStanding(0, 0, false, 'Race'), // leader off track
            makeStanding(1, 5, true, 'Race'),
          ],
        ],
      ];
      const result = augmentStandingsWithGap(
        grouped,
        [0, 0],
        [0, 0],
        [false, false],
        [0, 0],
        false,
        'Race'
      );
      expect(result[0][1][1].gap?.value).toBeUndefined();
    });

    it('race: gives no lap gap to a car still short of the start line behind a leader who crossed', () => {
      const grouped: [string, Standings[]][] = [
        [
          '1',
          [
            makeStanding(0, 0, true, 'Race'),
            makeStanding(1, 0.8, true, 'Race'),
          ],
        ],
      ];
      const result = augmentStandingsWithGap(
        grouped,
        [0, -1],
        [0.01, 0.97],
        [false, false],
        [0, 0],
        false,
        'Race'
      );
      expect(Math.abs(result[0][1][1].gap?.laps ?? NaN)).toBe(0);
    });

    it('race: hides gap when driver is not on track', () => {
      const grouped: [string, Standings[]][] = [
        [
          '1',
          [
            makeStanding(0, 0, true, 'Race'),
            makeStanding(1, 5, false, 'Race'), // driver off track
          ],
        ],
      ];
      const result = augmentStandingsWithGap(
        grouped,
        [0, 0],
        [0, 0],
        [false, false],
        [0, 0],
        false,
        'Race'
      );
      expect(result[0][1][1].gap?.value).toBeUndefined();
    });
  });

  describe('augmentStandingsWithInterval', () => {
    const makeStanding = (
      carIdx: number,
      gapValue: number | undefined,
      onTrack: boolean,
      sessionType = 'Practice'
    ): Standings =>
      ({
        carIdx,
        classPosition: carIdx + 1,
        gap: { value: gapValue, laps: 0 },
        onTrack,
        currentSessionType: sessionType,
        isPlayer: false,
        driver: {
          name: `Driver ${carIdx}`,
          carNum: `${carIdx}`,
          license: 'A',
          rating: 1000,
        },
        carClass: {
          id: 1,
          color: 0,
          name: 'GT3',
          relativeSpeed: 1,
          estLapTime: 0,
        },
        dnf: false,
        repair: false,
        penalty: false,
        slowdown: false,
        relativePct: 0,
        fastestTime: 0,
        hasFastestTime: false,
        lastTime: 0,
        onPitRoad: !onTrack,
        tireCompound: 0,
      }) as Standings;

    it('practice: shows interval for drivers in pits', () => {
      // P1 gap=undefined, P2 gap=1.5s, P3 gap=3.0s — all in pits
      const grouped: [string, Standings[]][] = [
        [
          '1',
          [
            makeStanding(0, undefined, false), // leader
            makeStanding(1, 1.5, false),
            makeStanding(2, 3.0, false),
          ],
        ],
      ];
      const result = augmentStandingsWithInterval(grouped);
      expect(result[0][1][0].interval).toBeUndefined(); // leader
      expect(result[0][1][1].interval).toBeCloseTo(1.5); // P2 = gap to leader
      expect(result[0][1][2].interval).toBeCloseTo(1.5); // P3 = 3.0 - 1.5
    });

    it('race: hides interval when driver is not on track', () => {
      const grouped: [string, Standings[]][] = [
        [
          '1',
          [
            makeStanding(0, undefined, true, 'Race'),
            makeStanding(1, 2.0, false, 'Race'), // off track
          ],
        ],
      ];
      const result = augmentStandingsWithInterval(grouped);
      expect(result[0][1][1].interval).toBeUndefined();
    });

    it.each([1, 2])(
      'race: shows a %i lap interval even without a time gap',
      (laps) => {
        const grouped: [string, Standings[]][] = [
          [
            '1',
            [
              makeStanding(0, undefined, true, 'Race'),
              makeStanding(1, undefined, true, 'Race'),
            ],
          ],
        ];
        const result = augmentStandingsWithInterval(
          grouped,
          [5, 5 - laps],
          [0.6, 0.4],
          true
        );
        expect(result[0][1][0].interval).toBeUndefined();
        expect(result[0][1][1].interval).toEqual({
          value: undefined,
          laps: -laps,
        });
      }
    );

    it('race: measures laps against the preceding car, not the leader', () => {
      const grouped: [string, Standings[]][] = [
        [
          '1',
          [
            makeStanding(0, undefined, true, 'Race'),
            makeStanding(1, 125, true, 'Race'),
            makeStanding(2, 128, true, 'Race'),
          ],
        ],
      ];
      const result = augmentStandingsWithInterval(
        grouped,
        [5, 4, 4],
        [0.6, 0.4, 0.3],
        true
      );
      expect(result[0][1][1].interval).toEqual({ value: undefined, laps: -1 });
      expect(result[0][1][2].interval).toBe(3);
    });

    it('race: crossing the finish line alone does not count as a lap interval', () => {
      const grouped: [string, Standings[]][] = [
        [
          '1',
          [
            makeStanding(0, undefined, true, 'Race'),
            makeStanding(1, 2, true, 'Race'),
          ],
        ],
      ];
      const result = augmentStandingsWithInterval(
        grouped,
        [5, 4],
        [0.01, 0.99],
        true
      );
      expect(result[0][1][1].interval).toBe(2);
    });

    it('race: hides lap intervals for drivers off track', () => {
      const grouped: [string, Standings[]][] = [
        [
          '1',
          [
            makeStanding(0, undefined, true, 'Race'),
            makeStanding(1, undefined, false, 'Race'),
          ],
        ],
      ];
      const result = augmentStandingsWithInterval(
        grouped,
        [5, 3],
        [0.6, 0.4],
        true
      );
      expect(result[0][1][1].interval).toBeUndefined();
    });

    it('practice: ignores lap differences', () => {
      const grouped: [string, Standings[]][] = [
        ['1', [makeStanding(0, undefined, false), makeStanding(1, 1.5, false)]],
      ];
      const result = augmentStandingsWithInterval(
        grouped,
        [5, 3],
        [0.6, 0.4],
        true
      );
      expect(result[0][1][1].interval).toBe(1.5);
    });

    it.each([undefined, false])(
      'race: preserves time intervals when lap display is %s',
      (showLapDifferences) => {
        const grouped: [string, Standings[]][] = [
          [
            '1',
            [
              makeStanding(0, undefined, true, 'Race'),
              makeStanding(1, 125, true, 'Race'),
            ],
          ],
        ];
        const result = augmentStandingsWithInterval(
          grouped,
          [5, 3],
          [0.6, 0.4],
          showLapDifferences
        );
        expect(result[0][1][1].interval).toBe(125);
      }
    );
  });

  describe('augmentStandingsWithPositionChange', () => {
    const makeStanding = (carIdx: number, classPosition: number): Standings =>
      ({
        carIdx,
        classPosition,
        isPlayer: false,
        driver: {
          name: `Driver ${carIdx}`,
          carNum: `${carIdx}`,
          license: 'A',
          rating: 1000,
        },
        carClass: {
          id: 1,
          color: 0,
          name: 'GT3',
          relativeSpeed: 1,
          estLapTime: 0,
        },
      }) as Standings;

    it('should return standings unchanged when no qualifying results', () => {
      const grouped: [string, Standings[]][] = [
        ['1', [makeStanding(0, 1), makeStanding(1, 2)]],
      ];
      const result = augmentStandingsWithPositionChange(grouped, undefined);
      expect(result[0][1][0].positionChange).toBeUndefined();
      expect(result[0][1][1].positionChange).toBeUndefined();
    });

    it('should return standings unchanged when qualifying results are empty', () => {
      const grouped: [string, Standings[]][] = [['1', [makeStanding(0, 1)]]];
      const result = augmentStandingsWithPositionChange(grouped, []);
      expect(result[0][1][0].positionChange).toBeUndefined();
    });

    it('should calculate positive positionChange when driver moved up', () => {
      // Started P3, now P1 → +2
      const grouped: [string, Standings[]][] = [['1', [makeStanding(0, 1)]]];
      const qualifyingResults = [{ CarIdx: 0, ClassPosition: 2 }] as never;
      const result = augmentStandingsWithPositionChange(
        grouped,
        qualifyingResults
      );
      expect(result[0][1][0].positionChange).toBe(2); // qualifyPos(3) - currentPos(1) = +2
    });

    it('should calculate negative positionChange when driver dropped back', () => {
      // Started P1, now P3 → -2
      const grouped: [string, Standings[]][] = [['1', [makeStanding(0, 3)]]];
      const qualifyingResults = [{ CarIdx: 0, ClassPosition: 0 }] as never;
      const result = augmentStandingsWithPositionChange(
        grouped,
        qualifyingResults
      );
      expect(result[0][1][0].positionChange).toBe(-2); // qualifyPos(1) - currentPos(3) = -2
    });

    it('should return zero positionChange when position unchanged', () => {
      const grouped: [string, Standings[]][] = [['1', [makeStanding(0, 2)]]];
      const qualifyingResults = [{ CarIdx: 0, ClassPosition: 1 }] as never;
      const result = augmentStandingsWithPositionChange(
        grouped,
        qualifyingResults
      );
      expect(result[0][1][0].positionChange).toBe(0);
    });

    it('should leave positionChange undefined for cars not in qualifying results', () => {
      const grouped: [string, Standings[]][] = [
        ['1', [makeStanding(0, 1), makeStanding(99, 2)]],
      ];
      const qualifyingResults = [{ CarIdx: 0, ClassPosition: 0 }] as never;
      const result = augmentStandingsWithPositionChange(
        grouped,
        qualifyingResults
      );
      expect(result[0][1][0].positionChange).toBe(0);
      expect(result[0][1][1].positionChange).toBeUndefined();
    });

    it('should handle multiple classes independently', () => {
      const grouped: [string, Standings[]][] = [
        ['1', [makeStanding(0, 1), makeStanding(1, 2)]],
        ['2', [makeStanding(2, 1), makeStanding(3, 2)]],
      ];
      const qualifyingResults = [
        { CarIdx: 0, ClassPosition: 1 }, // started P2, now P1 → +1
        { CarIdx: 1, ClassPosition: 0 }, // started P1, now P2 → -1
        { CarIdx: 2, ClassPosition: 0 }, // started P1, now P1 → 0
        { CarIdx: 3, ClassPosition: 2 }, // started P3, now P2 → +1
      ] as never;
      const result = augmentStandingsWithPositionChange(
        grouped,
        qualifyingResults
      );
      expect(result[0][1][0].positionChange).toBe(1);
      expect(result[0][1][1].positionChange).toBe(-1);
      expect(result[1][1][0].positionChange).toBe(0);
      expect(result[1][1][1].positionChange).toBe(1);
    });
  });

  describe('sliceRelevantDrivers', () => {
    interface DummyStanding {
      name: string;
      isPlayer?: boolean;
    }
    it("should return only top 3 drivers for classes outside of player's class", () => {
      const results: [string, DummyStanding[]][] = [
        [
          'GT3',
          [
            { name: '1. Bob' },
            { name: '2. Alice' },
            { name: '3. Charlie' },
            { name: '4. David' },
            { name: '5. Eve' },
          ],
        ],
        [
          'GT4',
          [
            { name: '1. Clark' },
            { name: '2. Richard' },
            { name: '3. Sam' },
            { name: '4. Bingo' },
            { name: '5. Tod', isPlayer: true },
          ],
        ],
      ];

      const filteredDrivers = sliceRelevantDrivers(results, 'GT4');

      expect(filteredDrivers).toEqual([
        [
          'GT3',
          [{ name: '1. Bob' }, { name: '2. Alice' }, { name: '3. Charlie' }],
        ],
        [
          'GT4',
          [
            { name: '1. Clark' },
            { name: '2. Richard' },
            { name: '3. Sam' },
            { name: '4. Bingo' },
            { name: '5. Tod', isPlayer: true },
          ],
        ],
      ]);
    });

    it("should return all player's class even when player is not in standings", () => {
      const results: [string, DummyStanding[]][] = [
        [
          'GT3',
          [
            { name: '1. Bob' },
            { name: '2. Alice' },
            { name: '3. Charlie' },
            { name: '4. David' },
            { name: '5. Eve' },
          ],
        ],
        [
          'GT4',
          [
            { name: '1. Clark' },
            { name: '2. Richard' },
            { name: '3. Sam' },
            { name: '4. Bingo' },
            { name: '5. Tod' },
            { name: '6. Wallace' },
          ],
        ],
      ];

      const filteredDrivers = sliceRelevantDrivers(results, 'GT4');

      expect(filteredDrivers).toEqual([
        [
          'GT3',
          [{ name: '1. Bob' }, { name: '2. Alice' }, { name: '3. Charlie' }],
        ],
        [
          'GT4',
          [
            { name: '1. Clark' },
            { name: '2. Richard' },
            { name: '3. Sam' },
            { name: '4. Bingo' },
            { name: '5. Tod' },
            { name: '6. Wallace' },
          ],
        ],
      ]);
    });

    it('should return all drivers when less than 3 available for class without player', () => {
      const results: [string, DummyStanding[]][] = [
        ['GT3', [{ name: 'Bob' }, { name: 'Alice' }]],
      ];

      const filteredDrivers = sliceRelevantDrivers(results, 'GT3');

      expect(filteredDrivers).toEqual([
        ['GT3', [{ name: 'Bob' }, { name: 'Alice' }]],
      ]);
    });

    it('should return top 3 and drivers around player', () => {
      const results: [string, DummyStanding[]][] = [
        [
          'GT3',
          [
            { name: '1. Bob' },
            { name: '2. Alice' },
            { name: '3. Charlie' },
            { name: '4. David' },
            { name: '5. Sebastian' },
            { name: '6. Nico' },
            { name: '7. Eve' },
            { name: '8. Frank' },
            { name: '9. Max' },
            { name: '10. George' },
            { name: '11. Player', isPlayer: true },
            { name: '12. Hannah' },
          ],
        ],
      ];

      const filteredDrivers = sliceRelevantDrivers(results, 'GT3');

      expect(filteredDrivers).toEqual([
        [
          'GT3',
          [
            { name: '1. Bob' },
            { name: '2. Alice' },
            { name: '3. Charlie' },
            { name: '6. Nico' },
            { name: '7. Eve' },
            { name: '8. Frank' },
            { name: '9. Max' },
            { name: '10. George' },
            { name: '11. Player', isPlayer: true },
            { name: '12. Hannah' },
          ],
        ],
      ]);
    });

    it('should return more drivers at the end when player is top 3', () => {
      const results: [string, DummyStanding[]][] = [
        [
          'GT3',
          [
            { name: '1. Bob' },
            { name: '2. Player', isPlayer: true },
            { name: '3. Alice' },
            { name: '4. Charlie' },
            { name: '5. David' },
            { name: '6. Sebastian' },
            { name: '7. Nico' },
            { name: '8. Eve' },
            { name: '9. Frank' },
            { name: '10. Max' },
            { name: '11. George' },
            { name: '12. Hannah' },
          ],
        ],
      ];

      const filteredDrivers = sliceRelevantDrivers(results, 'GT3');

      expect(filteredDrivers[0][1]).toHaveLength(10);

      expect(filteredDrivers).toEqual([
        [
          'GT3',
          [
            { name: '1. Bob' },
            { name: '2. Player', isPlayer: true },
            { name: '3. Alice' },
            { name: '4. Charlie' },
            { name: '5. David' },
            { name: '6. Sebastian' },
            { name: '7. Nico' },
            { name: '8. Eve' },
            { name: '9. Frank' },
            { name: '10. Max' },
          ],
        ],
      ]);
    });

    it('should return at least 10 drivers if available', () => {
      const results: [string, DummyStanding[]][] = [
        [
          'GT3',
          [
            { name: '1. Bob' },
            { name: '2. Alice' },
            { name: '3. Charlie' },
            { name: '4. David' },
            { name: '5. Eve' },
            { name: '6. Frank' },
            { name: '7. Player', isPlayer: true },
            { name: '8. Hannah' },
            { name: '9. Irene' },
            { name: '10. Jack' },
            { name: '11. Kevin' },
          ],
        ],
      ];
      const filteredDrivers = sliceRelevantDrivers(results, 'GT3');
      expect(filteredDrivers[0][1].length).toBe(10);
    });

    it('should allow minPlayerClassDrivers to be configured', () => {
      const results: [string, DummyStanding[]][] = [
        [
          'GT3',
          [
            { name: '1. Bob' },
            { name: '2. Alice' },
            { name: '3. Charlie' },
            { name: '4. David' },
            { name: '5. Eve' },
            { name: '6. Frank' },
            { name: '7. Player', isPlayer: true },
            { name: '8. Hannah' },
            { name: '9. Irene' },
            { name: '10. Jack' },
            { name: '11. Kevin' },
          ],
        ],
      ];
      const filteredDrivers = sliceRelevantDrivers(results, 'GT3', {
        minPlayerClassDrivers: 5,
      });
      expect(filteredDrivers[0][1].length).toBe(10);
    });

    it('should allow numTopDrivers to be configured', () => {
      const results: [string, DummyStanding[]][] = [
        [
          'GT3',
          [
            { name: '1. Bob' },
            { name: '2. Alice' },
            { name: '3. Charlie' },
            { name: '4. David' },
            { name: '5. Eve' },
            { name: '6. Frank' },
            { name: '7. Player', isPlayer: true },
            { name: '8. Hannah' },
            { name: '9. Irene' },
            { name: '10. Jack' },
            { name: '11. Kevin' },
          ],
        ],
      ];
      const filteredDrivers = sliceRelevantDrivers(results, 'GT3', {
        numTopDrivers: 1,
      });
      expect(filteredDrivers[0][1].length).toBe(10);
      expect(filteredDrivers[0][1][0].name).toBe('1. Bob');
      expect(filteredDrivers[0][1][1].name).toBe('3. Charlie');
    });
  });

  describe('augmentStandingsWithGap with live positions', () => {
    const standing = (
      carIdx: number,
      classPosition: number,
      delta = 0
    ): Standings =>
      ({
        carIdx,
        classPosition,
        delta,
        onTrack: true,
        currentSessionType: 'Race',
        isPlayer: false,
        lap: 10,
        driver: {
          name: `Driver ${carIdx}`,
          carNum: `${carIdx}`,
          license: 'A',
          rating: 1000,
        },
        carClass: {
          id: 1,
          color: 0,
          name: 'GT3',
          relativeSpeed: 1,
          estLapTime: 100,
        },
        fastestTime: 90,
        hasFastestTime: false,
        lastTime: 91,
        onPitRoad: false,
        tireCompound: 0,
        dnf: false,
        repair: false,
        penalty: false,
        slowdown: false,
        relativePct: 0,
      }) as Standings;

    const linearReferenceLap = (lapTime: number) => {
      const points = 100;
      const interval = 1 / points;
      const times = new Float32Array(points);
      const pointPos = new Float32Array(points);
      const tangents = new Float32Array(points);
      for (let i = 0; i < points; i++) {
        times[i] = i * interval * lapTime;
        pointPos[i] = i * interval;
        tangents[i] = lapTime;
      }
      return {
        startTime: 0,
        finishTime: lapTime,
        times,
        pointPos,
        tangents,
        interval,
        pointsCount: points,
        lastTrackedPct: 1,
        isCleanLap: true,
      };
    };

    const seedReferenceLaps = (refLap: unknown) => {
      useReferenceLapStore.setState({
        getReferenceLap: () => refLap,
      } as never);
    };

    it('measures the gap along the reference lap when one is available', () => {
      seedReferenceLaps(linearReferenceLap(100));
      const grouped: [string, Standings[]][] = [
        ['1', [standing(0, 1, 0), standing(1, 2, 25)]],
      ];

      const result = augmentStandingsWithGap(
        grouped,
        [10, 10],
        [0.5, 0.25],
        [false, false],
        [50, 25],
        true,
        'Race'
      );

      // Quarter of a 100s lap behind the leader.
      expect(result[0][1][1].gap?.value).toBeCloseTo(25, 0);
    });

    it('falls back to class estimates while either car is in the pits', () => {
      // A reference lap describes a racing lap. Once a car is on pit road its
      // track position no longer maps to a lap time, so the estimate is used.
      seedReferenceLaps(linearReferenceLap(100));
      const grouped: [string, Standings[]][] = [
        ['1', [standing(0, 1, 0), standing(1, 2, 25)]],
      ];

      const result = augmentStandingsWithGap(
        grouped,
        [10, 10],
        [0.5, 0.25],
        [false, true],
        // Deliberately not 25: the reference path would also produce 25 from
        // these track positions, so a shared value cannot tell them apart.
        [50, 80],
        true,
        'Race'
      );

      expect(result[0][1][1].gap?.value).toBeCloseTo(70, 0);
    });

    it('falls back to class estimates when no reference lap has been set', () => {
      seedReferenceLaps({ ...linearReferenceLap(100), finishTime: -1 });
      const grouped: [string, Standings[]][] = [
        ['1', [standing(0, 1, 0), standing(1, 2, 25)]],
      ];

      const result = augmentStandingsWithGap(
        grouped,
        [10, 10],
        [0.5, 0.25],
        [false, false],
        [50, 80],
        true,
        'Race'
      );

      expect(result[0][1][1].gap?.value).toBeCloseTo(70, 0);
    });
  });
});

/**
 * This method will create the standings for the current session
 * It will group the standings by class and slice the relevant drivers
 *
 * Only used to simplify testing
 */
function createStandings(
  session?: Session,
  telemetry?: Telemetry,
  currentSession?: SessionInfo,
  options?: {
    buffer?: number;
    numNonClassDrivers?: number;
    minPlayerClassDrivers?: number;
    numTopDrivers?: number;
  }
) {
  const standings = createDriverStandings(
    {
      playerIdx: session?.DriverInfo?.DriverCarIdx,
      drivers: session?.DriverInfo?.Drivers,
      qualifyingResults: session?.QualifyResultsInfo?.Results ?? undefined,
    },
    {
      carIdxF2TimeValue: telemetry?.CarIdxF2Time?.value,
      carIdxOnPitRoadValue: telemetry?.CarIdxOnPitRoad?.value,
      carIdxTrackSurfaceValue: telemetry?.CarIdxTrackSurface?.value,
      carIdxTireCompoundValue: telemetry?.CarIdxTireCompound?.value,
      radioTransmitCarIdx: telemetry?.RadioTransmitCarIdx?.value,
    },
    {
      resultsPositions: currentSession?.ResultsPositions ?? undefined,
      resultsFastestLap: currentSession?.ResultsFastestLap,
      sessionType: currentSession?.SessionType,
    },
    [],
    [],
    [],
    undefined,
    undefined
  );
  const driverClass = session?.DriverInfo?.Drivers?.find(
    (driver) => driver.CarIdx === session?.DriverInfo?.DriverCarIdx
  )?.CarClassID;
  const grouped = groupStandingsByClass(standings);
  return sliceRelevantDrivers(grouped, driverClass, options);
}

/**
 * The LMU rating's trip from a session driver to a standings row.
 *
 * Nothing covered this, so a break here would have looked exactly like the
 * lookup failing: standings that render perfectly with no badges in them. It
 * is the renderer half of the join whose other half is mapLmuSession.
 */
describe('createDriverStandings and the LMU rating', () => {
  const lmuDriver = (carIdx: number) => ({
    CarIdx: carIdx,
    UserName: `Driver ${carIdx}`,
    CarNumber: String(carIdx),
    CarClassID: 1,
    CarClassShortName: 'Hypercar',
    CarClassRelSpeed: 1.0,
    IRating: 0,
    LicString: '',
    CarIsPaceCar: 0,
    IsSpectator: 0,
    LmuRating: {
      driverRank: 'Bronze' as const,
      driverTier: 3,
      safetyRank: 'Silver' as const,
      safetyTier: 2,
      badge: 'sr-saint',
      countryCode: 'US',
    },
  });

  const build = (drivers: unknown[]) =>
    createDriverStandings(
      { playerIdx: 0, drivers: drivers as unknown as Driver[] },
      {},
      { resultsPositions: [], resultsFastestLap: [], sessionType: 'Race' },
      [],
      [],
      []
    );

  it('carries the whole rating onto the row', () => {
    const [row] = build([lmuDriver(0)]);

    expect(row.driver?.lmuRating).toEqual({
      driverRank: 'Bronze',
      driverTier: 3,
      safetyRank: 'Silver',
      safetyTier: 2,
      badge: 'sr-saint',
      countryCode: 'US',
    });
  });

  it('carries the badge, which is its own column', () => {
    // Read by LmuBadgeCell rather than by the rank badge, so it has to survive
    // even for a driver the service gave no ranks.
    const driver = lmuDriver(0);
    const [row] = build([
      { ...driver, LmuRating: { badge: 'sr-clean', countryCode: 'AR' } },
    ]);

    expect(row.driver?.lmuRating?.badge).toBe('sr-clean');
  });

  it('leaves lmuRating undefined on a sim that has none', () => {
    const withoutRating: Record<string, unknown> = { ...lmuDriver(0) };
    delete withoutRating.LmuRating;
    const [row] = build([withoutRating]);

    expect(row.driver?.lmuRating).toBeUndefined();
    // And the iRacing fields are untouched, so BadgeCell falls through.
    expect(row.driver?.name).toBe('Driver 0');
  });
});

/**
 * The pit estimate's penalty seconds describe the player's own car, so the
 * fallback that reads them applies to that car alone -- not to whichever car
 * the camera is on.
 */
describe('createDriverStandings and the penalty fallback', () => {
  const driver = (carIdx: number) => ({
    CarIdx: carIdx,
    UserName: `Driver ${carIdx}`,
    CarNumber: String(carIdx),
    CarClassID: 1,
    CarClassShortName: 'Hypercar',
    CarClassRelSpeed: 1.0,
    IRating: 0,
    LicString: '',
    CarIsPaceCar: 0,
    IsSpectator: 0,
  });

  const build = (playerIdx: number, ownCarIdx: number) =>
    createDriverStandings(
      {
        playerIdx,
        ownCarIdx,
        drivers: [driver(0), driver(5)] as unknown as Driver[],
      },
      { carIdxPenaltiesValue: [1, 0, 0, 0, 0, 1], penaltySeconds: 10 },
      { resultsPositions: [], resultsFastestLap: [], sessionType: 'Race' },
      [],
      [],
      []
    );

  it("reads the estimate for the player's own car", () => {
    const rows = build(0, 0);
    expect(rows.find((r) => r.carIdx === 0)?.penaltyKind).toBe('SG');
    expect(rows.find((r) => r.carIdx === 5)?.penaltyKind).toBeUndefined();
  });

  it('does not lend it to a spectated car', () => {
    // Car 5 is focused and has a penalty of its own; the player's 10 s
    // estimate says nothing about which kind it is.
    const rows = build(5, 0);
    expect(rows.find((r) => r.carIdx === 5)?.penaltyKind).toBeUndefined();
    expect(rows.find((r) => r.carIdx === 0)?.penaltyKind).toBe('SG');
  });
});

/**
 * LMU's per-car finish status: drawn where the penalty badge is, and LMU's DQ
 * must not also come out as DNF in the pit column.
 */
describe('createDriverStandings and the LMU finish status', () => {
  const driver = (carIdx: number) => ({
    CarIdx: carIdx,
    UserName: `Driver ${carIdx}`,
    CarNumber: String(carIdx),
    CarClassID: 1,
    CarClassShortName: 'Hypercar',
    CarClassRelSpeed: 1.0,
    IRating: 0,
    LicString: '',
    CarIsPaceCar: 0,
    IsSpectator: 0,
  });
  const DISQUALIFY = 0x00020000;

  const build = (
    telemetry: Parameters<typeof createDriverStandings>[1],
    withResults: boolean
  ) =>
    createDriverStandings(
      {
        playerIdx: 0,
        drivers: [
          driver(0),
          driver(1),
          driver(2),
          driver(3),
        ] as unknown as Driver[],
      },
      telemetry,
      {
        resultsPositions: withResults
          ? ([0, 1, 2, 3].map((carIdx) => ({
              CarIdx: carIdx,
              ClassPosition: carIdx,
              Position: carIdx + 1,
              FastestTime: 100,
              LastTime: 100,
            })) as unknown as SessionResults[])
          : [],
        resultsFastestLap: [],
        sessionType: 'Race',
      },
      [],
      [],
      []
    );

  it.each([true, false])(
    'reads finished, DNF and DQ per car (results: %s)',
    (withResults) => {
      const rows = build(
        { carIdxFinishStatusValue: [0, 1, 2, 3] },
        withResults
      );
      const state = (carIdx: number) =>
        rows.find((r) => r.carIdx === carIdx)?.finishState;

      expect(state(0)).toBeUndefined();
      expect(state(1)).toBe('FINISHED');
      expect(state(2)).toBe('DNF');
      expect(state(3)).toBe('DQ');
    }
  );

  it('leaves an LMU DQ flagged DNF for everything else that reads it', () => {
    // The broadcast tower, its events and the gantry read `dnf` and nothing
    // else; only the row drops the pit column's DNF beside its own DQ badge.
    const rows = build(
      {
        carIdxFinishStatusValue: [0, 0, 0, 3],
        carIdxSessionFlags: [DISQUALIFY, 0, 0, DISQUALIFY],
      },
      true
    );

    const dq = rows.find((r) => r.carIdx === 3);
    expect(dq?.finishState).toBe('DQ');
    expect(dq?.dnf).toBe(true);
    expect(rows.find((r) => r.carIdx === 0)?.dnf).toBe(true);
  });

  it.each([true, false])(
    'shows repair, black flag and slowdown per car (results: %s)',
    (withResults) => {
      const REPAIR = 0x00100000;
      const BLACK = 0x00010000;
      const FURLED = 0x00080000;
      const rows = build(
        { carIdxSessionFlags: [0, REPAIR, BLACK, FURLED] },
        withResults
      );
      const row = (carIdx: number) => rows.find((r) => r.carIdx === carIdx);

      expect(row(0)).toMatchObject({
        repair: false,
        penalty: false,
        slowdown: false,
      });
      expect(row(1)?.repair).toBe(true);
      expect(row(2)?.penalty).toBe(true);
      expect(row(3)?.slowdown).toBe(true);
    }
  );

  it('is absent on a sim that reports none', () => {
    const rows = build({}, true);
    expect(rows.every((r) => r.finishState === undefined)).toBe(true);
  });
});

describe('lapForProgress', () => {
  it('counts lap 0 as 1, as before', () => {
    expect(lapForProgress(0, 0.5)).toBe(1);
    expect(lapForProgress(undefined, 0.5)).toBe(1);
    expect(lapForProgress(3, 0.5)).toBe(3);
  });

  it('counts a car on track still short of the start line one below', () => {
    expect(lapForProgress(-1, 0.97)).toBe(0);
  });

  it('leaves a car that is not on track as it is', () => {
    expect(lapForProgress(-1, -1)).toBe(-1);
  });
});

describe('augmentStandingsWithIRating with a league in force', () => {
  const standing = (carIdx: number, rating: number, classPosition: number) =>
    ({
      carIdx,
      classPosition,
      driver: { rating },
    }) as unknown as Standings;
  const driver = (
    CarIdx: number,
    IRating: number,
    SimCarClassID: number
  ): Driver =>
    ({
      CarIdx,
      IRating,
      CarClassID: 900000,
      SimCarClassID,
    }) as unknown as Driver;
  const change = (
    results: { carIdx: number; rating: number; rank: number }[],
    carIdx: number
  ) =>
    calculateIRatingGain(
      results.map(({ carIdx: driver, rating, rank }) => ({
        driver,
        finishRank: rank,
        startIRating: rating,
        started: true,
      }))
    ).find((result) => result.raceResult.driver === carIdx)?.iratingChange;

  it('predicts each sim class over all its starters, hidden cars included', () => {
    const grouped: [string, Standings[]][] = [
      ['900000', [standing(1, 1500, 1), standing(0, 2000, 2)]],
    ];
    const field = {
      drivers: [driver(0, 2000, 1), driver(1, 1500, 2), driver(2, 3000, 1)],
      classPositions: [2, 1, 1],
    };

    const [[, standings]] = augmentStandingsWithIRating(grouped, field);
    const byCar = new Map(standings.map((s) => [s.carIdx, s.iratingChange]));
    expect(byCar.get(0)).toBe(
      change(
        [
          { carIdx: 2, rating: 3000, rank: 1 },
          { carIdx: 0, rating: 2000, rank: 2 },
        ],
        0
      )
    );
    expect(byCar.get(1)).toBe(
      change([{ carIdx: 1, rating: 1500, rank: 1 }], 1)
    );
  });

  it('keeps the shown classes and positions without a league', () => {
    const grouped: [string, Standings[]][] = [
      ['1', [standing(1, 1500, 1), standing(0, 2000, 2)]],
    ];
    const expected = change(
      [
        { carIdx: 1, rating: 1500, rank: 1 },
        { carIdx: 0, rating: 2000, rank: 2 },
      ],
      0
    );
    const [[, standings]] = augmentStandingsWithIRating(grouped);
    expect(standings.find((s) => s.carIdx === 0)?.iratingChange).toBe(expected);
    const [[, withheld]] = augmentStandingsWithIRating(grouped, {
      drivers: [driver(0, 2000, 1), driver(1, 1500, 1)],
      classPositions: [],
    });
    expect(withheld.map((s) => s.iratingChange)).toEqual([
      undefined,
      undefined,
    ]);
  });

  it('withholds a class whose sim positions are missing or have gaps', () => {
    const grouped: [string, Standings[]][] = [
      [
        '900000',
        [standing(0, 1500, 1), standing(1, 1500, 2), standing(2, 1500, 3)],
      ],
    ];
    const field = (classPositions: number[]) => ({
      drivers: [driver(0, 1500, 1), driver(1, 1500, 1), driver(2, 1500, 1)],
      classPositions,
    });
    const changes = (classPositions: number[]) =>
      augmentStandingsWithIRating(grouped, field(classPositions))[0][1].map(
        (s) => s.iratingChange
      );

    expect(changes([0, 0, 0])).toEqual([undefined, undefined, undefined]);
    expect(changes([0, 0, 3])).toEqual([undefined, undefined, undefined]);
    expect(changes([1, 2, 3]).every((value) => typeof value === 'number')).toBe(
      true
    );
  });

  it('counts unranked cars of a class as non-starters', () => {
    const grouped: [string, Standings[]][] = [
      [
        '900000',
        [standing(0, 1500, 1), standing(1, 1500, 0), standing(2, 1500, 0)],
      ],
    ];
    const [[, standings]] = augmentStandingsWithIRating(grouped, {
      drivers: [driver(0, 1500, 1), driver(1, 1500, 1), driver(2, 1500, 1)],
      classPositions: [1, 0, 0],
    });
    const expected = calculateIRatingGain([
      { driver: 0, finishRank: 1, startIRating: 1500, started: true },
      { driver: 1, finishRank: 2, startIRating: 1500, started: false },
      { driver: 2, finishRank: 3, startIRating: 1500, started: false },
    ]);
    expect(standings.map((s) => s.iratingChange)).toEqual(
      expected.map((result) => result.iratingChange)
    );
  });
});

describe('augmentStandingsWithDriverRankGain', () => {
  const lmuStanding = (
    carIdx: number,
    classPosition: number,
    rank: 'Silver' | 'Gold',
    tier: number,
    driverProgress: number
  ): Standings =>
    ({
      carIdx,
      classPosition,
      position: classPosition,
      driver: {
        lmuRating: {
          driverRank: rank,
          driverTier: tier,
          driverProgress,
        },
      },
      carClass: { id: 1, name: 'GT3', relativeSpeed: 1 },
    }) as Standings;

  it('writes approximate DR gains into iratingChange per class', () => {
    const grouped: [string, Standings[]][] = [
      [
        '1',
        [lmuStanding(0, 1, 'Silver', 1, 0), lmuStanding(1, 2, 'Silver', 1, 0)],
      ],
    ];
    const [[, rows]] = augmentStandingsWithDriverRankGain(grouped);
    expect(rows[0].iratingChange).toBeCloseTo(7.5, 5);
    expect(rows[1].iratingChange).toBeCloseTo(-7.5, 5);
  });

  it('needs estimated progress as well as a rank', () => {
    const missingProgress = {
      ...lmuStanding(0, 1, 'Silver', 1, 0),
      driver: { lmuRating: { driverRank: 'Silver', driverTier: 1 } },
    } as Standings;
    expect(standingsHaveLmuDriverRanks([['1', [missingProgress]]])).toBe(false);
  });
});
