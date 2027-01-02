import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  deriveLmuShiftLightRpm,
  lmuGripRubber,
  mapLmuSession,
  resolveLmuCarId,
  resolveLmuTrackId,
} from './mapSession';
import { lmuTeamName } from './entryName';
import { fixture } from './rawSessionFixture';
import { lmuSessionUniqueId } from './sessionIdentity';
import { LMU_MANUFACTURERS } from '@irdashies/types';
import { LMU_CLASS_COLOURS } from '@irdashies/types';

describe('lmuGripRubber', () => {
  it("names LMU's Real Road levels and leaves an unknown level blank", () => {
    expect(lmuGripRubber(0)).toBe('green');
    expect(lmuGripRubber(1)).toBe('low');
    expect(lmuGripRubber(2)).toBe('medium');
    expect(lmuGripRubber(3)).toBe('heavy');
    expect(lmuGripRubber(4)).toBe('saturated');
    expect(lmuGripRubber(5)).toBe('');
    expect(lmuGripRubber(-1)).toBe('');
  });
});

describe('mapLmuSession', () => {
  it('maps weekend info', () => {
    const s = mapLmuSession(fixture());
    expect(s.WeekendInfo.TrackName).toBe('Spa Francorchamps');
    expect(s.WeekendInfo.TrackID).toBe(resolveLmuTrackId('Spa Francorchamps'));
    expect(s.WeekendInfo.TrackDisplayName).toBe('Spa Francorchamps');
    expect(s.WeekendInfo.TrackLength).toBe('7004 m');
    // Not the session type, which this used to assert: the type is not an
    // identifier, and publishing it here made every practice session alike.
    expect(s.WeekendInfo.SessionID).toBe(2);
    expect(s.WeekendInfo.SubSessionID).toBe(lmuSessionUniqueId(fixture()));
    expect(s.WeekendInfo.NumCarClasses).toBe(2);
    expect(s.WeekendInfo.NumCarTypes).toBe(3);
  });

  it('reports the fixed 60 kph pit speed limit', () => {
    // LMU hardcodes the pit and rolling-start limit to 60 km/h on every
    // circuit, so this is a constant rather than something to measure or look
    // up per track.
    expect(mapLmuSession(fixture()).WeekendInfo.TrackPitSpeedLimit).toBe(
      '60.00 kph'
    );
  });

  it('maps driver info with the player flagged', () => {
    const s = mapLmuSession(fixture());
    expect(s.DriverInfo.DriverCarIdx).toBe(1);
    expect(s.DriverInfo.Drivers).toHaveLength(3);
    const player = s.DriverInfo.Drivers[1];
    expect(player.CarIdx).toBe(1);
    expect(player.UserName).toBe('Driver B');
    expect(player.CarScreenName).toBe('Ferrari 296 GT3');
    expect(player.CarPath).toBe('ferrari_296_gt3');
    expect(player.CarID).toBe(10006);
    expect(s.DriverInfo.Drivers[0].CarID).toBe(10003);
    expect(player.CarClassShortName).toBe('LMGT3');
    expect(player.CarClassID).toBe(0);
    expect(s.DriverInfo.DriverCarRedLine).toBe(9000);
  });

  it('flags only AI-controlled cars as AI', () => {
    const raw = fixture();
    raw.drivers[0].control = 1;
    raw.drivers[1].control = 0;
    raw.drivers[2].control = 2;

    const drivers = mapLmuSession(raw).DriverInfo.Drivers;

    expect(drivers.map((d) => d.CarIsAIControlled)).toEqual([
      true,
      false,
      false,
    ]);
    expect(drivers.map((d) => d.CarIsAI)).toEqual([1, 0, 0]);
  });

  it('leaves AI state unknown when the addon does not report control', () => {
    const raw = fixture();
    const drivers = mapLmuSession(raw).DriverInfo.Drivers;
    const ownName = raw.drivers.find((d) => d.isPlayer)?.name;

    // Unknown for everyone the sim said nothing about...
    expect(
      drivers
        .filter((d) => d.UserName !== ownName)
        .every((d) => d.CarIsAIControlled === undefined)
    ).toBe(true);
    // ...but not for the player, who is known not to be an AI whatever
    // control says. That is the point of isLmuAiEntry: in the garage LMU
    // reports your own car as AI-controlled.
    expect(drivers.find((d) => d.UserName === ownName)?.CarIsAIControlled).toBe(
      false
    );
    expect(drivers.every((d) => d.CarIsAI === 0)).toBe(true);
  });

  it('derives LMU shift lights from the engine limit', () => {
    expect(deriveLmuShiftLightRpm(9000)).toEqual({
      redline: 9000,
      first: 8190,
      shift: 8550,
      last: 8730,
      blink: 8730,
    });
    expect(deriveLmuShiftLightRpm(0)).toEqual({
      redline: 8500,
      first: 7735,
      shift: 8075,
      last: 8245,
      blink: 8245,
    });

    // A car with no known shift point: the guess.
    const hypercar = fixture();
    const player = hypercar.drivers.find((d) => d.isPlayer);
    if (!player) throw new Error('fixture has no player');
    player.className = 'Hypercar';
    player.vehicleModel = 'Ferrari 499P';
    const driverInfo = mapLmuSession(hypercar).DriverInfo;
    expect(driverInfo.DriverCarSLFirstRPM).toBe(8190);
    expect(driverInfo.DriverCarSLShiftRPM).toBe(8550);
    expect(driverInfo.DriverCarSLLastRPM).toBe(8730);
    expect(driverInfo.DriverCarSLBlinkRPM).toBe(8730);
  });

  it("uses the player's car's known shift point", () => {
    expect(deriveLmuShiftLightRpm(9000, 7300)).toEqual({
      redline: 9000,
      // Keeps the 4%-of-limit lead on the shift point.
      first: 6940,
      shift: 7300,
      last: 8730,
      blink: 8730,
    });
    // Above the 97% mark, the later thresholds move up with it.
    expect(deriveLmuShiftLightRpm(9000, 8800)).toEqual({
      redline: 9000,
      first: 8190,
      shift: 8800,
      last: 8800,
      blink: 8800,
    });

    // Capped at the rev limit LMU reports.
    expect(deriveLmuShiftLightRpm(8600, 8800)).toMatchObject({
      redline: 8600,
      shift: 8600,
    });
    // Before LMU reports one, the placeholder rises to the shift point, so
    // the widget's RPM clamp cannot hold the cue below it.
    expect(deriveLmuShiftLightRpm(undefined, 8800)).toMatchObject({
      redline: 8800,
      shift: 8800,
    });

    // The fixture's player drives the Ferrari 296 GT3.
    const driverInfo = mapLmuSession(fixture()).DriverInfo;
    expect(driverInfo.DriverCarSLShiftRPM).toBe(7300);
  });

  it('names each car by its model, apart from the livery', () => {
    const drivers = mapLmuSession(fixture()).DriverInfo.Drivers;
    const player = drivers.find((d) => d.CarIdx === 1);
    expect(player?.CarModel).toBe('Ferrari 296 GT3');
  });

  it.each([
    ['Alpine A424', 'alpine'],
    ['Peugeot 9X8', 'peugeot'],
    ['Lexus RC F GT3', 'lexus'],
    ['Genesis GMR-001', 'genesis'],
    ['Duqueine M30-D08', 'duqueine'],
    ['Ginetta G61-LT-P3', 'ginetta'],
    ['ADESS AD03 Evo', 'adess'],
    ['Isotta Fraschini Tipo6', 'isottafraschini'],
    ['Glickenhaus 007 LMH', 'glickenhaus'],
    ['Vanwall Vandervell 680', 'vanwall'],
    ['Oreca 07 Gibson', 'oreca'],
    ['Hyper_Cadillac Hertz Team Jota 2025', 'hertzteamjota'],
    ['Hertz Team Jota', 'hertzteamjota'],
    ['JOTA 2024', 'hertzteamjota'],
  ])('resolves the LMU-only model %s to %s', (model, manufacturer) => {
    // These had no logo id at all until LMU got a manufacturer sheet of its
    // own: iRacing has none of these marques, so there was no cell to point
    // at and the badge column stayed empty for most of an LMU grid.
    const id = resolveLmuCarId(model);
    expect(id).not.toBe(0);
    expect(
      LMU_MANUFACTURERS.find((entry) => entry.id === id)?.manufacturer
    ).toBe(manufacturer);
  });

  it('still leaves a model it cannot place without a logo id', () => {
    expect(resolveLmuCarId('Unknown Prototype')).toBe(0);
  });

  it.each(['Ligier JS P320', 'Ligier JS P320 Nissan', 'Ligier JSP320'])(
    'resolves the LMP3 Ligier model %s',
    (model) => {
      expect(resolveLmuCarId(model)).toBe(10013);
    }
  );

  it('does not let LMP3 models collide with Hypercar or LMGT3 brands', () => {
    const lmp3 = ['Ligier JS P320', 'Duqueine M30-D08', 'ADESS AD03 Evo'].map(
      resolveLmuCarId
    );
    const others = [
      'Ferrari 499P',
      'Porsche 963',
      'Toyota GR010 Hybrid',
      'Cadillac V-Series.R',
      'BMW M Hybrid V8',
      'Aston Martin Valkyrie',
      'Ferrari 296 GT3',
      'Ford Mustang GT3',
      'Chevrolet Corvette Z06 GT3.R',
      'McLaren 720S GT3 Evo',
      'Lamborghini Huracan GT3 Evo2',
      'Mercedes-AMG GT3',
    ].map(resolveLmuCarId);

    expect(others).toEqual([
      10006, 10011, 10012, 10004, 10003, 10001, 10006, 10007, 10005, 10009,
      10008, 10010,
    ]);
    expect(lmp3.filter((id) => others.includes(id) && id !== 0)).toEqual([]);
  });

  it('gives the Camaro the Chevrolet badge and keeps the Corvette its own', () => {
    const manufacturerOf = (model: string) =>
      LMU_MANUFACTURERS.find((entry) => entry.id === resolveLmuCarId(model))
        ?.manufacturer;

    expect(manufacturerOf('Chevrolet Camaro ZL1')).toBe('chevrolet');
    expect(manufacturerOf('Chevrolet Corvette Z06 LMGT3.')).toBe('corvette');
  });

  it('builds qualifying results with per-class ranking', () => {
    // ClassPosition is zero-based and Position is one-based, which is the
    // contract iRacing's own results carry -- its recorded sessions show
    // ClassPosition [0, 1, 0, ...] against Position [1, 2, 3, ...]. The
    // standings add one when they read it, so publishing a one-based
    // ClassPosition here started every class at 2.
    const s = mapLmuSession(fixture());
    const qualy = s.QualifyResultsInfo?.Results ?? [];
    expect(qualy.map((r) => [r.CarIdx, r.Position, r.ClassPosition])).toEqual([
      [1, 1, 0],
      [0, 2, 1],
    ]);
  });

  it('skips drivers without a qualification time', () => {
    const s = mapLmuSession(fixture());
    expect(
      (s.QualifyResultsInfo?.Results ?? []).some((r) => r.CarIdx === 3)
    ).toBe(false);
  });

  it('shapes the session info list', () => {
    const s = mapLmuSession(fixture());
    expect(s.SessionInfo.Sessions).toHaveLength(1);
    expect(s.SessionInfo.Sessions[0].SessionLaps).toBe('12');
    expect(s.SessionInfo.Sessions[0].QualifyPositions).toHaveLength(2);
    expect(s.SplitTimeInfo.Sectors).toEqual([
      { SectorNum: 0, SectorStartPct: 0 },
      { SectorNum: 1, SectorStartPct: 1 / 3 },
      { SectorNum: 2, SectorStartPct: 2 / 3 },
    ]);
  });

  it('uses learned sector boundaries when they are known', () => {
    const s = mapLmuSession(
      fixture(),
      null,
      undefined,
      undefined,
      undefined,
      [0.389, 0.791]
    );
    expect(s.SplitTimeInfo.Sectors).toEqual([
      { SectorNum: 0, SectorStartPct: 0 },
      { SectorNum: 1, SectorStartPct: 0.389 },
      { SectorNum: 2, SectorStartPct: 0.791 },
    ]);
  });

  it('gives each LMU track a stable simulator-specific id', () => {
    expect(resolveLmuTrackId('Imola')).toBe(resolveLmuTrackId(' imola '));
    expect(resolveLmuTrackId('Imola')).not.toBe(resolveLmuTrackId('Lusail'));
    expect(resolveLmuTrackId('Imola')).toBeGreaterThanOrEqual(1_000_000);
  });

  it('includes a recorded LMU track map when available', () => {
    const trackMap = {
      active: {
        inside: 'M0,0 L1,1 Z',
        outside: 'M0,0 L1,1 Z',
        trackPathPoints: [
          { x: 0, y: 0 },
          { x: 1, y: 1 },
        ],
        totalLength: 1,
      },
      startFinish: {
        line: 'M0,-1 L0,1',
        point: { x: 0, y: 0, length: 0 },
        direction: 'anticlockwise' as const,
      },
    };

    expect(mapLmuSession(fixture(), trackMap).LmuTrackMap).toEqual(trackMap);
  });

  it.each([
    [0, 'Offline Testing'],
    [1, 'Practice'],
    [4, 'Practice'],
    [5, 'Open Qualify'],
    [8, 'Open Qualify'],
    [9, 'Practice'],
    [10, 'Race'],
    [13, 'Race'],
  ])('maps LMU session %i to %s', (session, expected) => {
    const s = mapLmuSession({ ...fixture(), session });
    expect(s.SessionInfo.Sessions[0].SessionType).toBe(expected);
  });

  it.each([
    [5, true, 'Private Qualify'],
    [8, true, 'Private Qualify'],
    [5, false, 'Open Qualify'],
    [5, undefined, 'Open Qualify'],
    // The setting keeps its value through the rest of the event.
    [1, true, 'Practice'],
    [10, true, 'Race'],
  ])(
    'names session %i with private qualifying %s %s',
    (session, privateQualifying, expected) => {
      const s = mapLmuSession({ ...fixture(), session }, null, {
        privateQualifying,
      });
      expect(s.SessionInfo.Sessions[0].SessionType).toBe(expected);
      expect(s.SessionInfo.Sessions[0].SessionName).toBe(expected);
    }
  );
});

