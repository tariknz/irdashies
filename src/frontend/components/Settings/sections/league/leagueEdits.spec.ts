import { describe, expect, it } from 'vitest';
import type { Driver, League } from '@irdashies/types';
import {
  addDriverRules,
  applyLeagueCsv,
  collectSessionDrivers,
  createLeague,
  createLeagueClass,
  duplicateLeague,
  parseLeagueCsv,
  singleDriverKey,
} from './leagueEdits';

describe('parseLeagueCsv', () => {
  it('reads the five columns and skips a header line', () => {
    const { rows, skipped } = parseLeagueCsv(
      '﻿iRacing ID;Class;Color;Speed;Nickname\r\n' +
        '123456;Pro;#FF0000;2;Rocket\n' +
        '#12; Am ;0f0;1,5\n' +
        'Jane Doe;Pro;;;\n' +
        ';Missing driver;#000000;1\n' +
        '\n'
    );
    expect(rows).toEqual([
      {
        key: '123456',
        className: 'Pro',
        color: '#ff0000',
        speed: 2,
        nickname: 'Rocket',
      },
      { key: '#12', className: 'Am', color: '#00ff00', speed: 1.5 },
      { key: 'Jane Doe', className: 'Pro' },
    ]);
    expect(skipped).toBe(1);
  });

  it('reads a first driver line without color and speed as a driver', () => {
    expect(parseLeagueCsv('#7;Pro\n#8;Am').rows).toEqual([
      { key: '#7', className: 'Pro' },
      { key: '#8', className: 'Am' },
    ]);
  });

  it('reads a first driver line whose color is a word, not a hex code', () => {
    expect(parseLeagueCsv('123456;Pro;red;\n7890;Am;#00ff00;1').rows).toEqual([
      { key: '123456', className: 'Pro' },
      { key: '7890', className: 'Am', color: '#00ff00', speed: 1 },
    ]);
    expect(
      parseLeagueCsv('ID;Group;Colour;Speed\n1;Pro;#ff0000;2').rows
    ).toEqual([{ key: '1', className: 'Pro', color: '#ff0000', speed: 2 }]);
  });

  it('finds the separator outside quoted fields', () => {
    expect(parseLeagueCsv('"Doe; Jane",Pro,#ffffff,3,Rocket').rows).toEqual([
      {
        key: 'Doe; Jane',
        className: 'Pro',
        color: '#ffffff',
        speed: 3,
        nickname: 'Rocket',
      },
    ]);
  });

  it('reads a first driver line of class Class without color or speed', () => {
    expect(parseLeagueCsv('#7;Class').rows).toEqual([
      { key: '#7', className: 'Class' },
    ]);
    expect(parseLeagueCsv('iRacing ID;Class\n#7;Pro').rows).toEqual([
      { key: '#7', className: 'Pro' },
    ]);
  });

  it('reads a first driver line of a class named Class', () => {
    expect(parseLeagueCsv('#7;Class;#ff0000;101;Ace').rows).toEqual([
      {
        key: '#7',
        className: 'Class',
        color: '#ff0000',
        speed: 101,
        nickname: 'Ace',
      },
    ]);
  });

  it('skips a header that names only the driver and class columns', () => {
    expect(parseLeagueCsv('iRacing ID,Class\n#7,Pro').rows).toEqual([
      { key: '#7', className: 'Pro' },
    ]);
  });

  it('accepts comma or tab separated files and quoted values', () => {
    expect(
      parseLeagueCsv('"Doe, Jane",Pro,#ffffff,3,"Big ""J"""').rows
    ).toEqual([
      {
        key: 'Doe, Jane',
        className: 'Pro',
        color: '#ffffff',
        speed: 3,
        nickname: 'Big "J"',
      },
    ]);
    expect(parseLeagueCsv('Jane Doe\tPro\t#ffffff\t3').rows).toEqual([
      { key: 'Jane Doe', className: 'Pro', color: '#ffffff', speed: 3 },
    ]);
  });
});

describe('applyLeagueCsv', () => {
  it('creates or updates classes and adds or updates driver rules', () => {
    const league: League = {
      ...createLeague('L'),
      classes: [{ id: 'pro', name: 'PRO', color: '#000000', speed: 1 }],
      rules: [
        {
          id: 'existing',
          conditions: [{ type: 'driver', value: 'Jane Doe' }],
        },
      ],
    };
    const result = applyLeagueCsv(league, [
      { key: 'jane  doe', className: 'Pro', color: '#ff0000', speed: 5 },
      {
        key: '#12',
        className: 'Am',
        color: '#00ff00',
        speed: 1,
        nickname: 'Twelve',
      },
    ]);
    expect(result.classesCreated).toBe(1);
    expect(result.rulesAdded).toBe(1);
    expect(result.rulesUpdated).toBe(1);
    expect(result.league.classes[0]).toEqual({
      id: 'pro',
      name: 'PRO',
      color: '#ff0000',
      speed: 5,
    });
    const am = result.league.classes[1];
    expect(am).toMatchObject({ name: 'Am', color: '#00ff00', speed: 1 });
    expect(result.league.rules[0]).toMatchObject({
      id: 'existing',
      classId: 'pro',
    });
    expect(result.league.rules[1]).toMatchObject({
      conditions: [{ type: 'driver', value: '#12' }],
      classId: am.id,
      nickname: 'Twelve',
    });
    expect(league.classes[0].color).toBe('#000000');
  });
});

