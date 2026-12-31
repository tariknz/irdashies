import { describe, expect, it } from 'vitest';
import { parseLmuResultsXml, canonicalDriverName } from './parser';

/**
 * Read against the sim's own output: every fixture below is trimmed from a
 * 1.50 multiplayer race file, with only the tags the parser reads kept and
 * one driver block per case under test.
 */

const raceXml = (body: string) => `<?xml version="1.0" encoding="utf-8"?>
<rFactorXML version="1.0">
<RaceResults>
<Setting>Multiplayer</Setting>
<GameVersion>1.5000</GameVersion>
<Race>
<DateTime>1798717064</DateTime>
<Minutes>60</Minutes>
<Stream>
<TrackLimits Driver="Alma#1234" ID="15" Lap="24" WarningPoints="0" CurrentPoints="3.25" Resolution="7" et="2882.4">No Further Action</TrackLimits>
<TrackLimits Driver="Alma#1234" ID="15" Lap="26" WarningPoints="0" CurrentPoints="1" Resolution="7" et="3050.4">No Further Action</TrackLimits>
<Incident et="3022.0">Alma#1234(20) reported contact (192.03) with another vehicle Bert#55(10)</Incident>
<Incident et="3022.0">Bert#55(10) reported contact (182.81) with another vehicle Alma#1234(20)</Incident>
</Stream>
<Driver>
<Name>Alma#1234</Name>
<Connected>1</Connected>
<VehName>Vector Sport #10:ELMS26</VehName>
<Category>ELMS 2026, LMP2_ELMS, Oreca 07</Category>
<CarClass>LMP2_ELMS</CarClass>
<TeamName>Vector Sport #10</TeamName>
<isPlayer>1</isPlayer>
<GridPos>12</GridPos><Position>1</Position><ClassGridPos>12</ClassGridPos><ClassPosition>1</ClassPosition>
<FinishStatus>None</FinishStatus>
<Lap num="1" p="105" et="143.7425" s1="28.5193"/>
<Lap num="2" p="104" et="243.7425" s1="29.5"/>
</Driver>
${body}
</Race>
</RaceResults>
</rFactorXML>`;

const DNF_DRIVER = `<Driver>
<Name>Bert#55</Name>
<Connected>0</Connected>
<CarClass>LMP2_ELMS</CarClass>
<GridPos>13</GridPos><Position>2</Position><ClassGridPos>13</ClassGridPos><ClassPosition>2</ClassPosition>
<FinishStatus>DNF</FinishStatus>
</Driver>`;

const SOLO_CLASS_DRIVER = `<Driver>
<Name>Cara Lane</Name>
<Connected>1</Connected>
<CarClass>LMGT3</CarClass>
<GridPos>20</GridPos><Position>22</Position><ClassGridPos>20</ClassGridPos><ClassPosition>1</ClassPosition>
<FinishStatus>None</FinishStatus>
<Lap num="1" p="210" et="163.0" s1="31.2"/>
</Driver>`;

describe('canonicalDriverName', () => {
  it('trims padding and keeps the # discriminator', () => {
    // The whole point of the rule: the discriminator is part of the
    // username, so it must survive the join.
    expect(canonicalDriverName('  Sherry Dalton#6487  ')).toBe(
      'Sherry Dalton#6487'
    );
  });
});