describe('mapLmuSession absent lap times', () => {
  it('reports a driver with no lap as absent, not as zero', () => {
    // These results are the fallback createStandings uses whenever the
    // telemetry frame has no time for a car, so a zero here reaches
    // formatTime and renders "0:00.000" -- which is what kept showing in the
    // standings even after the telemetry frame was normalised.
    const raw = fixture();
    raw.drivers[0].bestLapTime = 0;
    raw.drivers[0].lastLapTime = 0;
    raw.drivers[1].bestLapTime = -1;
    raw.drivers[1].lastLapTime = -1;

    const s = mapLmuSession(raw);
    const quali = s.SessionInfo?.Sessions?.[0]?.QualifyPositions ?? [];
    const byCar = new Map(quali.map((q) => [q.CarIdx, q]));

    expect(byCar.get(0)?.FastestTime).toBe(-1);
    expect(byCar.get(1)?.FastestTime).toBe(-1);
  });

  it('leaves a real lap time alone', () => {
    const s = mapLmuSession(fixture());
    const quali = s.SessionInfo?.Sessions?.[0]?.QualifyPositions ?? [];
    const byCar = new Map(quali.map((q) => [q.CarIdx, q]));

    expect(byCar.get(0)?.FastestTime).toBe(134.5);
  });
});

