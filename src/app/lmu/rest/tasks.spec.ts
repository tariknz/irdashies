import { describe, expect, it } from 'vitest';
import { at, finiteNumber, LMU_REST_TASKS, LMU_TEAMS_TASK_ID } from './tasks';
import { createLmuRestData } from './state';
import {
  pitstopEstimateFixture,
  repairAndRefuelFixture,
  repairAndRefuelVirtualEnergyFixture,
  carSetupOverviewFixture,
  sessionsFixture,
  weatherFixture,
  tireManagementFixture,
  watchStandingsFixture,
} from './restFixture';

const taskById = (id: string) => {
  const task = LMU_REST_TASKS.find((candidate) => candidate.id === id);
  if (!task) throw new Error(`no task ${id}`);
  return task;
};

/** Runs a task's outputs over a payload, as the poller does. */
const apply = (id: string, payload: unknown) => {
  const data = createLmuRestData();
  const applied: string[] = [];
  taskById(id).outputs.forEach((output) => {
    const value = output.parse(payload);
    if (value === undefined) return;
    output.apply(data, value);
    applied.push(output.id);
  });
  return { data, applied };
};

describe('at', () => {
  it('walks a key path', () => {
    expect(at({ a: { b: { c: 7 } } }, ['a', 'b', 'c'])).toBe(7);
  });

  it('gives up rather than throwing on a missing or non-object link', () => {
    expect(at({ a: 1 }, ['a', 'b'])).toBeUndefined();
    expect(at({}, ['a', 'b', 'c'])).toBeUndefined();
    expect(at(null, ['a'])).toBeUndefined();
    expect(at(undefined, ['a'])).toBeUndefined();
    expect(at('a string', ['length'])).toBeUndefined();
  });

  it('returns the payload itself for an empty path', () => {
    expect(at({ a: 1 }, [])).toEqual({ a: 1 });
  });
});

describe('finiteNumber', () => {
  it('accepts only finite numbers', () => {
    expect(finiteNumber(0)).toBe(0);
    expect(finiteNumber(-1.5)).toBe(-1.5);
  });

  it('rejects everything else, including numeric strings', () => {
    // A numeric string would otherwise reach a telemetry cell typed number.
    [NaN, Infinity, -Infinity, '12', '', null, undefined, {}, [], true].forEach(
      (value) => expect(finiteNumber(value)).toBeUndefined()
    );
  });
});

describe('pitstop-estimate task', () => {
  it('reads the stop and repair estimates', () => {
    const { data, applied } = apply(
      'pitstop-estimate',
      pitstopEstimateFixture()
    );

    expect(data.cells.pitStopTime?.value[0]).toBe(32.5);
    expect(data.cells.repairTime?.value[0]).toBe(12.25);
    expect(applied).toEqual(['pitStopTime', 'repairTime']);
  });

  it('is a repeating task, since the estimate moves with damage', () => {
    expect(taskById('pitstop-estimate').mode).toBe('repeat');
  });

  it('writes nothing to the session, so it cannot force a republish', () => {
    // Everything here is on the ungated telemetry path by design -- a session
    // target would rebuild the whole snapshot on every poll.
    taskById('pitstop-estimate').outputs.forEach((output) =>
      expect(output.target).toBe('telemetry')
    );
  });

  it('applies nothing when the keys are missing', () => {
    const { data, applied } = apply('pitstop-estimate', {});

    expect(applied).toEqual([]);
    expect(data.cells.pitStopTime).toBeUndefined();
  });

  it('applies only what it recognises from a partial payload', () => {
    const { data, applied } = apply('pitstop-estimate', { total: 20 });

    expect(data.cells.pitStopTime?.value[0]).toBe(20);
    expect(data.cells.repairTime).toBeUndefined();
    expect(applied).toEqual(['pitStopTime']);
  });

  it('survives a wholesale garbage payload without throwing', () => {
    // LMU's shapes change between builds; a surprise must cost one missing
    // property, not a dead poller.
    [
      { error: 'nope' },
      null,
      undefined,
      'a string',
      42,
      [],
      { total: 'soon', damage: null },
      { total: { nested: 1 } },
    ].forEach((payload) => {
      expect(() => apply('pitstop-estimate', payload)).not.toThrow();
      expect(apply('pitstop-estimate', payload).applied).toEqual([]);
    });
  });
});

describe('LMU_REST_TASKS', () => {
  it('gives every task a distinct id and a sane interval', () => {
    const ids = LMU_REST_TASKS.map((task) => task.id);
    expect(new Set(ids).size).toBe(ids.length);
    LMU_REST_TASKS.forEach((task) => {
      expect(task.baseIntervalMs).toBeGreaterThan(0);
      expect(task.path.startsWith('/rest/')).toBe(true);
      expect(task.outputs.length).toBeGreaterThan(0);
    });
  });

  it('gives every output a distinct id within its task', () => {
    LMU_REST_TASKS.forEach((task) => {
      const ids = task.outputs.map((output) => output.id);
      expect(new Set(ids).size).toBe(ids.length);
    });
  });
});