describe('parseLmuResultsXml', () => {
  it('reads a multiplayer race', () => {
    const race = parseLmuResultsXml(
      raceXml(`${DNF_DRIVER}${SOLO_CLASS_DRIVER}`)
    );
    expect(race).toBeDefined();
    expect(race?.drivers.map((driver) => driver.name)).toEqual([
      'Alma#1234',
      'Bert#55',
      'Cara Lane',
    ]);

    const alma = race?.drivers[0];
    // Two LMP2_ELMS entries, so the class this driver is measured in is 2.
    expect(alma?.classSize).toBe(2);
    expect(alma?.classPosition).toBe(1);
    expect(alma?.isPlayer).toBe(true);
    expect(race?.drivers[1]?.isPlayer).toBe(false);
    // Both reports describe the same collision, so it is one contact episode.
    expect(alma?.contacts).toBe(1);
    expect(alma?.trackLimitPoints).toBeCloseTo(4.25);
    expect(alma?.laps).toBe(2);
  });

  it('collapses a burst of reports from one collision into one episode', () => {
    const xml = raceXml(DNF_DRIVER).replace(
      '</Stream>',
      `<Incident et="100.1">Alma#1234(20) reported contact (20) with another vehicle Bert#55(10)</Incident>
<Incident et="100.3">Alma#1234(20) reported contact (30) with another vehicle Bert#55(10)</Incident>
<Incident et="100.5">Bert#55(10) reported contact (25) with another vehicle Alma#1234(20)</Incident>
<Incident et="140.0">Bert#55(10) reported contact (40) with another vehicle Alma#1234(20)</Incident>
</Stream>`
    );
    const race = parseLmuResultsXml(xml);
    const alma = race?.drivers.find((driver) => driver.name === 'Alma#1234');
    const bert = race?.drivers.find((driver) => driver.name === 'Bert#55');
    // The burst is one more episode, the report 40 s later another; plus the
    // fixture's own collision at 3022 s. Both drivers involved in each.
    expect(alma?.contacts).toBe(3);
    expect(bert?.contacts).toBe(3);
  });

  it('decodes XML entities before keying names, contacts and track limits', () => {
    const escaped = 'A &amp; B#2';
    const driverXml = `<Driver>
<Name>${escaped}</Name>
<Connected>1</Connected>
<CarClass>LMP2_ELMS</CarClass>
<ClassPosition>2</ClassPosition>
<FinishStatus>None</FinishStatus>
</Driver>`;
    const xml = raceXml(driverXml).replace(
      '</Stream>',
      `<TrackLimits Driver="${escaped}" ID="1" Lap="1" WarningPoints="0" CurrentPoints="2" Resolution="7" et="100">No Further Action</TrackLimits>
<Incident et="100">${escaped}(5) reported contact (20) with another vehicle Alma#1234(20)</Incident>
</Stream>`
    );
    const race = parseLmuResultsXml(xml);
    const found = race?.drivers.find((driver) => driver.name === 'A & B#2');
    expect(found).toBeDefined();
    expect(race?.drivers.some((driver) => driver.name.includes('&amp;'))).toBe(
      false
    );
    expect(found?.trackLimitPoints).toBe(2);
    expect(found?.contacts).toBe(1);
  });

  it('keeps the # discriminator, which is part of the username', () => {
    const race = parseLmuResultsXml(raceXml(DNF_DRIVER));
    expect(race?.drivers.some((driver) => driver.name === 'Alma#1234')).toBe(
      true
    );
  });

  it('drops a DNF finish position, which carries no ordering signal', () => {
    const race = parseLmuResultsXml(raceXml(DNF_DRIVER));
    const bert = race?.drivers.find((driver) => driver.name === 'Bert#55');
    expect(bert?.classPosition).toBeUndefined();
    expect(bert?.contacts).toBe(1);
    expect(bert?.laps).toBe(0);
  });

  it('counts a class with one entry as size 1', () => {
    const race = parseLmuResultsXml(raceXml(SOLO_CLASS_DRIVER));
    const cara = race?.drivers.find((driver) => driver.name === 'Cara Lane');
    expect(cara?.classSize).toBe(1);
    expect(cara?.classPosition).toBe(1);
  });

  it('trims surrounding whitespace from a driver name', () => {
    const race = parseLmuResultsXml(
      raceXml(`<Driver>
<Name> Padded Name#9 </Name>
<Connected>1</Connected>
<CarClass>LMP2_ELMS</CarClass>
<ClassPosition>1</ClassPosition>
<FinishStatus>None</FinishStatus>
</Driver>`)
    );
    expect(race?.drivers.map((driver) => driver.name)).toContain(
      'Padded Name#9'
    );
  });

  it('skips a session that is not multiplayer', () => {
    const offline = raceXml(DNF_DRIVER).replace(
      '<Setting>Multiplayer</Setting>',
      '<Setting>Offline</Setting>'
    );
    expect(parseLmuResultsXml(offline)).toBeUndefined();
  });

  it('skips a multiplayer session with no race section, such as practice', () => {
    const practice = raceXml(DNF_DRIVER).replace(/<Race>[\s\S]*<\/Race>/, '');
    expect(parseLmuResultsXml(practice)).toBeUndefined();
  });

  it('returns undefined rather than throwing on anything unreadable', () => {
    expect(parseLmuResultsXml('')).toBeUndefined();
    expect(parseLmuResultsXml('<not-xml')).toBeUndefined();
    expect(parseLmuResultsXml('<rFactorXML><RaceResults>')).toBeUndefined();
    // A race section with no driver blocks at all is not a race.
    expect(
      parseLmuResultsXml(raceXml('').replace(/<Driver>[\s\S]*<\/Driver>/, ''))
    ).toBeUndefined();
  });
});