describe('mapLmuSession car classes', () => {
  const driverClass = (s: ReturnType<typeof mapLmuSession>, idx: number) =>
    s.DriverInfo?.Drivers?.[idx];

  it('gives each class the series livery for it', () => {
    // LMU reports no class colour, so these come from LMU_CLASS_COLOURS rather
    // than the rank-ordered fallback palette.
    const raw = fixture();
    raw.drivers[0].className = 'Hypercar';
    raw.drivers[1].className = 'LMP2';
    raw.drivers[2].className = 'LMGTE';

    const s = mapLmuSession(raw);

    const colours = [0, 1, 2].map((i) => driverClass(s, i)?.CarClassColor);
    expect(new Set(colours).size).toBe(3);
    expect(colours[0]).toBe(LMU_CLASS_COLOURS.Hypercar);
    expect(colours[1]).toBe(LMU_CLASS_COLOURS.LMP2);
    expect(colours[2]).toBe(LMU_CLASS_COLOURS.LMGTE);
  });

  it('resolves a championship-qualified class name to its class', () => {
    // LMU reports "LMP2_ELMS", not "LMP2". Left unmatched it took no rank and
    // no colour, which is why LMP2 cars showed none under their number while
    // LMP3 -- reported unqualified -- did.
    const raw = fixture();
    raw.drivers[0].className = 'LMP2_ELMS';
    raw.drivers[1].className = 'GT3';
    raw.drivers[2].className = 'GTE';

    const s = mapLmuSession(raw);

    expect(driverClass(s, 0)?.CarClassShortName).toBe('LMP2');
    expect(driverClass(s, 0)?.CarClassColor).toBe(LMU_CLASS_COLOURS.LMP2);
    expect(driverClass(s, 1)?.CarClassShortName).toBe('LMGT3');
    expect(driverClass(s, 1)?.CarClassColor).toBe(LMU_CLASS_COLOURS.LMGT3);
    expect(driverClass(s, 2)?.CarClassShortName).toBe('LMGTE');
    expect(driverClass(s, 2)?.CarClassColor).toBe(LMU_CLASS_COLOURS.LMGTE);
  });

  it('resolves an abbreviated class name to its class', () => {
    // LMU reports "Hyper", not "Hypercar" -- the opposite direction to the
    // championship-qualified names, and it left Hypercar with no colour too.
    const raw = fixture();
    raw.drivers[0].className = 'Hyper';

    const s = mapLmuSession(raw);

    expect(driverClass(s, 0)?.CarClassShortName).toBe('Hypercar');
    expect(driverClass(s, 0)?.CarClassColor).toBe(LMU_CLASS_COLOURS.Hypercar);
  });

  it('refuses an abbreviation that names more than one class', () => {
    // "LMGT" prefixes both LMGT3 and LMGTE. Guessing between them would put
    // cars in the wrong class; no match is the honest answer.
    const raw = fixture();
    raw.drivers[0].className = 'LMGT';

    const s = mapLmuSession(raw);

    expect(driverClass(s, 0)?.CarClassShortName).toBe('LMGT');
    expect(driverClass(s, 0)?.CarClassColor).toBe(0);
  });

  it('shows the Innovative class as IC in its own colour', () => {
    const raw = fixture();
    raw.drivers[0].className = 'Innovative';
    raw.drivers[1].className = 'IC';

    const s = mapLmuSession(raw);

    for (const idx of [0, 1]) {
      expect(driverClass(s, idx)?.CarClassShortName).toBe('IC');
      expect(driverClass(s, idx)?.CarClassColor).toBe(
        LMU_CLASS_COLOURS.Innovative
      );
    }
  });

  it('ranks the Innovative class between LMP3 and LMGT3', () => {
    const raw = fixture();
    raw.drivers[0].className = 'LMP3';
    raw.drivers[1].className = 'Innovative';
    raw.drivers[2].className = 'GT3';

    const s = mapLmuSession(raw);
    const speeds = [0, 1, 2].map(
      (i) => driverClass(s, i)?.CarClassRelSpeed ?? 0
    );

    expect(speeds[0]).toBeGreaterThan(speeds[1]);
    expect(speeds[1]).toBeGreaterThan(speeds[2]);
  });

  it('keeps an unknown class name rather than dropping it', () => {
    const raw = fixture();
    raw.drivers[0].className = 'Garage56';

    const s = mapLmuSession(raw);

    expect(driverClass(s, 0)?.CarClassShortName).toBe('Garage56');
    expect(driverClass(s, 0)?.CarClassColor).toBe(0);
  });

  it('orders relative speed so the faster class compares greater', () => {
    // FasterCarsFromBehind compares these directly; with every class at 0 it
    // could never fire.
    const raw = fixture();
    raw.drivers[0].className = 'Hypercar';
    raw.drivers[1].className = 'LMP2';
    raw.drivers[2].className = 'LMGTE';

    const s = mapLmuSession(raw);
    const speeds = [0, 1, 2].map(
      (i) => driverClass(s, i)?.CarClassRelSpeed ?? 0
    );

    expect(speeds[0]).toBeGreaterThan(speeds[1]);
    expect(speeds[1]).toBeGreaterThan(speeds[2]);
  });

  it('accepts a class name written with or without its LM prefix', () => {
    // The same class is written both ways; only the prefix is optional.
    const withPrefix = fixture();
    withPrefix.drivers[0].className = 'LMGT3';
    const without = fixture();
    without.drivers[0].className = 'GT3';

    expect(driverClass(mapLmuSession(withPrefix), 0)?.CarClassColor).toBe(
      driverClass(mapLmuSession(without), 0)?.CarClassColor
    );
  });

  it('ignores spacing and case', () => {
    const raw = fixture();
    raw.drivers[0].className = 'lm gt3';

    const spaced = driverClass(mapLmuSession(raw), 0)?.CarClassColor;

    const plain = fixture();
    plain.drivers[0].className = 'LMGT3';
    expect(spaced).toBe(driverClass(mapLmuSession(plain), 0)?.CarClassColor);
  });

  it('gives an unknown class no colour rather than another class colour', () => {
    // Borrowing a colour would claim two classes share a speed tier.
    const raw = fixture();
    raw.drivers[0].className = 'Something Else';

    const s = mapLmuSession(raw);

    expect(driverClass(s, 0)?.CarClassColor).toBe(0);
    expect(driverClass(s, 0)?.CarClassRelSpeed).toBe(0);
  });
});