describe('repair-and-refuel task', () => {
  it('reads wear and damage from the wearables block', () => {
    const { data } = apply('repair-and-refuel', repairAndRefuelFixture());

    expect(data.cells.aeroDamage?.value[0]).toBe(0.12);
    // LF, RF, LR, RR -- LMU's order and this repo's are the same, so there is
    // no remapping here and nobody should add one.
    expect(data.cells.brakeWear?.value).toEqual([0.9, 0.88, 0.95, 0.94]);
    expect(data.cells.suspensionDamage?.value).toEqual([1, 1, 0.97, 1]);
  });

  it('reads a fuel target in litres and flags it as fuel', () => {
    const { data } = apply('repair-and-refuel', repairAndRefuelFixture());

    expect(data.cells.refuelTarget?.value[0]).toBe(45);
    expect(data.cells.refuelTargetIsVirtualEnergy?.value[0]).toBe(false);
  });

  it('converts a gallon target to litres', () => {
    const payload = repairAndRefuelFixture();
    payload.pitMenu.pitMenu[1].settings = [{ text: '+12.5 gal' }];
    payload.pitMenu.pitMenu[1].currentSetting = 0;

    const { data } = apply('repair-and-refuel', payload);

    // 12.5 US gallons at 3.7854118 L/gal.
    expect(data.cells.refuelTarget?.value[0]).toBeCloseTo(47.32, 2);
    expect(data.cells.refuelTargetIsVirtualEnergy?.value[0]).toBe(false);
  });

  it('reads a virtual-energy target as a percentage and flags it', () => {
    // An energy-limited car. The flag is the only thing distinguishing 78%
    // from 78 litres, so it has to travel with the number.
    const { data } = apply(
      'repair-and-refuel',
      repairAndRefuelVirtualEnergyFixture()
    );

    expect(data.cells.refuelTarget?.value[0]).toBe(78);
    expect(data.cells.refuelTargetIsVirtualEnergy?.value[0]).toBe(true);
  });

  it('prefers virtual energy when the menu offers both', () => {
    // The VE fixture also carries a FUEL entry; VE comes first and wins,
    // matching how the sim presents an energy-limited car.
    const { data } = apply(
      'repair-and-refuel',
      repairAndRefuelVirtualEnergyFixture()
    );

    expect(data.cells.refuelTargetIsVirtualEnergy?.value[0]).toBe(true);
  });

  it('sends maxVirtualEnergy to the session, not to telemetry', () => {
    // A per-car constant. On telemetry it would force a session rebuild on
    // every one of these 5 Hz polls.
    const { data } = apply('repair-and-refuel', repairAndRefuelFixture());

    expect(data.session.maxVirtualEnergy).toBe(100);
    const output = LMU_REST_TASKS.find(
      (task) => task.id === 'repair-and-refuel'
    )?.outputs.find((o) => o.id === 'maxVirtualEnergy');
    expect(output?.target).toBe('session');
  });

  it('sends the tank size to the session as well', () => {
    // The pit screen states the tank outright, which is the one source for it
    // that is not an inference.
    const { data } = apply('repair-and-refuel', repairAndRefuelFixture());

    expect(data.session.maxFuel).toBe(120);
  });

  it('leaves the tank unset when the payload has no fuelInfo', () => {
    const payload = repairAndRefuelFixture() as Record<string, unknown>;
    delete payload.fuelInfo;

    const { data } = apply('repair-and-refuel', payload);

    expect(data.session.maxFuel).toBeUndefined();
  });

  it('rejects a corner array that is not exactly four long', () => {
    // Publishing three would leave a consumer indexing corner 3 with
    // undefined, which is worse than publishing nothing.
    const payload = repairAndRefuelFixture();
    payload.wearables.brakes = [0.9, 0.88, 0.95];

    const { data } = apply('repair-and-refuel', payload);

    expect(data.cells.brakeWear).toBeUndefined();
    expect(data.cells.suspensionDamage?.value).toHaveLength(4);
  });

  it('rejects a corner array holding a non-number', () => {
    const payload = repairAndRefuelFixture();
    payload.wearables.brakes = [0.9, 0.88, 0.95, null] as number[];

    expect(
      apply('repair-and-refuel', payload).data.cells.brakeWear
    ).toBeUndefined();
  });

  it('ignores a fuel entry whose text holds no number', () => {
    const payload = repairAndRefuelFixture();
    payload.pitMenu.pitMenu[1].settings = [{ text: 'No Change' }];
    payload.pitMenu.pitMenu[1].currentSetting = 0;

    const { data } = apply('repair-and-refuel', payload);

    expect(data.cells.refuelTarget).toBeUndefined();
  });

  it('ignores a fuel entry whose index is out of range', () => {
    const payload = repairAndRefuelFixture();
    payload.pitMenu.pitMenu[1].currentSetting = 99;

    const { data } = apply('repair-and-refuel', payload);

    expect(data.cells.refuelTarget).toBeUndefined();
  });

  it('survives a garbage payload without throwing', () => {
    [
      { error: 'nope' },
      null,
      'string',
      { pitMenu: 7 },
      { wearables: [] },
    ].forEach((payload) => {
      expect(() => apply('repair-and-refuel', payload)).not.toThrow();
    });
  });
});

