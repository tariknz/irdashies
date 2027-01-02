import { describe, expect, it } from 'vitest';
import { normaliseNationality, readTeamNationalities } from './nationality';

describe('normaliseNationality', () => {
  it('takes the United Nations flag as no nationality', () => {
    expect(normaliseNationality('UN')).toBeUndefined();
    expect(normaliseNationality('un')).toBeUndefined();
  });

  it('passes an alpha-2 code through, upper-cased', () => {
    expect(normaliseNationality('fr')).toBe('FR');
    expect(normaliseNationality('GB')).toBe('GB');
  });

  it('converts alpha-3 codes, which the rating service sends', () => {
    expect(normaliseNationality('FRA')).toBe('FR');
    expect(normaliseNationality('DEU')).toBe('DE');
    expect(normaliseNationality('USA')).toBe('US');
    expect(normaliseNationality('nzl')).toBe('NZ');
  });

  it('maps the home nations to subdivision codes', () => {
    // GB would be correct but wrong in spirit: a driver who picked Scotland
    // should get the saltire.
    expect(normaliseNationality('SCT')).toBe('GB-SCT');
    expect(normaliseNationality('ENG')).toBe('GB-ENG');
  });

  it('drops an alpha-3 it does not know rather than truncating it', () => {
    // The trap this guards: ARE is the UAE, but its first two letters are
    // Argentina. Half a code is worse than none.
    expect(normaliseNationality('ZZZ')).toBeUndefined();
    expect(normaliseNationality('ARE')).toBe('AE');
    expect(normaliseNationality('ARG')).toBe('AR');
  });

  it('ignores anything that is not a 2 or 3 letter code', () => {
    expect(normaliseNationality('')).toBeUndefined();
    expect(normaliseNationality('France')).toBeUndefined();
    expect(normaliseNationality('F1')).toBeUndefined();
    expect(normaliseNationality(42)).toBeUndefined();
    expect(normaliseNationality(null)).toBeUndefined();
    expect(normaliseNationality(undefined)).toBeUndefined();
  });

  it('tolerates surrounding whitespace', () => {
    expect(normaliseNationality('  ita ')).toBe('IT');
  });
});

describe('readTeamNationalities found', () => {
  it('reads the teams payload into a name-keyed map', () => {
    const { found: map } = readTeamNationalities({
      drivers: {
        'Jean Dupont': { nationality: 'FRA' },
        'Max Muster': { nationality: 'DEU' },
      },
    });
    expect(map.get('Jean Dupont')).toBe('FR');
    expect(map.get('Max Muster')).toBe('DE');
    expect(map.size).toBe(2);
  });

  it('skips drivers whose nationality cannot be read', () => {
    const { found: map } = readTeamNationalities({
      drivers: {
        Known: { nationality: 'ITA' },
        Unknown: { nationality: 'XYZ' },
        Missing: {},
        NotAnObject: 'nope',
      },
    });
    expect([...map.keys()]).toEqual(['Known']);
  });

  it('never throws on a payload it does not recognise', () => {
    // The parser contract from lmu/rest/tasks.ts: a changed payload costs one
    // missing property, not a dead poller.
    for (const payload of [
      null,
      undefined,
      42,
      'text',
      [],
      {},
      { drivers: 7 },
    ]) {
      expect(readTeamNationalities(payload).found.size).toBe(0);
    }
  });
});

describe('readTeamNationalities', () => {
  it('reads each driver badge, including one whose flag is empty', () => {
    const { badges } = readTeamNationalities({
      drivers: {
        Flagged: { nationality: 'GB', badge: 'sr-saint' },
        BadgeOnly: { nationality: '', badge: 'sr-clean' },
        NoBadge: { nationality: 'FR', badge: '' },
        NotAString: { nationality: 'FR', badge: 42 },
      },
    });

    expect(Object.fromEntries(badges)).toEqual({
      Flagged: 'sr-saint',
      BadgeOnly: 'sr-clean',
    });
  });

  it("skips the server's literal none badge sentinel", () => {
    // Online practice sends "badge": "none" for every driver without one.
    const { badges } = readTeamNationalities({
      drivers: {
        NoBadge: { nationality: 'FR', badge: 'none' },
        Empty: { nationality: 'DE', badge: '' },
        Real: { nationality: 'GB', badge: 'sr-saint' },
      },
    });

    expect(Object.fromEntries(badges)).toEqual({ Real: 'sr-saint' });
  });

  it("skips the server's admin entry's badge, as it skips its flag", () => {
    const { badges } = readTeamNationalities({
      drivers: {
        Admin: { roles: ['Admin'], badge: 's397' },
        Driver: { roles: ['Driver'], badge: 'sr-saint' },
      },
    });

    expect(Object.fromEntries(badges)).toEqual({ Driver: 'sr-saint' });
  });

  it('names the drivers left without a flag, with what the sim sent', () => {
    const { found, unknown } = readTeamNationalities({
      drivers: {
        Known: { nationality: 'ITA' },
        Kosovo: { nationality: ' XKX ' },
        Empty: { nationality: '' },
        Missing: {},
        NotAString: { nationality: 42 },
        NotAnObject: 'nope',
      },
    });

    expect([...found.keys()]).toEqual(['Known']);
    // Trimmed as sent; '' for nothing usable. An entry that is not even an
    // object is not a driver, and is skipped as before.
    expect(unknown).toEqual([
      { name: 'Kosovo', nationality: 'XKX' },
      { name: 'Empty', nationality: '' },
      { name: 'Missing', nationality: '' },
      { name: 'NotAString', nationality: '' },
    ]);
  });

  it("skips the server's admin entry, which drives no car", () => {
    // As recorded online: the admin is listed with the drivers, without a
    // team or a nationality. Drivers carry ["Driver","Owner"] or null.
    const { found, unknown } = readTeamNationalities({
      drivers: {
        Admin: { roles: ['Admin'], isConnected: false, nationality: '' },
        Host: { roles: ['Admin', 'Driver'], nationality: '' },
        Driver: { roles: ['Driver', 'Owner'], nationality: 'GB' },
        Unroled: { roles: null, nationality: 'DE' },
      },
    });

    expect(Object.fromEntries(found)).toEqual({ Driver: 'GB', Unroled: 'DE' });
    // An admin who also drives is a driver, and their missing flag is real.
    expect(unknown).toEqual([{ name: 'Host', nationality: '' }]);
  });
});