describe('mapLmuSession REST session values', () => {
  it('omits LmuRest when nothing was polled', () => {
    expect(mapLmuSession(fixture()).LmuRest).toBeUndefined();
  });

  it('omits LmuRest when the API answered with nothing usable', () => {
    // Absent means "not polled"; an empty object would claim the API answered
    // and reported nothing, which is a different thing.
    expect(mapLmuSession(fixture(), null, {}).LmuRest).toBeUndefined();
  });

  it('carries the session values it is given', () => {
    const s = mapLmuSession(fixture(), null, {
      timeScale: 6,
      privateQualifying: true,
      maxVirtualEnergy: 100,
    });

    expect(s.LmuRest).toEqual({
      timeScale: 6,
      privateQualifying: true,
      maxVirtualEnergy: 100,
    });
  });

  it('coexists with a track map, the other out-of-band source', () => {
    const trackMap = {
      active: {
        inside: '',
        outside: '',
        trackPathPoints: [{ x: 0, y: 0 }],
        totalLength: 1,
      },
      startFinish: {
        line: '',
        point: { x: 0, y: 0, length: 0 },
        direction: 'anticlockwise' as const,
      },
    };

    const s = mapLmuSession(fixture(), trackMap, { timeScale: 2 });

    expect(s.LmuTrackMap).toEqual(trackMap);
    expect(s.LmuRest?.timeScale).toBe(2);
  });
});