describe('sessions task', () => {
  it('reads the session settings LMU nests under currentValue', () => {
    const { data } = apply('sessions', sessionsFixture());

    expect(data.session.timeScale).toBe(6);
    expect(data.session.privateQualifying).toBe(true);
  });

  it.each([
    ['off', 0],
    ['default', 2],
  ])('does not read private qualifying at %s as private', (_, currentValue) => {
    const { data } = apply('sessions', {
      ...sessionsFixture(),
      SESSSET_private_qual: { currentValue },
    });

    expect(data.session.privateQualifying).toBe(false);
  });

  it('counts a repeated setting as unchanged, so a burst republishes nothing', () => {
    const { data } = apply('sessions', sessionsFixture());
    const unchanged = (session: ReturnType<typeof createLmuRestData>) =>
      taskById('sessions').outputs.map((output) =>
        output.unchanged?.(session, output.parse(sessionsFixture()))
      );

    expect(unchanged(data)).toEqual([true, true]);
    expect(unchanged(createLmuRestData())).toEqual([false, false]);
  });

  it('is fetched in a burst at each new session, not once per track', () => {
    expect(LMU_REST_TASKS.find((task) => task.id === 'sessions')?.mode).toBe(
      'burst'
    );
  });

  it('targets the session, so it forces a republish', () => {
    // These only reach widgets through the session snapshot, which is gated by
    // the signature -- so a telemetry target here would never be published.
    expect(
      new Set(taskById('sessions').outputs.map((output) => output.target))
    ).toEqual(new Set(['session']));
  });

  it('applies nothing for a payload missing the settings', () => {
    expect(apply('sessions', { other: 1 }).applied).toEqual([]);
  });
});

describe('sessions-weather task', () => {
  it('reads five forecast points per session type', () => {
    const { data } = apply('sessions-weather', weatherFixture());

    expect(data.session.forecast?.practice).toHaveLength(5);
    expect(data.session.forecast?.qualify).toHaveLength(5);
    expect(data.session.forecast?.race).toHaveLength(5);
  });

  it('spaces the points evenly across the session', () => {
    const { data } = apply('sessions-weather', weatherFixture());

    expect(data.session.forecast?.race?.map((n) => n.start)).toEqual([
      0, 0.2, 0.4, 0.6, 0.8,
    ]);
  });

  it('normalises rain chance from a percentage to a fraction', () => {
    // So no consumer has to know which convention it arrived in.
    const { data } = apply('sessions-weather', weatherFixture());
    const race = data.session.forecast?.race ?? [];

    expect(race[0].rainChance).toBeCloseTo(0.3, 5);
    expect(race[2].rainChance).toBe(1);
  });

  it('clamps a rain chance outside 0..100', () => {
    const payload = weatherFixture();
    payload.RACE.START.WNV_RAIN_CHANCE.currentValue = 150;
    payload.RACE.NODE_25.WNV_RAIN_CHANCE.currentValue = -20;

    const { data } = apply('sessions-weather', payload);
    const race = data.session.forecast?.race ?? [];

    expect(race[0].rainChance).toBe(1);
    expect(race[1].rainChance).toBe(0);
  });

  it('keeps temperature and sky type as reported', () => {
    const { data } = apply('sessions-weather', weatherFixture());
    const race = data.session.forecast?.race ?? [];

    expect(race[2].temperature).toBe(18);
    expect(race[2].skyType).toBe(5);
  });

  it('rejects a partial forecast rather than publishing a cliff', () => {
    // Four points rendered as five would read as a sudden change at the end.
    const payload = weatherFixture() as Record<string, unknown>;
    delete (payload.RACE as Record<string, unknown>).FINISH;

    const { data } = apply('sessions-weather', payload);

    expect(data.session.forecast?.race).toBeUndefined();
    // The other session types are independent and still land.
    expect(data.session.forecast?.practice).toHaveLength(5);
  });

  it('survives a garbage payload without throwing', () => {
    [{ RACE: 7 }, null, 'nope', {}].forEach((payload) => {
      expect(() => apply('sessions-weather', payload)).not.toThrow();
    });
  });
});

