import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  EMPTY_LEAGUE_SETTINGS,
  LEAGUE_CLASS_ID_BASE,
  type League,
  type LeagueSettings,
  type Session,
  type Telemetry,
} from '@irdashies/types';
import { createLeagueAdapter, setLeagueSettings } from './leagueRuntime';
import { simSessionOf } from './simSession';

const league: League = {
  id: 'l',
  name: 'League',
  classes: [{ id: 'pro', name: 'Pro', color: '#ff0000', speed: 2 }],
  rules: [
    {
      id: 'r',
      conditions: [{ type: 'driver', value: '#7' }],
      classId: 'pro',
    },
  ],
  ignoreRules: [],
  fallback: 'sim',
};

const settings = (enabled: boolean): LeagueSettings => ({
  enabled,
  activeLeagueId: 'l',
  leagues: [league],
});

const rawSession = () =>
  ({
    DriverInfo: {
      DriverCarIdx: 1,
      Drivers: [
        { CarIdx: 0, CarNumber: '7', CarClassID: 5, UserName: 'A' },
        { CarIdx: 1, CarNumber: '8', CarClassID: 5, UserName: 'B' },
      ],
    },
    SessionInfo: { Sessions: [] },
  }) as unknown as Session;

afterEach(() => setLeagueSettings(EMPTY_LEAGUE_SETTINGS));

describe('createLeagueAdapter', () => {
  it('passes sessions and frames through while league mode is off', () => {
    setLeagueSettings(settings(false));
    const adapter = createLeagueAdapter();
    const raw = rawSession();
    expect(adapter.session(raw)).toBe(raw);
    const frame = {
      CarIdxClass: { value: [5, 5] },
      CarIdxPosition: { value: [1, 2] },
    } as unknown as Telemetry;
    const cell = frame.CarIdxClass;
    adapter.frame(frame);
    expect(frame.CarIdxClass).toBe(cell);
  });

  it('applies the active league and reuses the result for the same session', () => {
    setLeagueSettings(settings(true));
    const adapter = createLeagueAdapter();
    const raw = rawSession();
    const first = adapter.session(raw);
    expect(first.DriverInfo.Drivers[0].CarClassID).toBe(LEAGUE_CLASS_ID_BASE);
    expect(adapter.session(raw)).toBe(first);
    const frame = {
      CarIdxClass: { value: [5, 5] },
      CarIdxPosition: { value: [2, 1] },
    } as unknown as Telemetry;
    adapter.frame(frame);
    expect(frame.CarIdxClass.value).toEqual([LEAGUE_CLASS_ID_BASE, 5]);
    expect(frame.CarIdxClassPosition.value).toEqual([1, 1]);
  });

  it('remembers the sim session behind each league session', () => {
    setLeagueSettings(settings(true));
    const adapter = createLeagueAdapter();
    const raw = rawSession();
    const leagueSession = adapter.session(raw);
    expect(leagueSession).not.toBe(raw);
    expect(simSessionOf(leagueSession)).toBe(raw);
    expect(simSessionOf(raw)).toBe(raw);
  });

  it('stops rewriting frames after a reset until the next session', () => {
    setLeagueSettings(settings(true));
    const adapter = createLeagueAdapter();
    const raw = rawSession();
    const first = adapter.session(raw);
    adapter.reset();
    const frame = {
      CarIdxClass: { value: [5, 5] },
      CarIdxPosition: { value: [2, 1] },
    } as unknown as Telemetry;
    const cell = frame.CarIdxClass;
    adapter.frame(frame);
    expect(frame.CarIdxClass).toBe(cell);
    const again = adapter.session(raw);
    expect(again).not.toBe(first);
    expect(again.DriverInfo.Drivers[0].CarClassID).toBe(LEAGUE_CLASS_ID_BASE);
  });

  it('notifies on a change to the league in force only', () => {
    const adapter = createLeagueAdapter();
    const onChange = vi.fn();
    const unsubscribe = adapter.onChange(onChange);
    setLeagueSettings(settings(true));
    expect(onChange).toHaveBeenCalledOnce();
    setLeagueSettings({
      ...settings(true),
      leagues: [league, { ...league, id: 'other', name: 'Other' }],
    });
    expect(onChange).toHaveBeenCalledOnce();
    const raw = rawSession();
    const before = adapter.session(raw);
    setLeagueSettings(settings(false));
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(adapter.session(raw)).not.toBe(before);
    expect(adapter.session(raw)).toBe(raw);
    unsubscribe();
    setLeagueSettings(settings(true));
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('recompiles when the league in force has a new id, as its class keys change', () => {
    setLeagueSettings(settings(true));
    const adapter = createLeagueAdapter();
    const onChange = vi.fn();
    adapter.onChange(onChange);
    setLeagueSettings({
      ...settings(true),
      activeLeagueId: 'copy',
      leagues: [{ ...league, id: 'copy' }],
    });
    expect(onChange).toHaveBeenCalledOnce();
    expect(
      adapter.session(rawSession()).DriverInfo.Drivers[0].LeagueClassKey
    ).toBe('copy/pro');
  });
});
