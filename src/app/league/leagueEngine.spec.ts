import { describe, expect, it } from 'vitest';
import {
  LEAGUE_CLASS_ID_BASE,
  type Driver,
  type League,
  type Session,
  type Telemetry,
} from '@irdashies/types';
import {
  applyLeagueToSession,
  compileLeague,
  leagueColorNumber,
  LeagueFrameRewriter,
} from './leagueEngine';

const driver = (carIdx: number, patch: Partial<Driver> = {}): Driver =>
  ({
    CarIdx: carIdx,
    UserName: `Driver ${carIdx}`,
    AbbrevName: `D. ${carIdx}`,
    Initials: 'D',
    UserID: 1000 + carIdx,
    TeamName: `Team ${carIdx}`,
    CarNumber: String(carIdx + 10),
    CarClassID: 77,
    CarClassShortName: 'GT3',
    CarClassRelSpeed: 50,
    CarClassColor: 0x123456,
    CarScreenName: 'Porsche 911 GT3 R',
    CarScreenNameShort: '911 GT3 R',
    CarIsPaceCar: 0,
    IsSpectator: 0,
    IRating: 1500 + carIdx * 500,
    LicSubLevel: 250 + carIdx * 50,
    ...patch,
  }) as Driver;

const session = (drivers: Driver[], playerCarIdx = 0): Session =>
  ({
    DriverInfo: {
      DriverCarIdx: playerCarIdx,
      PaceCarIdx: -1,
      Drivers: drivers,
    },
    SessionInfo: {
      Sessions: [
        {
          SessionNum: 0,
          ResultsPositions: drivers.map((d, index) => ({
            CarIdx: d.CarIdx,
            Position: index + 1,
            ClassPosition: index,
          })),
          ResultsFastestLap: drivers.map((d) => ({
            CarIdx: d.CarIdx,
            FastestLap: 1,
            FastestTime: 90,
          })),
        },
      ],
    },
    QualifyResultsInfo: {
      Results: drivers.map((d, index) => ({
        CarIdx: d.CarIdx,
        Position: index + 1,
        ClassPosition: index,
      })),
    },
  }) as unknown as Session;

const league = (patch: Partial<League> = {}): League => ({
  id: 'l',
  name: 'League',
  classes: [
    { id: 'pro', name: 'Pro', color: '#ff0000', speed: 2 },
    { id: 'am', name: 'Am', color: '#00ff00', speed: 1 },
  ],
  rules: [],
  ignoreRules: [],
  fallback: 'sim',
  ...patch,
});

const apply = (drivers: Driver[], value: League, playerCarIdx = 0) =>
  applyLeagueToSession(session(drivers, playerCarIdx), compileLeague(value));

describe('leagueColorNumber', () => {
  it('keeps league colors off the values the overlays read as sim colors', () => {
    expect(leagueColorNumber('#123456')).toBe(0x123456);
    expect(leagueColorNumber('#ffffff')).toBe(0xfffffe);
    expect(leagueColorNumber('#000000')).toBe(0x000001);
    expect(leagueColorNumber('#ff5888')).toBe(0xff5889);
    expect(leagueColorNumber('#ff000a')).toBe(0xff000b);
    expect(leagueColorNumber('nope')).toBe(0xfffffe);
  });
});