describe('car-setup-overview task', () => {
  it('reads the fuel ratio from the garage setup', () => {
    const { data } = apply('car-setup-overview', carSetupOverviewFixture());

    expect(data.session.fuelRatio).toBeCloseTo(0.83, 5);
  });

  it('reads the displayed number, not the slider index', () => {
    // VM_FUEL_LEVEL carries both: stringValue "0.83" is the ratio, value 82 is
    // where the slider sits. Reading the latter would be wrong by ~100x.
    const { data } = apply('car-setup-overview', carSetupOverviewFixture());

    expect(data.session.fuelRatio).not.toBe(82);
    expect(data.session.fuelRatio).toBeLessThan(2);
  });

  it('relates virtual energy to litres, which is the point of it', () => {
    // The fixture mirrors a real payload: 23% at 0.83 L/% is 19.1 L, the
    // figure the garage shows for fuel capacity.
    const { data } = apply('car-setup-overview', carSetupOverviewFixture());
    const ratio = data.session.fuelRatio ?? 0;

    expect(23 * ratio).toBeCloseTo(19.1, 1);
  });

  it('targets the session, since a setup value is not per-frame', () => {
    expect(
      new Set(
        taskById('car-setup-overview').outputs.map((output) => output.target)
      )
    ).toEqual(new Set(['session']));
  });

  it('repeats, because a setup can be edited mid-session', () => {
    // A one-shot would go stale the moment the player changed the slider.
    expect(
      LMU_REST_TASKS.find((t) => t.id === 'car-setup-overview')?.mode
    ).toBe('repeat');
  });

  it('applies nothing when the setup key is absent', () => {
    expect(
      apply('car-setup-overview', { carSetup: { garageValues: {} } }).applied
    ).toEqual([]);
  });

  it('ignores a non-numeric setup string', () => {
    const payload = {
      carSetup: {
        garageValues: { VM_FUEL_LEVEL: { stringValue: 'Non-adjustable' } },
      },
    };

    expect(apply('car-setup-overview', payload).applied).toEqual([]);
  });

  it('survives a garbage payload without throwing', () => {
    [
      { carSetup: 7 },
      null,
      'nope',
      {},
      { carSetup: { garageValues: 3 } },
    ].forEach((payload) => {
      expect(() => apply('car-setup-overview', payload)).not.toThrow();
    });
  });
});

describe('car-setup-overview fuel slider maximum', () => {
  it('reads maxValue, which is the LMGTE tank in litres', () => {
    const { data } = apply('car-setup-overview', carSetupOverviewFixture());

    expect(data.session.fuelLevelMax).toBe(120);
  });

  it('keeps it distinct from the ratio', () => {
    // Two numbers from one node, meaning different things: 0.83 L per percent
    // and a 120 L bound. Crossing them over is wrong by about a hundred times.
    const { data } = apply('car-setup-overview', carSetupOverviewFixture());

    expect(data.session.fuelRatio).toBeCloseTo(0.83, 5);
    expect(data.session.fuelLevelMax).toBe(120);
  });

  it('applies nothing when maxValue is absent', () => {
    const payload = {
      carSetup: { garageValues: { VM_FUEL_LEVEL: { stringValue: '0.83' } } },
    };

    const { data } = apply('car-setup-overview', payload);

    expect(data.session.fuelRatio).toBeCloseTo(0.83, 5);
    expect(data.session.fuelLevelMax).toBeUndefined();
  });
});

describe('pitstop-estimate penalty seconds', () => {
  it('reads the penalty time, which is the only thing naming the penalty', () => {
    // 0 with a drive-through outstanding, 10 with a stop-go. Observed live.
    const { data } = apply('pitstop-estimate', {
      ...pitstopEstimateFixture(),
      penalties: 10,
    });
    expect(data.cells.penaltySeconds?.value).toEqual([10]);
  });

  it('keeps a zero, which is what a drive-through looks like', () => {
    // Not treated as absent: zero seconds with a penalty outstanding is the
    // drive-through case, so it has to survive the parser.
    const { data, applied } = apply('pitstop-estimate', {
      ...pitstopEstimateFixture(),
      penalties: 0,
    });
    expect(applied).toContain('penaltySeconds');
    expect(data.cells.penaltySeconds?.value).toEqual([0]);
  });

  it('stays a telemetry cell, so it cannot force a session republish', () => {
    // The poller bumps the REST revision on every successful parse of a
    // session-targeted output, and this endpoint polls at 1 Hz -- which would
    // rebuild and rebroadcast the whole session snapshot every second.
    const output = taskById('pitstop-estimate').outputs.find(
      (o) => o.id === 'penaltySeconds'
    );
    expect(output?.target).toBe('telemetry');
  });

  it('applies nothing when the field is missing', () => {
    const { applied } = apply('pitstop-estimate', { total: 5 });
    expect(applied).not.toContain('penaltySeconds');
  });
});

