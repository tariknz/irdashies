import { describe, expect, it } from 'vitest';
import {
  activeLeague,
  leagueSettingsForProfile,
  normalizeProfileLeague,
  compileLeagueCarPattern,
  hasRiskyLeagueCarRepetition,
  leagueCarPatternProblem,
  normalizeLeague,
  normalizeLeagueSettings,
  parseLeagueDriverKey,
} from './league';

describe('normalizeLeagueSettings', () => {
  it('rejects anything that is not an object', () => {
    expect(normalizeLeagueSettings(null)).toBeUndefined();
    expect(normalizeLeagueSettings([])).toBeUndefined();
  });

  it('drops invalid entries and keeps the valid ones', () => {
    const settings = normalizeLeagueSettings({
      enabled: true,
      activeLeagueId: 'b',
      leagues: [
        { name: 'no id' },
        {
          id: 'b',
          name: 'B',
          fallback: 'ignore',
          classes: [
            { id: 'c', name: 'Pro', color: '#ABCDEF', speed: 3 },
            { id: 'c', name: 'Duplicate', color: '#000000', speed: 1 },
            { id: 'd', name: 'Bad color', color: 'red', speed: 'fast' },
          ],
          rules: [
            {
              id: 'r',
              classId: 'c',
              nickname: 'Nick',
              conditions: [
                { type: 'driver', value: '' },
                { type: 'iRating', op: 'gt', value: 2000 },
                { type: 'iRating', op: 'eq', value: 2000 },
                { type: 'carClass', value: 'GT3 Class' },
                { type: 'carClass', value: 3 },
                { type: 'unknown' },
              ],
            },
          ],
          ignoreRules: [{ id: 'i', conditions: 'not a list' }],
        },
      ],
    });
    expect(settings?.enabled).toBe(true);
    expect(settings?.activeLeagueId).toBe('b');
    const league = settings?.leagues[0];
    expect(settings?.leagues).toHaveLength(1);
    expect(league?.fallback).toBe('ignore');
    expect(league?.neverHideOwnCar).toBeUndefined();
    expect(
      normalizeLeague({ id: 'a', neverHideOwnCar: false })?.neverHideOwnCar
    ).toBe(false);
    expect(
      normalizeLeague({ id: 'a', neverHideOwnCar: 'no' })?.neverHideOwnCar
    ).toBeUndefined();
    expect(
      normalizeLeague({ id: 'a', fallback: 'class', fallbackClassId: 'c' })
    ).toMatchObject({ fallback: 'class', fallbackClassId: 'c' });
    expect(
      normalizeLeague({
        id: 'a',
        rules: [
          {
            id: 'r',
            conditions: [
              { type: 'carNumberRange', min: 100.7, max: 'x' },
              { type: 'carNumberRange', min: -1, max: 199 },
            ],
          },
        ],
      })?.rules[0].conditions
    ).toEqual([
      { type: 'carNumberRange', min: 100, max: null },
      { type: 'carNumberRange', min: null, max: 199 },
    ]);
    expect(normalizeLeague({ id: 'a', fallback: 'other' })?.fallback).toBe(
      'sim'
    );
    expect(league?.classes).toEqual([
      { id: 'c', name: 'Pro', color: '#abcdef', speed: 3 },
      { id: 'd', name: 'Bad color', color: '#dc2626', speed: 0 },
    ]);
    expect(league?.rules[0].conditions).toEqual([
      { type: 'driver', value: '' },
      { type: 'iRating', op: 'gt', value: 2000 },
      { type: 'carClass', value: 'GT3 Class' },
    ]);
    expect(league?.ignoreRules).toEqual([{ id: 'i', conditions: [] }]);
  });

  it('falls back to the first league and turns league mode off without one', () => {
    expect(
      normalizeLeagueSettings({
        enabled: true,
        activeLeagueId: 'gone',
        leagues: [{ id: 'a', name: 'A' }],
      })?.activeLeagueId
    ).toBe('a');
    expect(
      normalizeLeagueSettings({
        enabled: true,
        activeLeagueId: 'x',
        leagues: [],
      })
    ).toEqual({ enabled: false, activeLeagueId: null, leagues: [] });
  });
});

describe('activeLeague', () => {
  it('returns the chosen league only in league mode', () => {
    const league = normalizeLeague({ id: 'a', name: 'A' });
    if (!league) throw new Error('Expected a league');
    expect(
      activeLeague({ enabled: true, activeLeagueId: 'a', leagues: [league] })
    ).toBe(league);
    expect(
      activeLeague({ enabled: false, activeLeagueId: 'a', leagues: [league] })
    ).toBeUndefined();
  });
});