const driver = (patch: Partial<Driver>) =>
  ({ CarIsPaceCar: 0, IsSpectator: 0, UserName: '', ...patch }) as Driver;

describe('collectSessionDrivers', () => {
  it('collects each racing driver once by their iRacing name', () => {
    const league: League = {
      ...createLeague('L'),
      rules: [
        { id: 'r', conditions: [{ type: 'driver', value: 'Listed Driver' }] },
      ],
    };
    const collected = collectSessionDrivers(
      [
        driver({ UserName: 'Nickname', SimUserName: 'Real Name' }),
        driver({ UserName: 'Real Name' }),
        driver({ UserName: 'listed driver' }),
        driver({ UserName: 'Pace Car', CarIsPaceCar: 1 }),
        driver({ UserName: 'Watcher', IsSpectator: 1 }),
        driver({ UserName: '  ' }),
      ],
      league
    );
    expect(collected).toEqual({ names: ['Real Name'], alreadyListed: 1 });
  });

  it('counts drivers listed by iRacing ID or car number, and reads numeric names', () => {
    const league: League = {
      ...createLeague('L'),
      rules: [
        { id: 'a', conditions: [{ type: 'driver', value: '123456' }] },
        { id: 'b', conditions: [{ type: 'driver', value: '#7' }] },
      ],
    };
    const collected = collectSessionDrivers(
      [
        driver({ UserName: 'By Id', UserID: 123456 }),
        driver({ UserName: 'By Number', CarNumber: '7' }),
        driver({ UserName: 2024 as unknown as string, UserID: 99 }),
        driver({ UserName: '#1 Racer', CarNumber: '12' }),
        driver({ UserName: '555' }),
      ],
      league
    );
    // A name that reads as an ID or a car number is added by ID or number;
    // with neither, it cannot be added at all.
    expect(collected).toEqual({ names: ['99', '#12'], alreadyListed: 2 });
  });

  it('does not count a numeric name as listed by an ID rule for someone else', () => {
    const league: League = {
      ...createLeague('L'),
      rules: [{ id: 'a', conditions: [{ type: 'driver', value: '2024' }] }],
    };
    expect(
      collectSessionDrivers(
        [driver({ UserName: 2024 as unknown as string, UserID: 99 })],
        league
      )
    ).toEqual({ names: ['99'], alreadyListed: 0 });
  });

  it('adds collected drivers as name rules without a class', () => {
    const league = addDriverRules(createLeague('L'), ['A', 'B']);
    expect(league.rules.map(singleDriverKey)).toEqual(['A', 'B']);
    expect(league.rules.every((rule) => rule.classId === undefined)).toBe(true);
  });
});

describe('duplicateLeague', () => {
  it('copies everything under a new id and a "- copy" name', () => {
    const original: League = {
      ...createLeague('Sunday Cup'),
      classes: [{ id: 'pro', name: 'Pro', color: '#ff0000', speed: 2 }],
      rules: [
        {
          id: 'r',
          conditions: [{ type: 'driver', value: '#7' }],
          classId: 'pro',
        },
      ],
      fallback: 'class',
      fallbackClassId: 'pro',
    };
    const copy = duplicateLeague(original);
    expect(copy.id).not.toBe(original.id);
    expect(copy).toEqual({
      ...original,
      id: copy.id,
      name: 'Sunday Cup - copy',
    });
    copy.rules[0].conditions.push({ type: 'iRating', op: 'gt', value: 1 });
    expect(original.rules[0].conditions).toHaveLength(1);
  });

  it('keeps the copied name within the name length', () => {
    expect(duplicateLeague(createLeague('x'.repeat(80))).name).toBe(
      `${'x'.repeat(73)} - copy`
    );
    expect(duplicateLeague(createLeague('  ')).name).toBe(
      'Untitled league - copy'
    );
  });
});

describe('createLeagueClass', () => {
  it('starts at 300 and puts each new class one below the previous one', () => {
    expect(createLeagueClass([]).speed).toBe(300);
    expect(
      createLeagueClass([{ id: 'a', name: 'A', color: '#ffffff', speed: 300 }])
    ).toMatchObject({ name: 'Class 2', speed: 299, color: '#dc2626' });
    expect(
      createLeagueClass([
        { id: 'a', name: 'A', color: '#ffffff', speed: 150 },
        { id: 'b', name: 'B', color: '#ffffff', speed: 240 },
      ]).speed
    ).toBe(239);
  });

  it('gives CSV classes without a speed one below the previous class', () => {
    const { league } = applyLeagueCsv(createLeague('L'), [
      { key: '1', className: 'Pro' },
      { key: '2', className: 'Am' },
      { key: '3', className: 'Rookie', speed: 50 },
    ]);
    expect(league.classes.map((c) => [c.name, c.speed])).toEqual([
      ['Pro', 300],
      ['Am', 299],
      ['Rookie', 50],
    ]);
  });
});