describe('tire-management task', () => {
  it('reads the compounds in the order the sim indexes them', () => {
    const { data } = apply('tire-management', tireManagementFixture());
    expect(data.session.tireCompounds).toEqual([
      'Hard',
      'Medium',
      'Soft',
      'Wet',
    ]);
  });

  it('keeps a hole as a hole, so position stays the compound index', () => {
    // Filtering an unparseable entry out would renumber every compound after
    // it, and mislabel every car on one.
    const { data } = apply('tire-management', {
      optimalCompoundConditions: {
        compounds: [{ type: 'Hard' }, { notAType: 1 }, { type: 'Soft' }],
      },
    });
    expect(data.session.tireCompounds).toEqual(['Hard', '', 'Soft']);
  });

  it('targets the session, not telemetry', () => {
    // The catalogue reaches widgets through the session snapshot; a telemetry
    // target would rebuild the session on every poll.
    taskById('tire-management').outputs.forEach((output) =>
      expect(output.target).toBe('session')
    );
  });

  it('is fetched once per activation, since a session cannot change it', () => {
    expect(taskById('tire-management').mode).toBe('once');
  });

  it('applies nothing for a payload it does not recognise', () => {
    expect(apply('tire-management', { other: 1 }).applied).toEqual([]);
    expect(
      apply('tire-management', {
        optimalCompoundConditions: { compounds: 'nope' },
      }).applied
    ).toEqual([]);
    // Every entry unparseable is the same as no catalogue: leave the previous
    // one alone rather than wiping it with a list of empty strings.
    expect(
      apply('tire-management', {
        optimalCompoundConditions: { compounds: [{}, {}] },
      }).applied
    ).toEqual([]);
  });
});

describe('multiplayer-teams task', () => {
  const output = () => {
    const found = taskById('multiplayer-teams').outputs.find(
      (candidate) => candidate.id === 'nationalities'
    );
    if (!found) throw new Error('no nationalities output');
    return found;
  };

  it('polls only in bursts the bridge starts, two seconds apart for sixteen', () => {
    const task = taskById(LMU_TEAMS_TASK_ID);
    expect(task.path).toBe('/rest/multiplayer/teams');
    expect(task.mode).toBe('burst');
    expect(task.baseIntervalMs).toBe(2000);
    expect(task.burstMs).toBe(16_000);
  });

  it('applies the flags and badges it can read', () => {
    const { data } = apply('multiplayer-teams', {
      drivers: {
        'Jean Dupont': { nationality: 'FR', badge: 'sr-saint' },
        'Ana Kosova': { nationality: 'XKX' },
      },
    });
    expect(data.session.nationalities).toEqual({ 'Jean Dupont': 'FR' });
    expect(data.session.badges).toEqual({ 'Jean Dupont': 'sr-saint' });
  });

  it('treats a changed badge as a change even when every flag already holds', () => {
    const data = createLmuRestData();
    const first = output().parse({
      drivers: { 'Jean Dupont': { nationality: 'FR', badge: 'sr-clean' } },
    });
    output().apply(data, first);
    expect(data.session.badges).toEqual({ 'Jean Dupont': 'sr-clean' });

    const promoted = output().parse({
      drivers: { 'Jean Dupont': { nationality: 'FR', badge: 'sr-saint' } },
    });
    expect(output().unchanged?.(data, promoted)).toBe(false);
    output().apply(data, promoted);
    expect(data.session.badges).toEqual({ 'Jean Dupont': 'sr-saint' });

    const settled = output().parse({
      drivers: { 'Jean Dupont': { nationality: 'FR', badge: 'sr-saint' } },
    });
    expect(output().unchanged?.(data, settled)).toBe(true);
  });

  it('keeps retained flags when only a badge changes', () => {
    const data = createLmuRestData();
    data.session.nationalities = { 'Jean Dupont': 'FR' };
    const value = output().parse({
      drivers: { 'Jean Dupont': { nationality: '', badge: 'sr-saint' } },
    });

    expect(output().unchanged?.(data, value)).toBe(false);
    output().apply(data, value);
    expect(data.session.nationalities).toEqual({ 'Jean Dupont': 'FR' });
    expect(data.session.badges).toEqual({ 'Jean Dupont': 'sr-saint' });
  });

  it('keeps retained badges when a payload only reports flags', () => {
    const data = createLmuRestData();
    data.session.nationalities = { 'Jean Dupont': 'FR' };
    data.session.badges = { 'Jean Dupont': 'sr-saint' };
    const value = output().parse({
      drivers: { 'Jean Dupont': { nationality: 'BE' } },
    });

    expect(output().unchanged?.(data, value)).toBe(false);
    output().apply(data, value);
    expect(data.session.nationalities).toEqual({ 'Jean Dupont': 'BE' });
    expect(data.session.badges).toEqual({ 'Jean Dupont': 'sr-saint' });

    const settled = output().parse({
      drivers: { 'Jean Dupont': { nationality: 'BE' } },
    });
    expect(output().unchanged?.(data, settled)).toBe(true);
  });

  it('detects the last badge being removed', () => {
    const data = createLmuRestData();
    // The flag is already held, so only the badge can count as a change.
    data.session.nationalities = { 'Jean Dupont': 'FR' };
    data.session.badges = { 'Jean Dupont': 'sr-saint' };
    const value = output().parse({
      drivers: { 'Jean Dupont': { nationality: 'FR', badge: '' } },
    });

    expect(output().unchanged?.(data, value)).toBe(false);
    output().apply(data, value);
    expect(data.session.badges).toEqual({});
  });

  it('treats absent stored badges and incoming badges both empty as unchanged', () => {
    const data = createLmuRestData();
    const value = output().parse({
      drivers: { 'Jean Dupont': { nationality: 'FR' } },
    });

    expect(output().unchanged?.(data, value)).toBe(false); // flags arrived
    output().apply(data, value);
    const again = output().parse({
      drivers: { 'Jean Dupont': { nationality: 'FR' } },
    });
    expect(output().unchanged?.(data, again)).toBe(true);
  });

  it('reports each driver left without a flag, with what the sim sent', () => {
    const value = output().parse({
      drivers: {
        'Jean Dupont': { nationality: 'FR' },
        'Ana Kosova': { nationality: 'XKX' },
        'No Body': { nationality: '' },
      },
    });

    expect(output().report?.(value, undefined)).toBe(
      '[lmuRest] No country flag for "Ana Kosova" (XKX), "No Body" (empty); ' +
        '2 of 3 drivers have none'
    );
  });

  it('names only the drivers who were not already without a flag', () => {
    const before = output().parse({
      drivers: {
        'Jean Dupont': { nationality: 'FR' },
        'No Body': { nationality: '' },
      },
    });
    const after = output().parse({
      drivers: {
        'Jean Dupont': { nationality: 'FR' },
        'No Body': { nationality: '' },
        'New Comer': { nationality: '' },
      },
    });

    expect(output().report?.(before, before)).toBeUndefined();
    expect(output().report?.(after, before)).toBe(
      '[lmuRest] No country flag for "New Comer" (empty); ' +
        '2 of 3 drivers have none'
    );
  });

  it('does not count the admin entry of the server', () => {
    const value = output().parse({
      drivers: {
        'Jean Dupont': { nationality: 'FR' },
        Admin: { roles: ['Admin'], nationality: '' },
      },
    });
    expect(output().report?.(value, undefined)).toBeUndefined();
  });

  it('says nothing when every driver has a flag', () => {
    const value = output().parse({
      drivers: { 'Jean Dupont': { nationality: 'FR' } },
    });
    expect(output().report?.(value, undefined)).toBeUndefined();
  });

  it('republishes only when the flags themselves change', () => {
    // The body moves on every poll because isConnected flips; the flags do
    // not, and an unchanged set must not rebuild the session.
    const data = createLmuRestData();
    data.session.nationalities = { 'Jean Dupont': 'FR', 'Max Muster': 'DE' };
    const same = output().parse({
      drivers: {
        'Jean Dupont': { nationality: 'FR', isConnected: false },
        'Max Muster': { nationality: 'DE', isConnected: true },
      },
    });
    const gained = output().parse({
      drivers: {
        'Jean Dupont': { nationality: 'FR' },
        'Max Muster': { nationality: 'DE' },
        'New Comer': { nationality: 'IT' },
      },
    });
    const changed = output().parse({
      drivers: {
        'Jean Dupont': { nationality: 'BE' },
        'Max Muster': { nationality: 'DE' },
      },
    });

    expect(output().unchanged?.(data, same)).toBe(true);
    expect(output().unchanged?.(data, gained)).toBe(false);
    expect(output().unchanged?.(data, changed)).toBe(false);
    expect(output().unchanged?.(createLmuRestData(), same)).toBe(false);
  });

  it('still reports a payload with no flag at all, but keeps the old ones', () => {
    // Nothing to write, so the flags already held stay; the reason they are
    // not joined by these drivers' is still worth a line.
    const value = output().parse({
      drivers: { 'No Body': { nationality: '' } },
    });
    const data = createLmuRestData();
    data.session.nationalities = { 'Jean Dupont': 'FR' };

    expect(output().report?.(value, undefined)).toBe(
      '[lmuRest] No country flag for "No Body" (empty); 1 of 1 drivers have none'
    );
    expect(output().unchanged?.(data, value)).toBe(true);
  });
});