describe('mapLmuSession driver nationality', () => {
  const nameOf = (raw: ReturnType<typeof fixture>) => raw.drivers[0].name;

  it('leaves LmuRating unset when nothing was polled', () => {
    const s = mapLmuSession(fixture());
    expect(s.DriverInfo.Drivers.every((d) => d.LmuRating === undefined)).toBe(
      true
    );
  });

  it('attaches the country to the matching driver', () => {
    const raw = fixture();
    const s = mapLmuSession(raw, null, {
      nationalities: { [nameOf(raw)]: 'FR' },
    });

    const driver = s.DriverInfo.Drivers.find((d) => d.UserName === nameOf(raw));
    expect(driver?.LmuRating?.countryCode).toBe('FR');
  });

  it('attaches a badge on its own, with no country and no rating', () => {
    const raw = fixture();
    const s = mapLmuSession(raw, null, {
      badges: { [nameOf(raw)]: 'sr-saint' },
    });

    const driver = s.DriverInfo.Drivers.find((d) => d.UserName === nameOf(raw));
    expect(driver?.LmuRating).toEqual({ badge: 'sr-saint' });
  });

  it('gives the sim badge precedence over the rating service one', () => {
    const raw = fixture();
    const s = mapLmuSession(
      raw,
      null,
      { badges: { [nameOf(raw)]: 'sr-saint' } },
      () => ({ badge: 'from-service' })
    );

    const driver = s.DriverInfo.Drivers.find((d) => d.UserName === nameOf(raw));
    expect(driver?.LmuRating?.badge).toBe('sr-saint');
    expect(driver?.LmuRating?.countryCode).toBeUndefined();
  });

  it('shows nobody offline a badge the last online grid was given', () => {
    const raw = { ...fixture(), gameMode: 0 };
    const badges = Object.fromEntries(
      raw.drivers.map((d) => [d.name, 'sr-saint'])
    );
    const s = mapLmuSession(raw, null, { badges });

    expect(s.DriverInfo.Drivers.every((d) => d.LmuRating === undefined)).toBe(
      true
    );
  });

  it('shows no badge when the name fits several drivers', () => {
    const raw = fixture();
    const name = nameOf(raw);
    const s = mapLmuSession(raw, null, {
      badges: {
        [name.toUpperCase()]: 'sr-saint',
        [name.toLowerCase()]: 'sr-clean',
      },
    });

    const driver = s.DriverInfo.Drivers.find((d) => d.UserName === name);
    expect(driver?.LmuRating).toBeUndefined();
  });

  it('matches nationality when the teams payload differs only by case', () => {
    const raw = fixture();
    const name = nameOf(raw);
    const s = mapLmuSession(raw, null, {
      nationalities: { [name.toUpperCase()]: 'DE' },
    });

    const driver = s.DriverInfo.Drivers.find((d) => d.UserName === name);
    expect(driver?.LmuRating?.countryCode).toBe('DE');
  });

  describe('when LMU gives a driver none', () => {
    const saved = vi.fn(() => 'IT');
    const countries = (
      raw: ReturnType<typeof fixture>,
      nationalities?: Record<string, string>
    ) =>
      mapLmuSession(
        raw,
        null,
        { nationalities },
        undefined,
        undefined,
        undefined,
        saved,
        'US'
      ).DriverInfo.Drivers.map((d) => d.LmuRating?.countryCode);
    /** The first driver as given, and an AI for each of the others. */
    const grid = (gameMode: number, control: number, isPlayer: boolean) => {
      const raw = fixture();
      return {
        ...raw,
        gameMode,
        playerHasVehicle: false,
        drivers: raw.drivers.map((d, i) =>
          i === 0
            ? { ...d, control, isPlayer }
            : { ...d, control: 1, isPlayer: false }
        ),
      };
    };
    const noFlags = fixture()
      .drivers.slice(1)
      .map(() => undefined);

    beforeEach(() => saved.mockClear());

    it('shows the saved one online, but not for an AI', () => {
      expect(countries(grid(2, 2, false), {})).toEqual(['IT', ...noFlags]);
      expect(countries(grid(2, 1, false))[0]).toBeUndefined();
    });

    it('shows the player the saved one online, even with the AI in their car', () => {
      expect(countries(grid(2, 1, true))).toEqual(['IT', ...noFlags]);
    });

    it('shows what LMU gives now instead', () => {
      const raw = grid(2, 2, false);
      expect(countries(raw, { [nameOf(raw)]: 'FR' })[0]).toBe('FR');
    });

    it('shows none when the name fits several drivers, not the saved one', () => {
      const raw = grid(2, 2, false);
      const name = nameOf(raw);
      const ambiguous = {
        [name.toUpperCase()]: 'DE',
        [name.toLowerCase()]: 'FR',
      };
      expect(Object.keys(ambiguous)).toHaveLength(2);
      expect(ambiguous).not.toHaveProperty([name]);
      expect(countries(raw, ambiguous)[0]).toBeUndefined();
    });

    it('shows only the player one offline, from LMU and not the saved one', () => {
      expect(countries(grid(0, 0, true))).toEqual(['US', ...noFlags]);
      expect(countries(grid(0, 1, true))).toEqual(['US', ...noFlags]);
      expect(countries(grid(0, 2, false))[0]).toBeUndefined();
      expect(saved).not.toHaveBeenCalled();
    });

    it('shows nobody offline what the last online grid was given', () => {
      const raw = grid(0, 0, true);
      const online = Object.fromEntries(raw.drivers.map((d) => [d.name, 'FR']));
      expect(countries(raw, online)).toEqual(['US', ...noFlags]);
    });
  });

  it('prefers an exact name over a case-folded one', () => {
    const raw = fixture();
    const name = nameOf(raw);
    const s = mapLmuSession(raw, null, {
      nationalities: { [name.toUpperCase()]: 'DE', [name]: 'FR' },
    });

    const driver = s.DriverInfo.Drivers.find((d) => d.UserName === name);
    expect(driver?.LmuRating?.countryCode).toBe('FR');
  });

  it('skips the case-folded fallback when it is ambiguous', () => {
    const raw = fixture();
    const name = nameOf(raw);
    expect(new Set([name, name.toUpperCase(), name.toLowerCase()]).size).toBe(
      3
    );
    const s = mapLmuSession(raw, null, {
      nationalities: {
        [name.toUpperCase()]: 'DE',
        [name.toLowerCase()]: 'IT',
      },
    });

    const driver = s.DriverInfo.Drivers.find((d) => d.UserName === name);
    expect(driver?.LmuRating?.countryCode).toBeUndefined();
  });

  it('leaves drivers the teams payload does not name alone', () => {
    const raw = fixture();
    const s = mapLmuSession(raw, null, {
      nationalities: { 'Somebody Else': 'IT' },
    });

    const driver = s.DriverInfo.Drivers.find((d) => d.UserName === nameOf(raw));
    expect(driver?.LmuRating).toBeUndefined();
  });

  it('takes the team from the entry name, not the driver', () => {
    // It was the driver's own name. Invisible, because LMU reports no team
    // racing and the column is gated on WeekendInfo.TeamRacing -- but wrong.
    const raw = fixture();
    const s = mapLmuSession(raw);

    const driver = s.DriverInfo.Drivers.find((d) => d.UserName === nameOf(raw));
    expect(driver?.TeamName).toBe('Team WRT 2026');
    expect(driver?.TeamName).not.toBe(nameOf(raw));
  });

  it('leaves the team empty for an entry named after its car', () => {
    const raw = fixture();
    const carNamed = raw.drivers.find((d) => !d.vehicleName.includes('#'));
    if (!carNamed) throw new Error('fixture needs an entry with no number');
    const s = mapLmuSession(raw);

    const driver = s.DriverInfo.Drivers.find(
      (d) => d.UserName === carNamed.name
    );
    expect(driver?.TeamName).toBe('');
  });

  it('takes the car number from the entry name, not the slot', () => {
    // The fixture's first entry is "Team WRT 2026 #32:WEC" at slot id 0, so
    // the old slot-index default produced "1" for car 32. Join order decided
    // every number on the grid.
    const raw = fixture();
    const s = mapLmuSession(raw);

    const driver = s.DriverInfo.Drivers.find((d) => d.UserName === nameOf(raw));
    expect(driver?.CarNumber).toBe('32');
    expect(driver?.CarNumberRaw).toBe(32);
  });

  it('prefers the number the session assigns over the entry-name number', () => {
    // Online races assign 1..N by slot; the entry name still carries the
    // livery number (#32 here). The game shows the assigned number.
    const raw = fixture();
    const s = mapLmuSession(raw, null, {
      carNumbers: { [raw.drivers[0].id]: '1' },
    });

    const driver = s.DriverInfo.Drivers.find(
      (d) => d.CarIdx === raw.drivers[0].id
    );
    expect(driver?.CarNumber).toBe('1');
    expect(driver?.CarNumberRaw).toBe(1);
  });

  it('falls back to the slot for an entry with no number in its name', () => {
    // Real recordings carry these: an AI entry named after its car alone.
    const raw = fixture();
    const slotless = raw.drivers.find((d) => !d.vehicleName.includes('#'));
    if (!slotless) throw new Error('fixture needs an entry with no number');
    const s = mapLmuSession(raw);

    const driver = s.DriverInfo.Drivers.find(
      (d) => d.UserName === slotless.name
    );
    expect(driver?.CarNumber).toBe(String(slotless.id + 1));
  });

  it('attaches a looked-up rating to the matching driver', () => {
    // The ranks path through the mapper, which nothing covered: every other
    // test here passes nationalities only, so a break between ratingFor and
    // LmuRating would have shown as standings with flags and no badges.
    const raw = fixture();
    const s = mapLmuSession(raw, null, undefined, (name) =>
      name === nameOf(raw)
        ? {
            driverRank: 'Bronze',
            driverTier: 3,
            safetyRank: 'Silver',
            safetyTier: 2,
            badge: 'sr-saint',
          }
        : undefined
    );

    const driver = s.DriverInfo.Drivers.find((d) => d.UserName === nameOf(raw));
    expect(driver?.LmuRating?.driverRank).toBe('Bronze');
    expect(driver?.LmuRating?.driverTier).toBe(3);
    expect(driver?.LmuRating?.safetyRank).toBe('Silver');
    expect(driver?.LmuRating?.safetyTier).toBe(2);
    expect(driver?.LmuRating?.badge).toBe('sr-saint');
  });

  it('prefers the team name the standings endpoint states', () => {
    // The entry name carries the season, so parsing its prefix names the
    // team "Proton Competition 2026". fullTeamName is the team.
    const raw = fixture();
    const entry = {
      ...raw.drivers[0],
      vehicleName: 'Proton Competition 2026 #77:LM',
    };
    const withEntry = { ...raw, drivers: [entry, ...raw.drivers.slice(1)] };

    const s = mapLmuSession(withEntry, null, {
      teamNames: { [entry.id]: 'Proton Competition' },
    });

    const driver = s.DriverInfo.Drivers.find((d) => d.UserName === entry.name);
    expect(driver?.TeamName).toBe('Proton Competition');
  });

  it('parses the entry name when the standings have not answered', () => {
    // Single player, a tape replay, or the first seconds of a session. The
    // season suffix comes with it, which is the known cost of the fallback.
    const raw = fixture();
    const entry = {
      ...raw.drivers[0],
      vehicleName: 'Proton Competition 2026 #77:LM',
    };
    const withEntry = { ...raw, drivers: [entry, ...raw.drivers.slice(1)] };

    const s = mapLmuSession(withEntry, null, undefined);

    const driver = s.DriverInfo.Drivers.find((d) => d.UserName === entry.name);
    expect(driver?.TeamName).toBe('Proton Competition 2026');
  });

  it('falls back per car, not for the whole grid', () => {
    // A mid-session joiner is in scoring before the standings mention them.
    const raw = fixture();
    const known = raw.drivers[0];
    const joiner = raw.drivers[1];

    const s = mapLmuSession(raw, null, {
      teamNames: { [known.id]: 'Proton Competition' },
    });

    const drivers = s.DriverInfo.Drivers;
    expect(drivers.find((d) => d.UserName === known.name)?.TeamName).toBe(
      'Proton Competition'
    );
    expect(drivers.find((d) => d.UserName === joiner.name)?.TeamName).toBe(
      lmuTeamName(joiner.vehicleName) ?? ''
    );
  });

  it('keeps the rank of a player sitting in the garage', () => {
    // LMU holds your car under AI control until you take it, so your own
    // entry reads control 1 in the garage. That withheld your own rank while
    // ranking everyone else, until you jumped in.
    const raw = fixture();
    const own = { ...raw.drivers[0], control: 1, isPlayer: true };
    const inGarage = { ...raw, drivers: [own, ...raw.drivers.slice(1)] };

    const s = mapLmuSession(inGarage, null, undefined, () => ({
      driverRank: 'Gold',
      badge: 'sr-saint',
    }));

    const driver = s.DriverInfo.Drivers.find((d) => d.UserName === own.name);
    expect(driver?.LmuRating?.driverRank).toBe('Gold');
    expect(driver?.CarIsAIControlled).toBe(false);
    expect(driver?.CarIsAI).toBe(0);
  });

  it('knows its own entry from the telemetry block alone', () => {
    // The second signal. If the entry's own flag were not set in the garage,
    // the slot the telemetry block names still identifies the car.
    const raw = fixture();
    const own = { ...raw.drivers[0], control: 1, isPlayer: false };
    const inGarage = {
      ...raw,
      drivers: [own, ...raw.drivers.slice(1)],
      playerHasVehicle: true,
      playerVehicleIdx: own.id,
    };

    const s = mapLmuSession(inGarage, null, undefined, () => ({
      driverRank: 'Gold',
    }));

    expect(
      s.DriverInfo.Drivers.find((d) => d.UserName === own.name)?.LmuRating
        ?.driverRank
    ).toBe('Gold');
  });

  it('withholds a rating from an AI entry', () => {
    // The service is asked by name, the sim names its AI after real drivers,
    // and nothing in that chain can tell the two apart. The bridge already
    // keeps AI names out of the lookup; this covers the other way in -- an
    // answer already cached for a human of the same name, which reaches the
    // mapper without any lookup at all.
    const raw = fixture();
    const ai = { ...raw.drivers[0], control: 1 };
    const withAi = { ...raw, drivers: [ai, ...raw.drivers.slice(1)] };

    const s = mapLmuSession(withAi, null, undefined, () => ({
      driverRank: 'Platinum',
      badge: 'sr-saint',
    }));

    const driver = s.DriverInfo.Drivers.find((d) => d.UserName === ai.name);
    expect(driver?.LmuRating?.driverRank).toBeUndefined();
    expect(driver?.LmuRating?.badge).toBeUndefined();
  });

  it('still gives an AI entry the country the sim itself reports', () => {
    // The country is first-party -- the sim's own statement about the entry --
    // while the rank comes from a service that cannot tell an AI from the
    // person it is named after. Only the second is withheld.
    const raw = fixture();
    const ai = { ...raw.drivers[0], control: 1 };
    const withAi = { ...raw, drivers: [ai, ...raw.drivers.slice(1)] };

    const s = mapLmuSession(
      withAi,
      null,
      { nationalities: { [ai.name]: 'FR' } },
      () => ({ driverRank: 'Platinum' })
    );

    const driver = s.DriverInfo.Drivers.find((d) => d.UserName === ai.name);
    expect(driver?.LmuRating?.countryCode).toBe('FR');
    expect(driver?.LmuRating?.driverRank).toBeUndefined();
  });

  it('keeps the rating of an entry whose control the sim did not report', () => {
    // `control === 1` only. The fixture reports no control for these, and a
    // human must not lose their rank to a missing field.
    const raw = fixture();
    expect(raw.drivers[0].control).toBeUndefined();

    const s = mapLmuSession(raw, null, undefined, () => ({
      driverRank: 'Gold',
    }));

    const driver = s.DriverInfo.Drivers.find((d) => d.UserName === nameOf(raw));
    expect(driver?.LmuRating?.driverRank).toBe('Gold');
  });

  it('keeps the rating of a remote human', () => {
    const raw = fixture();
    const human = { ...raw.drivers[0], control: 2 };
    const withHuman = { ...raw, drivers: [human, ...raw.drivers.slice(1)] };

    const s = mapLmuSession(withHuman, null, undefined, () => ({
      driverRank: 'Gold',
    }));

    const driver = s.DriverInfo.Drivers.find((d) => d.UserName === human.name);
    expect(driver?.LmuRating?.driverRank).toBe('Gold');
  });

  it('asks for the rating by the name the sim reports', () => {
    // Including any '#1234' discriminator: that is what the service keys by.
    const raw = fixture();
    const asked: string[] = [];
    mapLmuSession(raw, null, undefined, (name) => {
      asked.push(name);
      return undefined;
    });

    expect(asked).toContain(nameOf(raw));
  });

  it('carries a rank and a country from their separate sources', () => {
    // Two different lookups, joined on the same name: the sim's own teams
    // endpoint for the country, the rating service for the ranks.
    const raw = fixture();
    const s = mapLmuSession(
      raw,
      null,
      { nationalities: { [nameOf(raw)]: 'FR' } },
      () => ({ driverRank: 'Gold', driverTier: 1 })
    );

    const driver = s.DriverInfo.Drivers.find((d) => d.UserName === nameOf(raw));
    expect(driver?.LmuRating?.driverRank).toBe('Gold');
    expect(driver?.LmuRating?.countryCode).toBe('FR');
  });

  it('leaves the iRacing flair id at zero', () => {
    // The flag comes from LmuRating.countryCode. A non-zero FlairID here
    // would point the iRacing lookup table at an unrelated country.
    const raw = fixture();
    const s = mapLmuSession(raw, null, {
      nationalities: { [nameOf(raw)]: 'FR' },
    });
    expect(s.DriverInfo.Drivers[0].FlairID).toBe(0);
  });
});