describe('applyLeagueToSession', () => {
  it('leaves the session untouched when no rule changes anything', () => {
    const raw = session([driver(0), driver(1)]);
    const result = applyLeagueToSession(raw, compileLeague(league()));
    expect(result.session).toBe(raw);
    expect(result.plan).toBeNull();
  });

  it('matches drivers by iRacing ID, car number and name', () => {
    const { session: out } = apply(
      [driver(0), driver(1), driver(2)],
      league({
        rules: [
          {
            id: 'a',
            conditions: [{ type: 'driver', value: '1000' }],
            classId: 'pro',
          },
          {
            id: 'b',
            conditions: [{ type: 'driver', value: '#11' }],
            classId: 'am',
          },
          {
            id: 'c',
            conditions: [{ type: 'driver', value: '  driver   2 ' }],
            classId: 'pro',
            nickname: 'The Rocket',
          },
        ],
      })
    );
    const [d0, d1, d2] = out.DriverInfo.Drivers;
    expect(d0.CarClassID).toBe(LEAGUE_CLASS_ID_BASE);
    expect(d0.CarClassShortName).toBe('Pro');
    expect(d0.CarClassColor).toBe(0xff0000);
    expect(d0.CarClassRelSpeed).toBe(2);
    expect(d0.SimCarClassID).toBe(77);
    expect(d1.CarClassID).toBe(LEAGUE_CLASS_ID_BASE + 1);
    expect(d1.CarClassShortName).toBe('Am');
    expect(d0.LeagueClassKey).toBe('l/pro');
    expect(d1.LeagueClassKey).toBe('l/am');
    expect(d2.LeagueClassKey).toBe('l/pro');
    expect(d2.UserName).toBe('The Rocket');
    expect(d2.AbbrevName).toBe('The Rocket');
    expect(d2.Initials).toBe('TR');
    expect(d2.SimUserName).toBe('Driver 2');
  });

  it('applies the first matching rule and requires every condition', () => {
    const { session: out } = apply(
      [driver(0), driver(1), driver(2)],
      league({
        rules: [
          {
            id: 'a',
            conditions: [
              { type: 'iRating', op: 'gt', value: 1800 },
              { type: 'safetyRating', op: 'gt', value: 3.2 },
            ],
            classId: 'pro',
          },
          {
            id: 'b',
            conditions: [{ type: 'carName', pattern: 'porsche' }],
            classId: 'am',
          },
        ],
      })
    );
    expect(out.DriverInfo.Drivers.map((d) => d.CarClassShortName)).toEqual([
      'Am',
      'Am',
      'Pro',
    ]);
  });

  it("matches the sim's car class with a case-insensitive regular expression", () => {
    const { session: out } = apply(
      [
        driver(0, { CarClassShortName: 'GT3 Class' }),
        driver(1, { CarClassShortName: 'LMP2' }),
        driver(2, { CarClassShortName: 'GTD' }),
        driver(3, { CarClassShortName: 'GTP' }),
        driver(4, { CarClassShortName: 'TCR' }),
      ],
      league({
        rules: [
          {
            id: 'a',
            conditions: [{ type: 'carClass', value: 'gt3' }],
            classId: 'pro',
          },
          {
            id: 'b',
            conditions: [{ type: 'carClass', value: 'lmp2|^GTP$' }],
            classId: 'am',
          },
          {
            id: 'c',
            conditions: [{ type: 'carClass', value: '' }],
            classId: 'pro',
          },
          {
            id: 'd',
            conditions: [{ type: 'carClass', value: 'TCR(' }],
            classId: 'pro',
          },
        ],
      })
    );
    expect(
      out.DriverInfo.Drivers.map((d) => [
        d.CarClassShortName,
        d.SimCarClassShortName,
      ])
    ).toEqual([
      ['Pro', 'GT3 Class'],
      ['Am', 'LMP2'],
      ['GTD', undefined],
      ['Am', 'GTP'],
      ['TCR', undefined],
    ]);
  });

  it('matches car numbers in a range, either end optional', () => {
    const numbers = ['99', '100', '150', '199', '200', '007', '12a', ''];
    const classOf = (min: number | null, max: number | null) =>
      apply(
        numbers.map((number, index) => driver(index, { CarNumber: number })),
        league({
          rules: [
            {
              id: 'a',
              conditions: [{ type: 'carNumberRange', min, max }],
              classId: 'pro',
            },
          ],
        })
      ).session.DriverInfo.Drivers.map((d) => d.CarClassShortName === 'Pro');
    expect(classOf(100, 199)).toEqual([
      false,
      true,
      true,
      true,
      false,
      false,
      false,
      false,
    ]);
    expect(classOf(150, null)).toEqual([
      false,
      false,
      true,
      true,
      true,
      false,
      false,
      false,
    ]);
    expect(classOf(null, 7)).toEqual([
      false,
      false,
      false,
      false,
      false,
      true,
      false,
      false,
    ]);
    expect(classOf(199, 100)).toEqual(classOf(100, 199));
    expect(classOf(null, null).some(Boolean)).toBe(false);
  });

  it('tests only the car fields the sim reports', () => {
    const shortPattern = league({
      rules: [
        {
          id: 'n',
          conditions: [{ type: 'carName', pattern: '^.{0,3}$' }],
          classId: 'pro',
        },
        {
          id: 'c',
          conditions: [{ type: 'carClass', value: '^.{0,3}$' }],
          classId: 'am',
        },
      ],
    });
    const { session: out } = apply(
      [
        driver(0, { CarModel: undefined, CarClassShortName: 'Porsche Cup' }),
        driver(1, {
          CarModel: undefined,
          CarClassShortName: null as unknown as string,
        }),
        driver(2, { CarModel: 'Z4', CarClassShortName: 'Porsche Cup' }),
        driver(3, { CarModel: undefined, CarClassShortName: 'GT3' }),
      ],
      shortPattern
    );
    expect(out.DriverInfo.Drivers.map((d) => d.CarClassShortName)).toEqual([
      'Porsche Cup',
      null,
      'Pro',
      'Am',
    ]);
  });

  it('never matches an empty or invalid car pattern', () => {
    const result = apply(
      [driver(0)],
      league({
        rules: [
          {
            id: 'a',
            conditions: [{ type: 'carName', pattern: '' }],
            classId: 'pro',
          },
          {
            id: 'b',
            conditions: [{ type: 'carName', pattern: '(' }],
            classId: 'pro',
          },
        ],
      })
    );
    expect(result.plan).toBeNull();
  });

  it('hides ignored cars, keeps them for on-track views and renumbers results', () => {
    const drivers = [driver(0), driver(1), driver(2), driver(3)];
    const { session: out, plan } = apply(
      drivers,
      league({
        ignoreRules: [
          { id: 'i', conditions: [{ type: 'driver', value: '#11' }] },
        ],
      })
    );
    expect(out.DriverInfo.Drivers.map((d) => d.CarIdx)).toEqual([0, 2, 3]);
    expect(out.DriverInfo.LeagueHiddenDrivers?.map((d) => d.CarIdx)).toEqual([
      1,
    ]);
    const results = out.SessionInfo.Sessions[0].ResultsPositions ?? [];
    expect(results.map((r) => [r.CarIdx, r.Position, r.ClassPosition])).toEqual(
      [
        [0, 1, 0],
        [2, 2, 1],
        [3, 3, 2],
      ]
    );
    expect(
      out.SessionInfo.Sessions[0].ResultsFastestLap.map((r) => r.CarIdx)
    ).toEqual([0, 2, 3]);
    expect(out.QualifyResultsInfo?.Results?.map((r) => r.Position)).toEqual([
      1, 2, 3,
    ]);
    expect(plan?.hidden[1]).toBe(1);
    expect(plan?.hiddenCount).toBe(1);
  });

  it('names the real race leader when the league hides it', () => {
    const hideLeader = league({
      neverHideOwnCar: false,
      ignoreRules: [
        { id: 'i', conditions: [{ type: 'driver', value: 'Driver 0' }] },
      ],
    });
    const { session: out } = apply([driver(0), driver(1)], hideLeader);
    const entry = out.SessionInfo.Sessions[0];
    expect(entry.ResultsPositions?.[0]).toMatchObject({
      CarIdx: 1,
      Position: 1,
    });
    expect(entry.LeagueSimLeaderCarIdx).toBe(0);

    const { session: shown } = apply(
      [driver(0), driver(1)],
      league({
        rules: [
          {
            id: 'a',
            conditions: [{ type: 'driver', value: 'Driver 1' }],
            classId: 'pro',
          },
        ],
      })
    );
    expect(shown.SessionInfo.Sessions[0].LeagueSimLeaderCarIdx).toBeUndefined();
  });

  it('renumbers zero-based qualifying results from zero', () => {
    const drivers = [driver(0), driver(1), driver(2), driver(3)];
    const raw = session(drivers);
    raw.QualifyResultsInfo = {
      Results: [1, 0, 2, 3].map((carIdx, position) => ({
        CarIdx: carIdx,
        Position: position,
        ClassPosition: position,
      })),
    } as unknown as Session['QualifyResultsInfo'];
    const { session: out } = applyLeagueToSession(
      raw,
      compileLeague(
        league({
          ignoreRules: [
            { id: 'i', conditions: [{ type: 'driver', value: '#11' }] },
          ],
        })
      )
    );
    expect(
      out.QualifyResultsInfo?.Results?.map((r) => [r.CarIdx, r.Position])
    ).toEqual([
      [0, 0],
      [2, 1],
      [3, 2],
    ]);
  });

  it('matches all-digit driver and team names the session reads as numbers', () => {
    const { session: out } = apply(
      [driver(0), driver(1, { TeamName: 2024 as unknown as string })],
      league({
        rules: [
          {
            id: 'a',
            conditions: [{ type: 'driver', value: 'Team 2024 Racing' }],
            classId: 'am',
          },
          {
            id: 'b',
            conditions: [{ type: 'driver', value: 'Driver 1' }],
            classId: 'pro',
          },
        ],
      })
    );
    expect(out.DriverInfo.Drivers[1].CarClassShortName).toBe('Pro');
  });

  it('hides cars no rule classes when the fallback is ignore, but never the player', () => {
    const { session: out } = apply(
      [driver(0), driver(1), driver(2)],
      league({
        fallback: 'ignore',
        rules: [
          {
            id: 'a',
            conditions: [{ type: 'driver', value: 'Driver 2' }],
            classId: 'am',
          },
          {
            id: 'b',
            conditions: [{ type: 'driver', value: 'Driver 1' }],
            nickname: 'No class yet',
          },
        ],
      }),
      0
    );
    expect(out.DriverInfo.Drivers.map((d) => d.CarIdx)).toEqual([0, 2]);
    expect(out.DriverInfo.Drivers[0].CarClassShortName).toBe('GT3');
  });

  it('puts cars no rule classes in the fallback class, nickname rules included', () => {
    const { session: out } = apply(
      [driver(0), driver(1), driver(2)],
      league({
        fallback: 'class',
        fallbackClassId: 'am',
        rules: [
          {
            id: 'a',
            conditions: [{ type: 'driver', value: 'Driver 2' }],
            classId: 'pro',
          },
          {
            id: 'b',
            conditions: [{ type: 'driver', value: 'Driver 1' }],
            nickname: 'Nick',
          },
        ],
      })
    );
    expect(
      out.DriverInfo.Drivers.map((d) => [d.CarClassShortName, d.UserName])
    ).toEqual([
      ['Am', 'Driver 0'],
      ['Am', 'Nick'],
      ['Pro', 'Driver 2'],
    ]);
    expect(out.DriverInfo.Drivers[0].CarClassID).toBe(LEAGUE_CLASS_ID_BASE + 1);
    expect(out.DriverInfo.Drivers[0].SimCarClassShortName).toBe('GT3');
  });

  it('keeps the iRacing class when the fallback class is not chosen or gone', () => {
    for (const fallbackClassId of [undefined, 'deleted']) {
      const raw = session([driver(0)]);
      const result = applyLeagueToSession(
        raw,
        compileLeague(league({ fallback: 'class', fallbackClassId }))
      );
      expect(result.session).toBe(raw);
    }
  });

  it('gives a lone league class its color for single-class overlays', () => {
    const lone = apply(
      [driver(0), driver(1), driver(5, { CarIsPaceCar: 1, CarClassID: 11 })],
      league({ fallback: 'class', fallbackClassId: 'pro' })
    ).session;
    expect(lone.DriverInfo.LeagueSingleClassColor).toBe(0xff0000);

    const mixed = apply(
      [driver(0), driver(1)],
      league({
        rules: [
          {
            id: 'a',
            conditions: [{ type: 'driver', value: 'Driver 1' }],
            classId: 'pro',
          },
        ],
      })
    ).session;
    expect(mixed.DriverInfo.LeagueSingleClassColor).toBeUndefined();

    const simOnly = apply(
      [driver(0), driver(1)],
      league({
        ignoreRules: [
          { id: 'i', conditions: [{ type: 'driver', value: 'Driver 1' }] },
        ],
      })
    ).session;
    expect(simOnly.DriverInfo.LeagueSingleClassColor).toBeUndefined();
  });

  it('never matches rating rules on a driver without ratings, as in LMU', () => {
    const lowRated = league({
      neverHideOwnCar: false,
      ignoreRules: [
        {
          id: 'i',
          conditions: [{ type: 'iRating', op: 'lt', value: 1500 }],
        },
        {
          id: 's',
          conditions: [{ type: 'safetyRating', op: 'lt', value: 2 }],
        },
      ],
    });
    const { session: out } = apply(
      [
        driver(0, { IRating: 0, LicSubLevel: 0 }),
        driver(1, { IRating: 1200 }),
        driver(2, { IRating: 3000, LicSubLevel: 150 }),
        driver(3, { IRating: 0, LicSubLevel: 0 }),
      ],
      lowRated
    );
    expect(out.DriverInfo.Drivers.map((d) => d.CarIdx)).toEqual([0, 3]);
  });

  it('keeps unranked results unranked when re-ranking', () => {
    const raw = session([driver(0), driver(1), driver(2), driver(3)]);
    const results = raw.SessionInfo.Sessions[0];
    results.ResultsPositions = [
      { CarIdx: 0, Position: 1, ClassPosition: 0 },
      { CarIdx: 1, Position: 2, ClassPosition: 1 },
      { CarIdx: 2, Position: -1, ClassPosition: -1 },
      { CarIdx: 3, Position: -1, ClassPosition: -1 },
    ] as never;
    const { session: out } = applyLeagueToSession(
      raw,
      compileLeague(
        league({
          rules: [
            {
              id: 'a',
              conditions: [{ type: 'carClass', value: 'GT3' }],
              classId: 'pro',
            },
          ],
          ignoreRules: [
            { id: 'i', conditions: [{ type: 'driver', value: 'Driver 0' }] },
          ],
          neverHideOwnCar: false,
        })
      )
    );
    const rows = out.SessionInfo.Sessions[0].ResultsPositions ?? [];
    expect(rows.map((r) => [r.CarIdx, r.Position, r.ClassPosition])).toEqual([
      [2, -1, -1],
      [3, -1, -1],
      [1, 1, 0],
    ]);
  });

  it('hides your own car too when the league allows it', () => {
    const byRule = apply(
      [driver(0), driver(1)],
      league({
        neverHideOwnCar: false,
        ignoreRules: [
          { id: 'i', conditions: [{ type: 'driver', value: '#10' }] },
        ],
      }),
      0
    ).session;
    expect(byRule.DriverInfo.Drivers.map((d) => d.CarIdx)).toEqual([1]);
    expect(byRule.DriverInfo.LeagueHiddenDrivers?.map((d) => d.CarIdx)).toEqual(
      [0]
    );

    const byFallback = apply(
      [driver(0), driver(1)],
      league({
        neverHideOwnCar: false,
        fallback: 'ignore',
        rules: [
          {
            id: 'r',
            conditions: [{ type: 'driver', value: '#11' }],
            classId: 'pro',
          },
        ],
      }),
      0
    ).session;
    expect(byFallback.DriverInfo.Drivers.map((d) => d.CarIdx)).toEqual([1]);
  });

  it('never hides or reclasses the pace car or spectators', () => {
    const pace = driver(5, { CarIsPaceCar: 1 });
    const spectator = driver(6, { IsSpectator: 1 });
    const { session: out } = apply(
      [driver(0), pace, spectator],
      league({
        fallback: 'ignore',
        ignoreRules: [
          { id: 'i', conditions: [{ type: 'carName', pattern: '.' }] },
        ],
      }),
      0
    );
    expect(out.DriverInfo.Drivers.map((d) => d.CarIdx)).toEqual([0, 5, 6]);
  });

  it('numbers class positions by league class', () => {
    const { session: out } = apply(
      [driver(0), driver(1), driver(2), driver(3)],
      league({
        rules: [
          {
            id: 'a',
            conditions: [{ type: 'iRating', op: 'gt', value: 2200 }],
            classId: 'pro',
          },
          {
            id: 'b',
            conditions: [{ type: 'iRating', op: 'lt', value: 2200 }],
            classId: 'am',
          },
        ],
      })
    );
    const results = out.SessionInfo.Sessions[0].ResultsPositions ?? [];
    expect(results.map((r) => [r.CarIdx, r.Position, r.ClassPosition])).toEqual(
      [
        [0, 1, 0],
        [1, 2, 1],
        [2, 3, 0],
        [3, 4, 1],
      ]
    );
  });

  it('counts the league classes still shown as the number of car classes', () => {
    const withWeekend = (drivers: Driver[]) =>
      ({
        ...session(drivers),
        WeekendInfo: { NumCarClasses: 1, TrackID: 1 },
      }) as unknown as Session;
    const drivers = [
      driver(0),
      driver(1),
      driver(2),
      driver(5, { CarIsPaceCar: 1, CarClassID: 11 }),
    ];
    const split = league({
      rules: [
        {
          id: 'a',
          conditions: [{ type: 'iRating', op: 'gt', value: 2200 }],
          classId: 'pro',
        },
        {
          id: 'b',
          conditions: [{ type: 'iRating', op: 'lt', value: 2200 }],
          classId: 'am',
        },
      ],
    });
    const out = applyLeagueToSession(
      withWeekend(drivers),
      compileLeague(split)
    ).session;
    expect(out.WeekendInfo.NumCarClasses).toBe(2);
    expect(out.WeekendInfo.TrackID).toBe(1);

    const hideAm = applyLeagueToSession(
      withWeekend(drivers),
      compileLeague({
        ...split,
        neverHideOwnCar: false,
        ignoreRules: [
          {
            id: 'i',
            conditions: [{ type: 'iRating', op: 'lt', value: 2200 }],
          },
        ],
      })
    ).session;
    expect(hideAm.WeekendInfo.NumCarClasses).toBe(1);
  });
});