describe('game-state task', () => {
  const task = () => taskById('game-state');
  const stateOf = (payload: unknown) =>
    apply('game-state', payload).data.gameState;

  it('polls once a second, without backing off or giving up', () => {
    expect(task().path).toBe('/rest/sessions/GetGameState');
    expect(task().mode).toBe('repeat');
    expect(task().baseIntervalMs).toBe(1000);
    expect(task().maxIntervalMs).toBe(1000);
    expect(task().optional).toBe(true);
  });

  it('holds its last answer through two misses, not one', () => {
    // A single timeout behind another request on the one socket says nothing
    // about the player.
    expect(task().clearAfterFailures).toBe(3);
  });

  it('reads where the player is from MultiStintState', () => {
    expect(stateOf({ MultiStintState: 'DRIVING', inMonitor: false })).toBe(
      'driving'
    );
    expect(stateOf({ MultiStintState: 'PAUSED', inMonitor: false })).toBe(
      'paused'
    );
    expect(stateOf({ MultiStintState: 'MONITOR_MENU', inMonitor: true })).toBe(
      'monitor'
    );
    expect(
      stateOf({
        MultiStintState: 'END_OF_RACE_GRACE',
        gamePhase: 'GPHASE_CHECKERED',
        inMonitor: false,
      })
    ).toBe('driving');
  });

  it('reads the unavailable answer as out of any session', () => {
    expect(
      stateOf({
        status: 'unavailable',
        reason: 'Game is not in an active session',
        gameState: 'Setup',
      })
    ).toBe('notInSession');
  });

  it('reads a 404 as out of any game, and other failures as nothing', () => {
    const data = createLmuRestData();
    expect(task().answerFailure?.(data, { status: 404 })).toBe(true);
    expect(data.gameState).toBe('notInGame');

    const other = createLmuRestData();
    expect(task().answerFailure?.(other, { status: 500, body: '' })).toBe(
      false
    );
    expect(task().answerFailure?.(other, {})).toBe(false);
    expect(other.gameState).toBeUndefined();
  });

  it('forgets the state once the path stops answering', () => {
    const { data } = apply('game-state', { MultiStintState: 'DRIVING' });
    task().outputs.forEach((output) => output.clear?.(data));
    expect(data.gameState).toBeUndefined();
  });

  it('reports a MultiStintState it does not know, once, and reads no state', () => {
    const output = task().outputs[0];
    const value = output.parse({ MultiStintState: 'SPECTATING' });
    expect(stateOf({ MultiStintState: 'SPECTATING' })).toBeUndefined();
    expect(output.report?.(value, undefined)).toBe(
      '[lmuRest] Unrecognised GetGameState MultiStintState "SPECTATING"; ' +
        'reading in-car and in-session from shared memory'
    );
    expect(output.report?.(value, value)).toBeUndefined();
  });

  it('drops the last state for an answer of any other shape', () => {
    // A load screen answering something new must not leave the player in
    // the car for as long as it lasts.
    const data = createLmuRestData();
    data.gameState = 'driving';
    const output = task().outputs[0];
    output.apply(data, output.parse({ status: 'loading' }));
    expect(data.gameState).toBeUndefined();
  });

  it('knows the grace after the checkered flag, and does not report it', () => {
    const output = task().outputs[0];
    const value = output.parse({ MultiStintState: 'END_OF_RACE_GRACE' });
    expect(output.report?.(value, undefined)).toBeUndefined();
  });
});

