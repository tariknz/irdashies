import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { League } from '@irdashies/types';

let userData: string;
vi.mock('electron', () => ({ app: { getPath: () => userData } }));

const cup: League = {
  id: 'cup',
  name: 'Cup',
  classes: [{ id: 'pro', name: 'Pro', color: '#ff0000', speed: 2 }],
  rules: [
    {
      id: 'r',
      conditions: [{ type: 'driver', value: '#7' }],
      classId: 'pro',
      nickname: 'Seven',
    },
  ],
  ignoreRules: [],
  fallback: 'sim',
};

const load = async () => {
  const storage = await import('./leagueSettings');
  await storage.initializeLeagueSettings();
  return storage;
};

describe('league storage', () => {
  beforeEach(async () => {
    vi.resetModules();
    userData = await fs.mkdtemp(join(tmpdir(), 'irdashies-leagues-'));
  });

  afterEach(async () => {
    await fs.rm(userData, { recursive: true, force: true });
  });

  it('starts without leagues', async () => {
    const { getLeagueLibrary, peekLegacyLeagueSelection } = await load();
    expect(getLeagueLibrary()).toEqual([]);
    expect(peekLegacyLeagueSelection()).toBeUndefined();
  });

  it('saves only the leagues to leagues.json and reads them back', async () => {
    const { saveLeagueLibrary, flushLeagueSettings } = await load();
    await expect(saveLeagueLibrary([cup])).resolves.toEqual([cup]);
    await flushLeagueSettings();
    expect(
      JSON.parse(await fs.readFile(join(userData, 'leagues.json'), 'utf8'))
    ).toEqual({ leagues: [cup] });

    vi.resetModules();
    expect((await load()).getLeagueLibrary()).toEqual([cup]);
  });

  it('keeps the league mode an older file kept until it is cleared', async () => {
    await fs.writeFile(
      join(userData, 'leagues.json'),
      JSON.stringify({ enabled: true, activeLeagueId: 'cup', leagues: [cup] })
    );
    const { getLeagueLibrary, peekLegacyLeagueSelection, flushLeagueSettings } =
      await load();
    expect(getLeagueLibrary()).toEqual([cup]);
    const legacy = { enabled: true, leagueId: 'cup' };
    expect(peekLegacyLeagueSelection()).toEqual(legacy);
    expect(peekLegacyLeagueSelection()).toEqual(legacy);

    await flushLeagueSettings();
    vi.resetModules();
    const reloaded = await load();
    expect(reloaded.peekLegacyLeagueSelection()).toEqual(legacy);
    reloaded.clearLegacyLeagueSelection();
    expect(reloaded.peekLegacyLeagueSelection()).toBeUndefined();
    await reloaded.flushLeagueSettings();
    vi.resetModules();
    expect((await load()).peekLegacyLeagueSelection()).toBeUndefined();
  });

  it('rejects invalid leagues and keeps what was saved', async () => {
    await fs.writeFile(
      join(userData, 'leagues.json'),
      JSON.stringify({ leagues: [cup] })
    );
    const { saveLeagueLibrary, getLeagueLibrary } = await load();
    await expect(saveLeagueLibrary('nope')).rejects.toThrow(
      'Invalid league settings'
    );
    expect(getLeagueLibrary()).toEqual([cup]);
  });

  it('reads a damaged file as no leagues', async () => {
    await fs.writeFile(join(userData, 'leagues.json'), '{not json');
    expect((await load()).getLeagueLibrary()).toEqual([]);
  });
});