const frame = (classes: number[], positions: number[]) =>
  ({
    CarIdxClass: { value: classes },
    CarIdxPosition: { value: positions },
    CarIdxClassPosition: { value: positions.map(() => 99) },
  }) as unknown as Telemetry;

describe('LeagueFrameRewriter', () => {
  const plan = () =>
    apply(
      [driver(0), driver(1), driver(2), driver(3)],
      league({
        rules: [
          {
            id: 'a',
            conditions: [{ type: 'driver', value: '#13' }],
            classId: 'pro',
          },
        ],
        ignoreRules: [
          { id: 'i', conditions: [{ type: 'driver', value: '#11' }] },
        ],
      })
    ).plan;

  it('does nothing without a plan', () => {
    const rewriter = new LeagueFrameRewriter();
    const value = frame([77, 77], [1, 2]);
    const cell = value.CarIdxClass;
    rewriter.apply(value);
    expect(value.CarIdxClass).toBe(cell);
  });

  it('rewrites classes and renumbers positions without hidden cars', () => {
    const rewriter = new LeagueFrameRewriter();
    rewriter.setPlan(plan());
    const value = frame([77, 77, 77, 77], [2, 1, 3, 4]);
    rewriter.apply(value);
    expect(value.CarIdxClass.value).toEqual([77, -1, 77, LEAGUE_CLASS_ID_BASE]);
    expect(value.CarIdxPosition.value).toEqual([1, 0, 2, 3]);
    expect(value.CarIdxClassPosition.value).toEqual([1, 0, 2, 1]);
  });

  it('reuses its cells while the inputs do not change', () => {
    const rewriter = new LeagueFrameRewriter();
    rewriter.setPlan(plan());
    const first = frame([77, 77, 77, 77], [2, 1, 3, 4]);
    rewriter.apply(first);
    const second = frame([77, 77, 77, 77], [2, 1, 3, 4]);
    rewriter.apply(second);
    expect(second.CarIdxPosition).toBe(first.CarIdxPosition);
    expect(second.CarIdxClassPosition).toBe(first.CarIdxClassPosition);
    const third = frame([77, 77, 77, 77], [3, 1, 2, 4]);
    rewriter.apply(third);
    expect(third.CarIdxPosition).not.toBe(first.CarIdxPosition);
    expect(third.CarIdxClass).toBe(first.CarIdxClass);
    expect(third.CarIdxPosition.value).toEqual([2, 0, 1, 3]);
  });

  it("keeps the sim's own positions next to the renumbered ones", () => {
    const rewriter = new LeagueFrameRewriter();
    rewriter.setPlan(plan());
    const value = frame([77, 77, 77, 77], [2, 1, 3, 4]);
    const simPositions = value.CarIdxPosition;
    const simClassPositions = value.CarIdxClassPosition;
    rewriter.apply(value);
    expect(value.LeagueSimCarIdxPosition).toBe(simPositions);
    expect(value.LeagueSimCarIdxClassPosition).toBe(simClassPositions);
    expect(value.CarIdxPosition).not.toBe(simPositions);

    const rewritten = value.CarIdxPosition;
    rewriter.apply(value);
    expect(value.LeagueSimCarIdxPosition).toBe(simPositions);
    expect(value.CarIdxPosition).toBe(rewritten);
  });

  it('drops sim positions a reused frame carries once league mode is off', () => {
    const rewriter = new LeagueFrameRewriter();
    rewriter.setPlan(plan());
    const value = frame([77, 77, 77, 77], [2, 1, 3, 4]);
    rewriter.apply(value);
    expect(value.LeagueSimCarIdxPosition).toBeDefined();

    rewriter.setPlan(null);
    const next = { ...value, CarIdxPosition: { value: [1, 2, 3, 4] } };
    rewriter.apply(next);
    expect(next.LeagueSimCarIdxPosition).toBeUndefined();
    expect(next.LeagueSimCarIdxClassPosition).toBeUndefined();
  });

  it('leaves the source arrays untouched', () => {
    const rewriter = new LeagueFrameRewriter();
    rewriter.setPlan(plan());
    const classes = [77, 77, 77, 77];
    const positions = [2, 1, 3, 4];
    rewriter.apply(frame(classes, positions));
    expect(classes).toEqual([77, 77, 77, 77]);
    expect(positions).toEqual([2, 1, 3, 4]);
  });
});