describe('watch-focus task', () => {
  const focus = (payload: unknown) => {
    const { data, applied } = apply('watch-focus', payload);
    return { slot: data.cells.focusCarIdx?.value?.[0], applied };
  };

  it('reads the watched slot from the shape LMUTraceHUB names', () => {
    // `mID` is the scoring slot id, which is this app's CarIdx.
    expect(focus({ mID: 7 }).slot).toBe(7);
  });

  it('accepts the other spellings and a bare number', () => {
    // The shape is known from a string table, not a schema.
    expect(focus({ focusSlot: 3 }).slot).toBe(3);
    expect(focus({ slot: 3 }).slot).toBe(3);
    expect(focus({ id: 3 }).slot).toBe(3);
    expect(focus(3).slot).toBe(3);
    expect(focus({ mid: '3' }).slot).toBe(3);
  });

  it('keeps slot 0, which is a real car', () => {
    // A truthiness test here would drop the car in the first slot.
    expect(focus({ mID: 0 }).applied).toEqual(['focusCarIdx']);
    expect(focus({ mID: 0 }).slot).toBe(0);
  });

  it('takes -1 as a value, meaning nothing is focused', () => {
    // Not a parse failure: returning undefined would hold the last camera,
    // so leaving spectate would never hand the overlays back to the player.
    expect(focus({ mID: -1 }).applied).toEqual(['focusCarIdx']);
    expect(focus({ mID: -1 }).slot).toBe(-1);
  });

  it('leaves the previous value alone for anything it cannot read', () => {
    // The contract every parser here follows. A hiccup must not drop the
    // camera back to the player's empty slot mid-lap.
    for (const payload of [
      {},
      null,
      undefined,
      'focus',
      { mID: 'abc' },
      { mID: 1.5 },
      { mID: -2 },
      { mID: 104 },
      { mID: Number.NaN },
      { somethingElse: 3 },
    ]) {
      expect(focus(payload).applied).toEqual([]);
    }
  });

  it('polls often, because the camera moves on a keypress', () => {
    const task = taskById('watch-focus');
    expect(task.mode).toBe('repeat');
    expect(task.baseIntervalMs).toBeLessThanOrEqual(500);
  });

  it('lands in telemetry, so moving the camera is not a session rebuild', () => {
    expect(
      taskById('watch-focus').outputs.every((o) => o.target === 'telemetry')
    ).toBe(true);
  });
});