describe('mapLmuSession fuel capacity', () => {
  const asClass = (className: string) => {
    const raw = { ...fixture(), fuelCapacity: 100 };
    raw.drivers = raw.drivers.map((d) =>
      d.isPlayer ? { ...d, className } : d
    );
    return raw;
  };

  const capacityOf = (
    className: string,
    rest?: { maxFuel?: number; fuelRatio?: number; fuelLevelMax?: number }
  ) =>
    mapLmuSession(asClass(className), null, rest).DriverInfo
      .DriverCarFuelMaxLtr;

  it('takes the tank the pit screen states', () => {
    expect(capacityOf('GT3', { maxFuel: 120 })).toBe(120);
  });

  it('takes the same tank whatever the class', () => {
    // This replaced a per-class table. Every class reads the tank the same
    // way now, so a class that was never in the table is no longer a special
    // case waiting to be discovered.
    for (const className of ['Hyper', 'GT3', 'GTE', 'LMP2_ELMS', 'LMP3']) {
      expect(capacityOf(className, { maxFuel: 120 })).toBe(120);
    }
  });

  it('never reads the fuel ratio as a tank size', () => {
    // The bug this replaced. fuelRatio is the garage slider's current
    // position, which the driver sets -- a GT3 reading 1.03 against a 120 L
    // tank gave 103 L. It equals the tank only when the slider sits at its
    // maximum, which is why the old rule looked verified.
    expect(capacityOf('GT3', { fuelRatio: 1.03 })).toBe(100);
    expect(capacityOf('Hyper', { fuelRatio: 0.83 })).toBe(100);
    expect(capacityOf('GT3', { maxFuel: 120, fuelRatio: 1.03 })).toBe(120);
  });

  it('falls back to the slider bound when the tank is not served', () => {
    // The top step of the ratio slider is the tank in litres, because at that
    // step a full energy load fills the tank exactly.
    expect(capacityOf('GT3', { fuelLevelMax: 120 })).toBe(120);
    expect(capacityOf('GTE', { fuelLevelMax: 120 })).toBe(120);
  });

  it('prefers the stated tank over the slider bound', () => {
    expect(capacityOf('GT3', { maxFuel: 118, fuelLevelMax: 120 })).toBe(118);
  });

  it('falls back to shared memory when REST says nothing', () => {
    // The REST API may not be answering, and the garage screen is not served
    // at every moment.
    expect(capacityOf('GT3')).toBe(100);
    expect(capacityOf('GT3', {})).toBe(100);
    expect(capacityOf('GT3', { fuelRatio: 1.03 })).toBe(100);
  });

  it('ignores a non-positive or non-finite value', () => {
    [0, -1, Number.NaN, Number.POSITIVE_INFINITY].forEach((bad) => {
      expect(capacityOf('GT3', { maxFuel: bad })).toBe(100);
      expect(capacityOf('GT3', { fuelLevelMax: bad })).toBe(100);
      expect(capacityOf('GT3', { maxFuel: bad, fuelLevelMax: 120 })).toBe(120);
    });
  });

  it('reports 0 when no source has a capacity', () => {
    const raw = { ...asClass('GT3'), fuelCapacity: undefined };

    expect(mapLmuSession(raw).DriverInfo.DriverCarFuelMaxLtr).toBe(0);
  });
});

