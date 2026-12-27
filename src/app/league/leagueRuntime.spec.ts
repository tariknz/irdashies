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

  describe('in a saved iRacing replay', () => {
    const classLeague: League = {
      ...league,
      rules: [
        {
          id: 'gt4',
          conditions: [{ type: 'carClass', value: 'GT4' }],
          classId: 'pro',
        },
      ],
    };
    const classSettings = (enabled: boolean): LeagueSettings => ({
      enabled,
      activeLeagueId: 'l',
      leagues: [classLeague],
    });
    // What a replay keeps: the class id, with the name and speed blanked.
    const replaySession = () =>
      ({
        WeekendInfo: { SimMode: 'replay' },
        DriverInfo: {
          DriverCarIdx: 0,
          Drivers: [
            {
              CarIdx: 0,
              CarNumber: '7',
              CarClassID: 2268,
              CarClassShortName: '',
              CarClassRelSpeed: 0,
              UserName: 'A',
            },
          ],
        },
        SessionInfo: { Sessions: [] },
      }) as unknown as Session;

    it('matches Car class rules on the class names from the catalog', () => {
      setLeagueSettings(classSettings(true));
      const adapter = createLeagueAdapter({ fillCarClasses: true });
      const leagueSession = adapter.session(replaySession());

      expect(leagueSession.DriverInfo.Drivers[0]).toMatchObject({
        CarClassID: LEAGUE_CLASS_ID_BASE,
        SimCarClassShortName: 'GT4 Class',
      });
      expect(simSessionOf(leagueSession).DriverInfo.Drivers[0]).toMatchObject({
        CarClassShortName: 'GT4 Class',
        CarClassRelSpeed: 49,
      });
    });

    it('shows the catalog names when no rule changes the car', () => {
      setLeagueSettings({
        ...classSettings(true),
        leagues: [{ ...classLeague, rules: [] }],
      });
      const adapter = createLeagueAdapter({ fillCarClasses: true });
      expect(
        adapter.session(replaySession()).DriverInfo.Drivers[0].CarClassShortName
      ).toBe('GT4 Class');
    });

    it('changes nothing while league mode is off', () => {
      setLeagueSettings(classSettings(false));
      const adapter = createLeagueAdapter({ fillCarClasses: true });
      const raw = replaySession();
      expect(adapter.session(raw)).toBe(raw);
    });

    it('leaves classes alone for a source that does not ask for it', () => {
      setLeagueSettings(classSettings(true));
      const adapter = createLeagueAdapter();
      const driver = adapter.session(replaySession()).DriverInfo.Drivers[0];
      expect(driver.CarClassID).toBe(2268);
      expect(driver.CarClassShortName).toBe('');
    });
  });
});