describe('watch-standings task', () => {
  const teams = (payload: unknown) => {
    const { data, applied } = apply('watch-standings', payload);
    return { names: data.session.teamNames, applied };
  };

  it('takes the team name the endpoint states, not the entry name', () => {
    // The whole reason this endpoint is polled: the entry name carries the
    // season, so parsing its prefix gives "Proton Competition 2026".
    expect(teams(watchStandingsFixture()).names).toEqual({
      5: 'Proton Competition',
      8: 'Vista AF Corse',
    });
  });

  it('takes the car number the session assigns, keyed by slotID', () => {
    // Online races assign 1..N by slot, which differs from the entry name's
    // livery number; the game shows the assigned one.
    const { data } = apply('watch-standings', watchStandingsFixture());
    expect(data.session.carNumbers).toEqual({ 5: '77', 8: '21' });
  });

  it('keeps the grid through a single miss, and clears it after three', () => {
    // One timeout on the shared socket must not flip every car number.
    expect(taskById('watch-standings').clearAfterFailures).toBe(3);
  });

  it('drops the last standings so a new event cannot reuse its grid data', () => {
    for (const output of taskById('watch-standings').outputs) {
      const data = createLmuRestData();
      output.apply(data, output.parse(watchStandingsFixture()));
      expect(
        output.id === 'teamNames'
          ? data.session.teamNames
          : data.session.carNumbers
      ).toBeDefined();
      output.clear?.(data);
      expect(data.session.teamNames).toBeUndefined();
      expect(data.session.carNumbers).toBeUndefined();
    }
  });

  it('keys by slotID, which is CarIdx', () => {
    // Confirmed by the spectator camera: /rest/watch/focus answers with a
    // slotID, and publishing it as CamCarIdx lands on the right car.
    expect(teams([{ slotID: 0, fullTeamName: ' Proton  ' }]).names).toEqual({
      0: 'Proton',
    });
  });

  it('skips an entry with no usable slot or team', () => {
    expect(
      teams([
        { slotID: 1 },
        { fullTeamName: 'B' },
        { slotID: 2, fullTeamName: '   ' },
        { slotID: -1, fullTeamName: 'C' },
        { slotID: 104, fullTeamName: 'D' },
        { slotID: 1.5, fullTeamName: 'E' },
        { slotID: '3', fullTeamName: 'F' },
        { slotID: 7, fullTeamName: 'G' },
      ]).names
    ).toEqual({ 7: 'G' });
  });

  it('survives a driver swap without a repoll', () => {
    // The point of keying by slot: a team runs a car, and the driver in it
    // changes at every stop of an endurance race. A name key would go stale
    // on each swap until the next poll.
    const out = output();
    const data = createLmuRestData();
    out.apply(data, out.parse(watchStandingsFixture()));

    const swapped = watchStandingsFixture();
    swapped[1].driverName = 'Someone Else';
    expect(out.unchanged?.(data, out.parse(swapped))).toBe(true);
    expect(data.session.teamNames?.[8]).toBe('Vista AF Corse');
  });

  it('leaves the previous answer alone for anything it cannot read', () => {
    // A build whose payload this does not recognise must not clear every
    // team name on the grid.
    for (const payload of [null, undefined, {}, [], 'standings', [1, 2, 3]]) {
      expect(teams(payload).applied).toEqual([]);
    }
  });

  const output = () => taskById('watch-standings').outputs[0];

  it('recognises the names it already holds', () => {
    // The body carries live positions, so it differs on every poll. A session
    // target that claimed a change each time would rebuild the whole snapshot
    // and broadcast it every ten seconds.
    const out = output();
    const data = createLmuRestData();

    const first = out.parse(watchStandingsFixture());
    expect(out.unchanged?.(data, first)).toBe(false);
    out.apply(data, first);

    expect(out.unchanged?.(data, out.parse(watchStandingsFixture()))).toBe(
      true
    );
  });

  it('sees a team being renamed as a change', () => {
    const out = output();
    const data = createLmuRestData();
    out.apply(data, out.parse(watchStandingsFixture()));

    const renamed = watchStandingsFixture();
    renamed[0].fullTeamName = 'Proton Racing';
    expect(out.unchanged?.(data, out.parse(renamed))).toBe(false);
  });

  it('sees a car joining as a change', () => {
    // The case a key-by-key comparison alone would miss, and the one that
    // matters: every slot already held still matches, so only the count says
    // a car has appeared. Without that, a mid-session joiner would never get
    // a team name.
    const out = output();
    const data = createLmuRestData();
    out.apply(data, out.parse(watchStandingsFixture()));

    const joined = [
      ...watchStandingsFixture(),
      { slotID: 11, driverName: 'Late Arrival', fullTeamName: 'Iron Lynx' },
    ];
    const parsed = out.parse(joined);
    expect(out.unchanged?.(data, parsed)).toBe(false);

    out.apply(data, parsed);
    expect(data.session.teamNames?.[11]).toBe('Iron Lynx');
  });

  it('sees a car leaving as a change', () => {
    const out = output();
    const data = createLmuRestData();
    out.apply(data, out.parse(watchStandingsFixture()));

    const shorter = watchStandingsFixture().slice(0, 1);
    expect(out.unchanged?.(data, out.parse(shorter))).toBe(false);
  });

  it('polls slowly, because the body moves every time', () => {
    // The hash compare cannot help here, so every poll pays for a JSON.parse
    // of the whole field. How often is the only lever.
    expect(taskById('watch-standings').baseIntervalMs).toBeGreaterThanOrEqual(
      5000
    );
  });

  it('is optional, so it keeps probing until a session is live', () => {
    expect(taskById('watch-standings').optional).toBe(true);
  });
});