describe('mapLmuSession results positions', () => {
  const resultsOf = (raw: ReturnType<typeof fixture>) =>
    mapLmuSession(raw).SessionInfo.Sessions[0].ResultsPositions ?? [];

  const withDrivers = (
    edits: { bestLapTime?: number; place?: number; classId?: number }[]
  ) => {
    const raw = fixture();
    raw.drivers = raw.drivers.map((d, i) => ({ ...d, ...edits[i] }));
    return raw;
  };

  it('orders a practice session by the place LMU gives', () => {
    // The standings widget builds its rows from these, not from the per-car
    // telemetry channels -- leaving them null is what left it in car-number
    // order for a whole session.
    const raw = withDrivers([
      { place: 2, bestLapTime: 95.5 },
      { place: 1, bestLapTime: 93.2 },
      { place: 3, bestLapTime: 97.1 },
    ]);

    expect(resultsOf(raw).map((r) => r.CarIdx)).toEqual([
      raw.drivers[1].id,
      raw.drivers[0].id,
      raw.drivers[2].id,
    ]);
  });

  it('reorders when LMU moves a driver up', () => {
    const before = resultsOf(
      withDrivers([{ place: 2 }, { place: 1 }, { place: 3 }])
    );
    const after = resultsOf(
      withDrivers([{ place: 1 }, { place: 2 }, { place: 3 }])
    );

    expect(before[0].CarIdx).not.toBe(after[0].CarIdx);
    expect(after[0].Position).toBe(1);
  });

  it('keeps a practice driver with no time where LMU places them', () => {
    // LMU ranks a car without a valid lap after the timed ones, on laps done
    // and track position; the relative shows the same place.
    const raw = withDrivers([
      { place: 1, bestLapTime: 95.5 },
      { place: 3, bestLapTime: 0 },
      { place: 2, bestLapTime: 0 },
    ]);

    expect(resultsOf(raw).map((r) => r.CarIdx)).toEqual([
      raw.drivers[0].id,
      raw.drivers[2].id,
      raw.drivers[1].id,
    ]);
  });

  it('leaves out a driver LMU has not placed', () => {
    const raw = withDrivers([
      { place: 1, bestLapTime: 95.5 },
      { place: 0, bestLapTime: 0 },
      { place: 2, bestLapTime: 97.1 },
    ]);

    const carIdxs = resultsOf(raw).map((r) => r.CarIdx);
    expect(carIdxs).toHaveLength(2);
    expect(carIdxs).not.toContain(raw.drivers[1].id);
  });

  it('orders a race by the running order the sim reports', () => {
    // Not by best lap: mPlace already accounts for laps completed.
    const raw = withDrivers([
      { place: 3, bestLapTime: 90 },
      { place: 1, bestLapTime: 99 },
      { place: 2, bestLapTime: 95 },
    ]);
    raw.session = 10;

    expect(resultsOf(raw).map((r) => r.CarIdx)).toEqual([
      raw.drivers[1].id,
      raw.drivers[2].id,
      raw.drivers[0].id,
    ]);
  });

  it('keeps a lapless car in a race, where it still has a position', () => {
    const raw = withDrivers([
      { place: 1, bestLapTime: 0 },
      { place: 2, bestLapTime: 0 },
      { place: 3, bestLapTime: 0 },
    ]);
    raw.session = 10;

    expect(resultsOf(raw)).toHaveLength(3);
  });

  it('numbers positions from one and class positions from zero', () => {
    // The consumer adds one to ClassPosition; publishing it one-based made
    // every class start at 2.
    const raw = withDrivers([
      { bestLapTime: 95.5, classId: 0 },
      { bestLapTime: 93.2, classId: 0 },
      { bestLapTime: 97.1, classId: 1 },
    ]);

    const results = resultsOf(raw);
    expect(results.map((r) => r.Position)).toEqual([1, 2, 3]);
    // Two in class 0 ranked 0 and 1; the single class 1 car ranked 0.
    expect(results.map((r) => r.ClassPosition)).toEqual([0, 1, 0]);
  });

  it('carries the lap times the standings fall back on', () => {
    const raw = withDrivers([{ bestLapTime: 95.5 }, {}, {}]);

    const row = resultsOf(raw).find((r) => r.CarIdx === raw.drivers[0].id);
    expect(row?.FastestTime).toBeCloseTo(95.5, 3);
  });
});

