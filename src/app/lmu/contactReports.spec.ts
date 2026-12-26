import { describe, expect, it } from 'vitest';
import { LmuContactReports } from './contactReports';

const withCar = (from: string, strength: string, to: string) =>
  `<Incident et="83.5">${from} reported contact (${strength}) with another vehicle ${to}</Incident>\n`;
const withWall = (from: string, strength: string) =>
  `<Incident et="83.5">${from} reported contact (${strength}) with Immovable</Incident>\n`;

const setup = () => {
  const reports = new LmuContactReports();
  const update = (
    currentET: number,
    resultsStream?: string,
    sessionId = 10,
    sessionTime = currentET
  ) => reports.update({ sessionId, currentET, sessionTime, resultsStream });
  return { update };
};

describe('LmuContactReports', () => {
  it('gives a contact to both cars, at the time it was reported', () => {
    const { update } = setup();
    const { time, strength } = update(
      83.6,
      withCar('Ann Lee(24)', '79.46', 'Bo Ek(30)')
    );
    expect([time.value[24], strength.value[24]]).toEqual([83.6, 79.46]);
    expect([time.value[30], strength.value[30]]).toEqual([83.6, 79.46]);
    expect([time.value[0], strength.value[0]]).toEqual([-1, -1]);
  });

  it('reads a wall, and names that hold brackets', () => {
    const { update } = setup();
    const { strength } = update(
      83.6,
      withWall('Ann (7) Lee(3)', '2509.14') +
        withCar('Bo Ek(4)', '320.00', 'Cy (9)(5)')
    );
    expect(strength.value.slice(0, 10)).toEqual([
      -1, -1, -1, 2509.14, 320, 320, -1, -1, -1, -1,
    ]);
  });

  it('keeps the hardest contact of one update, then the next update', () => {
    const { update } = setup();
    const hard = withWall('Ann(3)', '1800.00') + withWall('Ann(3)', '40.00');
    expect(update(10, hard).strength.value[3]).toBe(1800);
    const later = update(10.2, withWall('Ann(3)', '40.00'));
    expect([later.time.value[3], later.strength.value[3]]).toEqual([10.2, 40]);
  });

  it('reads each update once and hands back the same cells between contacts', () => {
    const { update } = setup();
    const text = withWall('Ann(3)', '500.00');
    const first = update(10, text);
    expect(update(10, text)).toBe(first);
    expect(update(10.2)).toBe(first);
    expect(update(10.4, '<Score et="10.3">Ann(3)</Score>\n')).toBe(first);
    const second = update(10.6, withWall('Bo(4)', '500.00'));
    expect(second).not.toBe(first);
    expect(first.time.value[4]).toBe(-1);
    expect(second.time.value[3]).toBe(10);
  });

  it('stamps a contact with the session time, which the detector ages it by', () => {
    // The player's clock behind scoring's after a hitch: a contact stamped
    // 100 would look 2.4 s in the future and be dropped as not this car's.
    const { update } = setup();
    const { time } = update(100, withWall('Ann(3)', '2000.00'), 10, 97.6);
    expect(time.value[3]).toBe(97.6);
  });

  it('reads the text of a scoring time that arrives after the time did', () => {
    const { update } = setup();
    const empty = update(100, undefined, 10, 99.9);
    const read = update(100, withWall('Ann(3)', '2000.00'), 10, 100.1);
    expect(read).not.toBe(empty);
    // Stamped as its block, not as the read that found the text.
    expect([read.time.value[3], read.strength.value[3]]).toEqual([99.9, 2000]);
    expect(update(100, withWall('Ann(3)', '2000.00'), 10, 100.2)).toBe(read);
  });

  it('forgets the last session, not a contact on the first read of the next', () => {
    const { update } = setup();
    update(1249, withWall('Ann(3)', '500.00'));
    expect(update(1250, undefined, 11).time.value[3]).toBe(-1);
    update(1251, withWall('Ann(3)', '500.00'), 11);
    expect(update(2, undefined, 11).time.value[3]).toBe(-1);
    // Another track, with a clock further on than this one's.
    const next = update(1300, withWall('Bo(4)', '900.00'), 12);
    expect(next.time.value.slice(3, 5)).toEqual([-1, 1300]);
  });

  it('ignores lines it cannot read and ids it has no slot for', () => {
    const { update } = setup();
    const { time } = update(
      10,
      '<Incident et="9.9">Ann(3) reported something else</Incident>\n' +
        withWall('Bo(500)', '500.00')
    );
    expect(time.value.every((value) => value === -1)).toBe(true);
    expect(time.value).toHaveLength(128);
  });
});