describe('parseLeagueDriverKey', () => {
  it('reads car numbers, iRacing IDs and names', () => {
    expect(parseLeagueDriverKey(' #07 ')).toEqual({
      kind: 'carNumber',
      value: '07',
    });
    expect(parseLeagueDriverKey('123456')).toEqual({
      kind: 'userId',
      value: 123456,
    });
    expect(parseLeagueDriverKey('  Max   VERSTAPPEN ')).toEqual({
      kind: 'name',
      value: 'max verstappen',
    });
  });
});

describe('compileLeagueCarPattern', () => {
  it('compiles case-insensitively and rejects empty or invalid patterns', () => {
    expect(compileLeagueCarPattern('porsche')?.test('PORSCHE 911')).toBe(true);
    expect(compileLeagueCarPattern('  ')).toBeNull();
    expect(compileLeagueCarPattern('(')).toBeNull();
  });

  it('detects exponential backtracking without compiling the patterns', () => {
    for (const pattern of [
      '(a|aa)+$',
      '^(\\w+\\s?)*$',
      '(a+)+b',
      '((.|..))+Z',
      '(?:a|aa)*Z',
    ]) {
      expect(hasRiskyLeagueCarRepetition(pattern)).toBe(true);
    }
  });

  it('refuses patterns that can backtrack for a long time', () => {
    for (const risky of [
      '((ab)*c)+',
      '(x|y){2,}',
      '^(.*){40}Z$',
      '(.*){20}Z',
      '(a+){2,5}',
      '.*.*.*.*!',
      '.*.*.*.*.*.*.*.*.*.*!',
      '(a)\\1',
      'a'.repeat(201),
      '.?'.repeat(30) + '!',
      '^(.?){40}Z$',
      '(gt3|gt4)+',
      '(a|b)(c|d)(e|f)(g|h)',
      '.*.*.*!',
      'porsche.*|.*.*.*!',
    ]) {
      expect(leagueCarPatternProblem(risky)).toBe('risky');
      expect(compileLeagueCarPattern(risky)).toBeNull();
    }
    for (const safe of [
      'porsche|ferrari',
      'ferrari.*evo',
      '^(GT3|GT4)$',
      '(911)? GT3 R',
      'BMW M4 (GT3|GT4)',
      '[(+*]+',
      'a{2}',
      '(gt3){1}',
      'ferrari.*296.*evo',
      '^BMW.*(GT3|GT4).*$',
      'x\\(y+\\)+',
      'porsche.*|ferrari.*|bmw.*|audi.*',
      '(?:gt3|gt4) cup',
      '^Porsche 911 GT3 R \\(992\\)$',
      'lmp2|^gtp?$',
    ]) {
      expect(leagueCarPatternProblem(safe)).toBeUndefined();
      expect(compileLeagueCarPattern(safe)).not.toBeNull();
    }
    expect(leagueCarPatternProblem('(')).toBe('invalid');
    expect(leagueCarPatternProblem('')).toBeUndefined();
  });
});

describe('leagueSettingsForProfile', () => {
  const leagues = [
    normalizeLeague({ id: 'a', name: 'A' }),
    normalizeLeague({ id: 'b', name: 'B' }),
  ].filter((league) => league !== undefined);

  it("uses the profile's league and league mode", () => {
    expect(
      leagueSettingsForProfile(leagues, { enabled: true, leagueId: 'b' })
    ).toEqual({ enabled: true, activeLeagueId: 'b', leagues });
  });

  it('starts a profile without a league with league mode off', () => {
    expect(leagueSettingsForProfile(leagues, undefined)).toEqual({
      enabled: false,
      activeLeagueId: 'a',
      leagues,
    });
  });

  it('turns league mode off when the profile league was deleted', () => {
    expect(
      leagueSettingsForProfile(leagues, { enabled: true, leagueId: 'gone' })
    ).toEqual({ enabled: false, activeLeagueId: 'a', leagues });
  });
});

describe('normalizeProfileLeague', () => {
  it('reads a stored league choice', () => {
    expect(normalizeProfileLeague({ enabled: true, leagueId: 'a' })).toEqual({
      enabled: true,
      leagueId: 'a',
    });
    expect(normalizeProfileLeague({ enabled: 'yes', leagueId: 4 })).toEqual({
      enabled: false,
      leagueId: null,
    });
    expect(normalizeProfileLeague(undefined)).toBeUndefined();
  });
});