describe('mapLmuSession tyre compounds', () => {
  it('names every compound the grid is on, not just the player’s', () => {
    // This held one entry at index 0 carrying the player's compound name, and
    // the per-car indices were empty -- so every row looked up index 0 and
    // rendered the player's tyre, whatever it was actually on.
    const tires = mapLmuSession(fixture()).DriverInfo.DriverTires;
    expect(tires).toEqual([
      { TireIndex: 0, TireCompoundType: 'Hard' },
      { TireIndex: 1, TireCompoundType: 'Medium' },
      { TireIndex: 3, TireCompoundType: 'Wet' },
    ]);
  });

  it('takes the full catalogue from REST when it has been polled', () => {
    const tires = mapLmuSession(fixture(), null, {
      tireCompounds: ['Hard', 'Medium', 'Soft', 'Wet'],
    }).DriverInfo.DriverTires;
    // Index 2 is in the catalogue and on no car, which is the point of it.
    expect(tires).toEqual([
      { TireIndex: 0, TireCompoundType: 'Hard' },
      { TireIndex: 1, TireCompoundType: 'Medium' },
      { TireIndex: 2, TireCompoundType: 'Soft' },
      { TireIndex: 3, TireCompoundType: 'Wet' },
    ]);
  });

  it('has nothing to say when the sim reports no compounds', () => {
    const raw = fixture();
    const stripped = {
      ...raw,
      drivers: raw.drivers.map((driver) => ({
        ...driver,
        frontTireCompoundIndex: undefined,
        frontTireCompoundName: undefined,
        rearTireCompoundIndex: undefined,
        rearTireCompoundName: undefined,
      })),
    };
    expect(mapLmuSession(stripped).DriverInfo.DriverTires).toEqual([]);
  });
});

describe('mapLmuSession team names', () => {
  const withNames = (...names: string[]) => {
    const raw = fixture();
    return {
      ...raw,
      drivers: raw.drivers.map((driver, index) => ({
        ...driver,
        vehicleName: names[index] ?? driver.vehicleName,
      })),
    };
  };

  it('takes the team from the entry name', () => {
    const drivers = mapLmuSession(
      withNames(
        'DKR Engineering #3:ELMS26',
        'Proton Competition #88:ELMS26',
        'Team WRT 2026 #32:WEC'
      )
    ).DriverInfo.Drivers;

    expect(drivers.map((d) => d.TeamName)).toEqual([
      'DKR Engineering',
      'Proton Competition',
      'Team WRT 2026',
    ]);
  });

  it('declares team racing so the widgets stop hiding the column', () => {
    // Both widgets gate the Team Name column and the driver-name subtext on
    // this. Fixed at 0, the names above were correct and unreachable.
    expect(
      mapLmuSession(withNames('DKR Engineering #3:ELMS26')).WeekendInfo
        .TeamRacing
    ).toBe(1);
  });

  it('does not declare it for a grid with no teams', () => {
    // An AI entry reads "Ferrari 296 GT3" -- a car, not a team. Offering the
    // column there would offer an empty one.
    const noTeams = mapLmuSession(
      withNames('Ferrari 296 GT3', 'BMW M4 GT3', 'Porsche 911 RSR')
    );
    expect(noTeams.WeekendInfo.TeamRacing).toBe(0);
    expect(noTeams.DriverInfo.Drivers.map((d) => d.TeamName)).toEqual([
      '',
      '',
      '',
    ]);
  });

  it('declares it when any single entry carries a team', () => {
    // A mixed grid -- one real entry among AI -- still has a column worth
    // showing, and the AI rows simply stay blank.
    expect(
      mapLmuSession(
        withNames('Ferrari 296 GT3', 'Proton Competition #88:ELMS26')
      ).WeekendInfo.TeamRacing
    ).toBe(1);
  });
});

describe('mapLmuSession session identity', () => {
  it('gives two tracks two session ids', () => {
    // LMU numbers sessions by type, so both of these are session 1. Publishing
    // that as SubSessionID meant race control, lap history, the reference lap
    // and the replay context all compared 1 against 1 on a track change and
    // kept their state -- which is the standings showing the previous grid.
    const raw = fixture();
    const first = mapLmuSession(raw).WeekendInfo.SubSessionID;
    const second = mapLmuSession({
      ...raw,
      trackName: 'Circuit of the Americas',
    }).WeekendInfo.SubSessionID;

    expect(first).not.toBe(second);
  });

  it('agrees with the telemetry frame, which consumers compare against', () => {
    const raw = fixture();
    expect(mapLmuSession(raw).WeekendInfo.SubSessionID).toBe(
      lmuSessionUniqueId(raw)
    );
  });

  it('keeps the session type on SessionID, where it belongs', () => {
    expect(mapLmuSession(fixture()).WeekendInfo.SessionID).toBe(
      fixture().session
    );
  });
});
