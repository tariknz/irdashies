import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  normalizeLeagueSettings,
  type League,
  type LeagueBridge,
  type LeagueSettings as LeagueSettingsValue,
  type Session,
} from '@irdashies/types';
import { useLeagueStore, useSessionStore } from '@irdashies/context';
import { LeagueSettings } from './LeagueSettings';
import { LeagueModeLink } from '../../components/LeagueModeLink';

const league = (patch: Partial<League> = {}): League => ({
  id: 'sunday',
  name: 'Sunday Cup',
  classes: [],
  rules: [],
  ignoreRules: [],
  fallback: 'sim',
  ...patch,
});

const createBridge = (initial: LeagueSettingsValue) => {
  let current = initial;
  return {
    getSettings: vi.fn(async () => current),
    saveSettings: vi.fn(async (next: LeagueSettingsValue) => {
      current = normalizeLeagueSettings(next) ?? current;
      return current;
    }),
    exportLeague: vi.fn(async () => true),
    onSettingsChanged: vi.fn(() => () => undefined),
  } satisfies LeagueBridge;
};

const lastSaved = (bridge: ReturnType<typeof createBridge>) =>
  bridge.saveSettings.mock.calls.at(-1)?.[0] as LeagueSettingsValue;

beforeEach(() => {
  useLeagueStore.setState({ settings: null });
  useSessionStore.setState({ session: null });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('LeagueSettings', () => {
  it('creates a league and turns league mode on', async () => {
    const bridge = createBridge({
      enabled: false,
      activeLeagueId: null,
      leagues: [],
    });
    render(<LeagueSettings bridge={bridge} />);

    fireEvent.click(await screen.findByRole('button', { name: 'New league' }));
    await waitFor(() => expect(bridge.saveSettings).toHaveBeenCalledOnce());
    const created = lastSaved(bridge);
    expect(created.leagues).toHaveLength(1);
    expect(created.activeLeagueId).toBe(created.leagues[0].id);

    fireEvent.click(await screen.findByRole('switch', { name: 'League mode' }));
    await waitFor(() => expect(lastSaved(bridge).enabled).toBe(true));
  });

  it('saves edits after a pause rather than on every change', async () => {
    const bridge = createBridge({
      enabled: true,
      activeLeagueId: 'sunday',
      leagues: [league()],
    });
    render(<LeagueSettings bridge={bridge} />);
    const name = await screen.findByRole('textbox', { name: 'League name' });
    vi.useFakeTimers();

    fireEvent.change(name, { target: { value: 'Sunday Cu' } });
    fireEvent.change(name, { target: { value: 'Sunday Cup 2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add class' }));
    expect(bridge.saveSettings).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });
    expect(bridge.saveSettings).toHaveBeenCalledOnce();
    const saved = lastSaved(bridge).leagues[0];
    expect(saved.name).toBe('Sunday Cup 2');
    expect(saved.classes).toHaveLength(1);
  });

  it('renames the league in the league field and switches league from its list', async () => {
    const bridge = createBridge({
      enabled: true,
      activeLeagueId: 'sunday',
      leagues: [league(), league({ id: 'monday', name: 'Monday Sprint' })],
    });
    render(<LeagueSettings bridge={bridge} />);

    const name = await screen.findByRole('textbox', { name: 'League name' });
    expect(name).toHaveValue('Sunday Cup');
    fireEvent.change(name, { target: { value: 'Sunday Cup Pro' } });
    await waitFor(() =>
      expect(lastSaved(bridge).leagues[0].name).toBe('Sunday Cup Pro')
    );

    fireEvent.click(screen.getByRole('button', { name: 'Choose a league' }));
    fireEvent.click(screen.getByRole('button', { name: 'Monday Sprint' }));
    await waitFor(() =>
      expect(lastSaved(bridge).activeLeagueId).toBe('monday')
    );
    expect(screen.getByRole('textbox', { name: 'League name' })).toHaveValue(
      'Monday Sprint'
    );
  });

  it("offers the session's sim classes for a car class condition", async () => {
    useSessionStore.setState({
      session: {
        DriverInfo: {
          Drivers: [
            { CarIdx: 0, CarClassShortName: 'GT3 Class', CarIsPaceCar: 0 },
            {
              CarIdx: 1,
              CarClassShortName: 'Pro',
              SimCarClassShortName: 'LMP2',
              CarIsPaceCar: 0,
            },
            { CarIdx: 2, CarClassShortName: 'Safety', CarIsPaceCar: 1 },
          ],
          LeagueHiddenDrivers: [
            { CarIdx: 3, CarClassShortName: 'GT3 Class', CarIsPaceCar: 0 },
          ],
        },
      } as unknown as Session,
    });
    const bridge = createBridge({
      enabled: true,
      activeLeagueId: 'sunday',
      leagues: [
        league({
          rules: [{ id: 'r', conditions: [{ type: 'driver', value: '' }] }],
        }),
      ],
    });
    const { container } = render(<LeagueSettings bridge={bridge} />);

    const matchOn = await screen.findByRole('combobox', { name: 'Match on' });
    expect(
      [...(matchOn as HTMLSelectElement).options].map((o) => o.textContent)
    ).toEqual([
      'Driver',
      'iRating',
      'Safety rating',
      'Car name',
      'Car class',
      'Car # range',
    ]);
    fireEvent.change(matchOn, { target: { value: 'carClass' } });
    const input = screen.getByRole('combobox', {
      name: 'Car class in the sim',
    });
    expect(input).toHaveAttribute(
      'placeholder',
      'Sim class regex, GT3, LMP2, GT.*'
    );
    const list = container.querySelector(
      `datalist#${CSS.escape(input.getAttribute('list') ?? '')}`
    );
    expect(
      [...(list?.querySelectorAll('option') ?? [])].map((o) => o.value)
    ).toEqual(['GT3 Class', 'LMP2']);

    fireEvent.change(input, { target: { value: 'GT3 Class' } });
    await waitFor(() =>
      expect(lastSaved(bridge).leagues[0].rules[0].conditions).toEqual([
        { type: 'carClass', value: 'GT3 Class' },
      ])
    );
    fireEvent.change(screen.getByRole('searchbox', { name: 'Find a rule' }), {
      target: { value: 'gt3' },
    });
    expect(
      screen.getByRole('combobox', { name: 'Car class in the sim' })
    ).toBeInTheDocument();

    fireEvent.change(screen.getByRole('searchbox', { name: 'Find a rule' }), {
      target: { value: '' },
    });
    fireEvent.change(
      screen.getByRole('combobox', { name: 'Car class in the sim' }),
      { target: { value: 'GT(' } }
    );
    expect(
      await screen.findByText(
        'Not a valid regular expression: this rule matches no car.'
      )
    ).toBeInTheDocument();
  });

  it('matches a car number range between two numbers', async () => {
    const bridge = createBridge({
      enabled: true,
      activeLeagueId: 'sunday',
      leagues: [
        league({
          rules: [{ id: 'r', conditions: [{ type: 'driver', value: '' }] }],
        }),
      ],
    });
    render(<LeagueSettings bridge={bridge} />);

    fireEvent.change(
      await screen.findByRole('combobox', { name: 'Match on' }),
      {
        target: { value: 'carNumberRange' },
      }
    );
    const lowest = screen.getByRole('spinbutton', {
      name: 'Lowest car number',
    });
    const highest = screen.getByRole('spinbutton', {
      name: 'Highest car number',
    });
    expect(lowest).toHaveAttribute('placeholder', '100');
    expect(highest).toHaveAttribute('placeholder', '199');
    expect(lowest.parentElement).toHaveTextContent(/between\s*and/);

    fireEvent.change(lowest, { target: { value: '100' } });
    fireEvent.change(highest, { target: { value: '199' } });
    await waitFor(() =>
      expect(lastSaved(bridge).leagues[0].rules[0].conditions).toEqual([
        { type: 'carNumberRange', min: 100, max: 199 },
      ])
    );
    fireEvent.change(highest, { target: { value: '' } });
    await waitFor(() =>
      expect(lastSaved(bridge).leagues[0].rules[0].conditions).toEqual([
        { type: 'carNumberRange', min: 100, max: null },
      ])
    );
  });

  it('starts a safety rating condition at 3.00 and offers classes with their color', async () => {
    const bridge = createBridge({
      enabled: true,
      activeLeagueId: 'sunday',
      leagues: [
        league({
          classes: [{ id: 'pro', name: 'Pro', color: '#ff0000', speed: 2 }],
          rules: [{ id: 'r', conditions: [{ type: 'driver', value: '' }] }],
        }),
      ],
    });
    render(<LeagueSettings bridge={bridge} />);

    fireEvent.change(
      await screen.findByRole('combobox', { name: 'Match on' }),
      {
        target: { value: 'safetyRating' },
      }
    );
    expect(
      screen.getByRole('spinbutton', { name: 'Safety rating' })
    ).toHaveValue(3);
    expect(
      (
        screen.getByRole('spinbutton', {
          name: 'Safety rating',
        }) as HTMLInputElement
      ).value
    ).toBe('3.00');

    const classButton = screen.getByRole('button', {
      name: 'Class for rule 1',
    });
    expect(classButton).toHaveTextContent('No class');
    fireEvent.click(classButton);
    const pro = screen.getByRole('button', { name: 'Pro' });
    expect(pro.querySelector('span[style]')).toHaveStyle({
      backgroundColor: '#ff0000',
    });
    fireEvent.click(pro);
    expect(classButton).toHaveTextContent('Pro');
    await waitFor(() =>
      expect(lastSaved(bridge).leagues[0].rules[0]).toMatchObject({
        classId: 'pro',
        conditions: [{ type: 'safetyRating', op: 'gt', value: 3 }],
      })
    );
  });

  it('lets the league hide your own car once the switch is off', async () => {
    const bridge = createBridge({
      enabled: true,
      activeLeagueId: 'sunday',
      leagues: [league()],
    });
    render(<LeagueSettings bridge={bridge} />);

    const own = await screen.findByRole('switch', {
      name: 'Never hide your own car',
    });
    expect(own).toHaveAttribute('aria-checked', 'true');
    expect(
      screen.getByText('Even if a rule or the fallback would hide it.')
    ).toBeInTheDocument();
    fireEvent.click(own);
    await waitFor(() =>
      expect(lastSaved(bridge).leagues[0].neverHideOwnCar).toBe(false)
    );

    fireEvent.click(
      screen.getByRole('switch', { name: 'Never hide your own car' })
    );
    await waitFor(() =>
      expect(lastSaved(bridge).leagues[0]).not.toHaveProperty('neverHideOwnCar')
    );
  });

  it('sets what happens when no rule matches from the class rules', async () => {
    const bridge = createBridge({
      enabled: true,
      activeLeagueId: 'sunday',
      leagues: [league()],
    });
    render(<LeagueSettings bridge={bridge} />);

    fireEvent.change(
      await screen.findByRole('combobox', {
        name: 'If no rule gives the car a class',
      }),
      { target: { value: 'ignore' } }
    );
    await waitFor(() =>
      expect(lastSaved(bridge).leagues[0].fallback).toBe('ignore')
    );
  });

  it('finds class rules by value, nickname or class name', async () => {
    const bridge = createBridge({
      enabled: true,
      activeLeagueId: 'sunday',
      leagues: [
        league({
          classes: [
            { id: 'pro', name: 'Pro', color: '#ff0000', speed: 2 },
            { id: 'am', name: 'Amateur', color: '#00ff00', speed: 1 },
          ],
          rules: [
            {
              id: 'a',
              conditions: [{ type: 'driver', value: 'Ann Racer' }],
              classId: 'pro',
            },
            {
              id: 'b',
              conditions: [{ type: 'driver', value: '#12' }],
              classId: 'am',
              nickname: 'Speedy',
            },
            {
              id: 'c',
              conditions: [
                { type: 'safetyRating', op: 'gt', value: 3.5 },
                { type: 'carName', pattern: 'porsche' },
              ],
            },
          ],
        }),
      ],
    });
    render(<LeagueSettings bridge={bridge} />);
    const search = await screen.findByRole('searchbox', {
      name: 'Find a rule',
    });
    const shownRules = () =>
      screen
        .queryAllByRole('textbox', { name: /^Nickname for rule/ })
        .map((input) => input.getAttribute('aria-label'));

    expect(shownRules()).toHaveLength(3);
    fireEvent.change(search, { target: { value: 'speedy' } });
    expect(shownRules()).toEqual(['Nickname for rule 2']);
    fireEvent.change(search, { target: { value: 'PRO' } });
    expect(shownRules()).toEqual(['Nickname for rule 1']);
    fireEvent.change(search, { target: { value: '3.50' } });
    expect(shownRules()).toEqual(['Nickname for rule 3']);
    fireEvent.change(search, { target: { value: 'porsche' } });
    expect(shownRules()).toEqual(['Nickname for rule 3']);
    expect(
      screen.getByRole('button', { name: 'Move rule 3 up' })
    ).toBeDisabled();

    fireEvent.change(search, { target: { value: 'nobody' } });
    expect(screen.getByRole('status')).toHaveTextContent(
      'No rules match “nobody”.'
    );
    fireEvent.change(search, { target: { value: '' } });
    expect(shownRules()).toHaveLength(3);
    expect(bridge.saveSettings).not.toHaveBeenCalled();
  });

  it('collects the session drivers after a confirmation', async () => {
    useSessionStore.setState({
      session: {
        DriverInfo: {
          Drivers: [
            { CarIdx: 0, UserName: 'Ann Racer', CarIsPaceCar: 0 },
            { CarIdx: 1, UserName: 'Pace Car', CarIsPaceCar: 1 },
          ],
          LeagueHiddenDrivers: [
            { CarIdx: 2, UserName: 'Bob Hidden', CarIsPaceCar: 0 },
          ],
        },
      } as unknown as Session,
    });
    const bridge = createBridge({
      enabled: true,
      activeLeagueId: 'sunday',
      leagues: [league()],
    });
    render(<LeagueSettings bridge={bridge} />);

    fireEvent.click(
      await screen.findByRole('button', { name: 'Collect drivers' })
    );
    const dialog = screen.getByRole('dialog', { name: 'Collect drivers' });
    expect(dialog).toHaveTextContent(
      '2 drivers collected from the current session'
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add 2' }));

    await waitFor(() => expect(bridge.saveSettings).toHaveBeenCalled());
    expect(
      lastSaved(bridge).leagues[0].rules.map((rule) => rule.conditions)
    ).toEqual([
      [{ type: 'driver', value: 'Ann Racer' }],
      [{ type: 'driver', value: 'Bob Hidden' }],
    ]);
  });

  it('explains Collect drivers and the CSV format in tooltips, and where league mode applies', async () => {
    const bridge = createBridge({
      enabled: true,
      activeLeagueId: 'sunday',
      leagues: [league()],
    });
    render(<LeagueSettings bridge={bridge} />);

    expect(
      await screen.findByRole('button', { name: 'Collect drivers' })
    ).toHaveAttribute(
      'title',
      expect.stringContaining('Adds every driver in the current session')
    );
    expect(screen.getByRole('button', { name: 'Import CSV' })).toHaveAttribute(
      'title',
      'CSV lines: iRacing ID, #car number or driver name; class name; class color; class speed; nickname (optional).'
    );
    expect(screen.queryByText(/^CSV lines:/)).not.toBeInTheDocument();
    expect(
      screen.getByText(/League mode applies to every session you join/)
    ).toHaveTextContent('league, hosted or official');
  });

  it('asks whether to replace or add a loaded league whose name is taken', async () => {
    const saved = league({
      id: 'from-file',
      name: 'sunday cup',
      classes: [{ id: 'pro', name: 'Pro', color: '#ff0000', speed: 2 }],
    });
    const loadFile = async (choice: 'Replace' | 'Load as new' | 'Cancel') => {
      const bridge = createBridge({
        enabled: true,
        activeLeagueId: 'monday',
        leagues: [league(), league({ id: 'monday', name: 'Monday Sprint' })],
      });
      const { container, unmount } = render(<LeagueSettings bridge={bridge} />);
      await screen.findByRole('button', {
        name: 'Load from file',
      });
      const input = container.querySelector<HTMLInputElement>(
        'input[accept^=".json"]'
      );
      if (!input) throw new Error('No league input');
      fireEvent.change(input, {
        target: {
          files: [
            new File([JSON.stringify(saved)], 'sunday.json', {
              type: 'application/json',
            }),
          ],
        },
      });
      const dialog = await screen.findByRole('dialog', {
        name: 'League already exists',
      });
      expect(dialog).toHaveTextContent(
        'You already have a league named sunday cup.'
      );
      fireEvent.click(within(dialog).getByRole('button', { name: choice }));
      return { bridge, unmount };
    };

    const replaced = await loadFile('Replace');
    await waitFor(() =>
      expect(replaced.bridge.saveSettings).toHaveBeenCalled()
    );
    expect(lastSaved(replaced.bridge)).toMatchObject({
      activeLeagueId: 'sunday',
      enabled: true,
    });
    expect(lastSaved(replaced.bridge).leagues).toHaveLength(2);
    expect(lastSaved(replaced.bridge).leagues[0]).toMatchObject({
      id: 'sunday',
      name: 'sunday cup',
      classes: saved.classes,
    });
    expect(
      screen.getByText('Replaced sunday cup with the saved file.')
    ).toBeInTheDocument();
    replaced.unmount();

    const added = await loadFile('Load as new');
    await waitFor(() => expect(added.bridge.saveSettings).toHaveBeenCalled());
    const leagues = lastSaved(added.bridge).leagues;
    expect(leagues).toHaveLength(3);
    expect(leagues[2].name).toBe('sunday cup');
    expect(leagues[2].id).not.toBe('from-file');
    expect(lastSaved(added.bridge).activeLeagueId).toBe(leagues[2].id);
    added.unmount();

    const cancelled = await loadFile('Cancel');
    expect(
      screen.queryByRole('dialog', { name: 'League already exists' })
    ).not.toBeInTheDocument();
    expect(cancelled.bridge.saveSettings).not.toHaveBeenCalled();
  });

  it('loads a league with a new name without asking', async () => {
    const bridge = createBridge({
      enabled: false,
      activeLeagueId: 'sunday',
      leagues: [league()],
    });
    const { container } = render(<LeagueSettings bridge={bridge} />);
    await screen.findByRole('button', { name: 'Load from file' });
    const input = container.querySelector<HTMLInputElement>(
      'input[accept^=".json"]'
    );
    if (!input) throw new Error('No league input');
    fireEvent.change(input, {
      target: {
        files: [
          new File(
            [JSON.stringify(league({ id: 'x', name: 'Winter Series' }))],
            'winter.json',
            { type: 'application/json' }
          ),
        ],
      },
    });
    expect(
      await screen.findByText('Imported Winter Series.')
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('dialog', { name: 'League already exists' })
    ).not.toBeInTheDocument();
    expect(lastSaved(bridge).leagues.map((entry) => entry.name)).toEqual([
      'Sunday Cup',
      'Winter Series',
    ]);
  });

  it('keeps an edit whose save failed, and says so', async () => {
    const bridge = createBridge({
      enabled: true,
      activeLeagueId: 'sunday',
      leagues: [league()],
    });
    bridge.saveSettings.mockRejectedValueOnce(new Error('disk full'));
    render(<LeagueSettings bridge={bridge} />);
    const name = await screen.findByRole('textbox', { name: 'League name' });
    fireEvent.change(name, { target: { value: 'Sunday Cup Pro' } });

    expect(
      await screen.findByText(/Your last change could not be saved/)
    ).toBeInTheDocument();
    expect(name).toHaveValue('Sunday Cup Pro');

    fireEvent.change(name, { target: { value: 'Sunday Cup Pro 2' } });
    await waitFor(() =>
      expect(
        screen.queryByText(/Your last change could not be saved/)
      ).not.toBeInTheDocument()
    );
    expect(lastSaved(bridge).leagues[0].name).toBe('Sunday Cup Pro 2');
  });

  it('drops imports that finish after the page has closed', async () => {
    const finishers: (() => Promise<void>)[] = [];
    class SlowReader {
      result: string | null = null;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      readAsText(file: File) {
        finishers.push(async () => {
          this.result = await file.text();
          this.onload?.();
        });
      }
    }
    vi.stubGlobal('FileReader', SlowReader);
    try {
      const bridge = createBridge({
        enabled: true,
        activeLeagueId: 'sunday',
        leagues: [league()],
      });
      const { container, unmount } = render(<LeagueSettings bridge={bridge} />);
      await screen.findByRole('button', { name: 'Import CSV' });
      const csv = container.querySelector<HTMLInputElement>(
        'input[accept^=".csv"]'
      );
      const json = container.querySelector<HTMLInputElement>(
        'input[accept^=".json"]'
      );
      if (!csv || !json) throw new Error('No import inputs');
      fireEvent.change(csv, {
        target: { files: [new File(['123;Pro'], 'a.csv')] },
      });
      fireEvent.change(json, {
        target: {
          files: [
            new File(
              [JSON.stringify(league({ id: 'x', name: 'Winter Series' }))],
              'winter.json'
            ),
          ],
        },
      });
      unmount();
      await act(async () => {
        for (const finish of finishers) await finish();
        await new Promise((resolve) => setTimeout(resolve, 500));
      });
      expect(bridge.saveSettings).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('applies a CSV import on top of edits made while the file was read', async () => {
    let finish: () => Promise<void> = async () => undefined;
    class SlowReader {
      result: string | null = null;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      readAsText(file: File) {
        finish = async () => {
          this.result = await file.text();
          this.onload?.();
        };
      }
    }
    vi.stubGlobal('FileReader', SlowReader);
    try {
      const bridge = createBridge({
        enabled: true,
        activeLeagueId: 'sunday',
        leagues: [league()],
      });
      const { container } = render(<LeagueSettings bridge={bridge} />);
      await screen.findByRole('button', { name: 'Import CSV' });
      const input = container.querySelector<HTMLInputElement>(
        'input[accept^=".csv"]'
      );
      if (!input) throw new Error('No CSV input');
      fireEvent.change(input, {
        target: {
          files: [
            new File(['123;Pro;#ff0000;2'], 'a.csv', { type: 'text/csv' }),
          ],
        },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Add class' }));
      await act(async () => {
        await finish();
      });

      await waitFor(() =>
        expect(lastSaved(bridge).leagues[0].classes.map((c) => c.name)).toEqual(
          ['Class 1', 'Pro']
        )
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('returns focus to the league chooser when its list closes with Escape', async () => {
    const bridge = createBridge({
      enabled: true,
      activeLeagueId: 'sunday',
      leagues: [league(), league({ id: 'monday', name: 'Monday Sprint' })],
    });
    render(<LeagueSettings bridge={bridge} />);
    const chooser = await screen.findByRole('button', {
      name: 'Choose a league',
    });
    fireEvent.click(chooser);
    const option = screen.getByRole('button', { name: 'Monday Sprint' });
    fireEvent.keyDown(option, { key: 'Escape' });
    expect(
      screen.queryByRole('button', { name: 'Monday Sprint' })
    ).not.toBeInTheDocument();
    expect(chooser).toHaveFocus();
  });

  it.each([{ leagues: [] }, { leagues: [league()] }])(
    'creates a separate league from CSV with $leagues',
    async ({ leagues }) => {
      const bridge = createBridge({
        enabled: false,
        activeLeagueId: leagues[0]?.id ?? null,
        leagues,
      });
      render(<LeagueSettings bridge={bridge} />);
      const button = await screen.findByRole('button', {
        name: 'Load from file',
      });
      expect(button).toHaveAttribute('title', 'Load from file (JSON / CSV)');
      const input = screen.getByLabelText('Load from file (JSON / CSV)');
      expect(input.getAttribute('accept')).toContain('.csv');
      const click = vi.spyOn(input, 'click');
      fireEvent.click(button);
      expect(click).toHaveBeenCalledOnce();
      fireEvent.change(input, {
        target: { files: [new File(['123;Pro;ff0000;2'], 'Winter Cup.CSV')] },
      });
      await waitFor(() => expect(bridge.saveSettings).toHaveBeenCalledOnce());
      const saved = lastSaved(bridge);
      expect(saved.leagues.slice(0, -1)).toEqual(leagues);
      expect(saved.leagues.at(-1)).toMatchObject({
        id: saved.activeLeagueId,
        name: 'Winter Cup',
        classes: [{ name: 'Pro' }],
      });
      expect(saved.leagues.at(-1)?.rules).toHaveLength(1);
      expect(saved.enabled).toBe(false);
    }
  );

  it('can retry a CSV after only the shared roster was saved without duplicating it', async () => {
    const bridge = createBridge({
      enabled: false,
      activeLeagueId: null,
      leagues: [league()],
    });
    render(<LeagueSettings bridge={bridge} />);
    fireEvent.change(
      await screen.findByLabelText('Load from file (JSON / CSV)'),
      {
        target: { files: [new File(['123;Pro'], 'sunday cup.csv')] },
      }
    );
    const dialog = await screen.findByRole('dialog', {
      name: 'League already exists',
    });
    expect(bridge.saveSettings).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Replace' }));
    await waitFor(() => expect(bridge.saveSettings).toHaveBeenCalledOnce());
    const saved = lastSaved(bridge);
    expect(saved.activeLeagueId).toBe('sunday');
    expect(saved.leagues).toHaveLength(1);
    expect(saved.leagues[0]).toMatchObject({
      id: 'sunday',
      classes: [{ name: 'Pro' }],
    });
  });

  it('does not create a league for a CSV without drivers', async () => {
    const bridge = createBridge({
      enabled: false,
      activeLeagueId: null,
      leagues: [],
    });
    render(<LeagueSettings bridge={bridge} />);
    fireEvent.change(
      await screen.findByLabelText('Load from file (JSON / CSV)'),
      {
        target: { files: [new File([''], 'empty.csv')] },
      }
    );
    expect(
      await screen.findByText('No drivers found in that CSV file.')
    ).toBeInTheDocument();
    expect(bridge.saveSettings).not.toHaveBeenCalled();
  });

  it('imports drivers and classes from a CSV file', async () => {
    const bridge = createBridge({
      enabled: true,
      activeLeagueId: 'sunday',
      leagues: [league()],
    });
    const { container } = render(<LeagueSettings bridge={bridge} />);
    await screen.findByRole('button', { name: 'Import CSV' });
    const input = container.querySelector<HTMLInputElement>(
      'input[accept^=".csv"]'
    );
    const file = new File(
      ['123;Pro;#ff0000;2;Ace\n#7;Am;#00ff00;1\n'],
      'a.csv',
      {
        type: 'text/csv',
      }
    );
    if (!input) throw new Error('No CSV input');
    fireEvent.change(input, { target: { files: [file] } });

    expect(
      await screen.findByText(
        'Imported 2 lines: 2 added, 0 updated, 2 classes created.'
      )
    ).toBeInTheDocument();
    await waitFor(() => expect(bridge.saveSettings).toHaveBeenCalled());
    const saved = lastSaved(bridge).leagues[0];
    expect(saved.classes.map((c) => [c.name, c.color, c.speed])).toEqual([
      ['Pro', '#ff0000', 2],
      ['Am', '#00ff00', 1],
    ]);
    expect(saved.rules[0].nickname).toBe('Ace');
  });

  it('asks before deleting a league', async () => {
    const bridge = createBridge({
      enabled: true,
      activeLeagueId: 'sunday',
      leagues: [league()],
    });
    render(<LeagueSettings bridge={bridge} />);

    fireEvent.click(
      await screen.findByRole('button', { name: 'Delete league' })
    );
    const dialog = screen.getByRole('dialog', { name: 'Delete league' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));

    await waitFor(() =>
      expect(lastSaved(bridge)).toEqual({
        enabled: false,
        activeLeagueId: null,
        leagues: [],
      })
    );
  });
  it('starts a new class in irDashies red and picks a color from the swatches or freely', async () => {
    const bridge = createBridge({
      enabled: true,
      activeLeagueId: 'sunday',
      leagues: [league()],
    });
    render(<LeagueSettings bridge={bridge} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Add class' }));
    await waitFor(() =>
      expect(lastSaved(bridge).leagues[0].classes[0].color).toBe('#dc2626')
    );

    fireEvent.click(screen.getByRole('button', { name: 'Color of class 1' }));
    const panel = screen.getByRole('group', {
      name: 'Color of class 1 options',
    });
    expect(
      within(panel).getByRole('button', { name: 'irDashies red' })
    ).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(within(panel).getByRole('button', { name: 'Blue' }));
    await waitFor(() =>
      expect(lastSaved(bridge).leagues[0].classes[0].color).toBe('#3b82f6')
    );
    expect(
      screen.queryByRole('group', { name: 'Color of class 1 options' })
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Color of class 1' }));
    fireEvent.change(screen.getByLabelText('Custom color'), {
      target: { value: '#123456' },
    });
    await waitFor(() =>
      expect(lastSaved(bridge).leagues[0].classes[0].color).toBe('#123456')
    );
  });

  it('puts cars no rule gives a class in a chosen class', async () => {
    const bridge = createBridge({
      enabled: true,
      activeLeagueId: 'sunday',
      leagues: [
        league({
          classes: [
            { id: 'pro', name: 'Pro', color: '#ff0000', speed: 2 },
            { id: 'am', name: 'Am', color: '#00ff00', speed: 1 },
          ],
        }),
      ],
    });
    render(<LeagueSettings bridge={bridge} />);
    const fallback = await screen.findByRole('combobox', {
      name: 'If no rule gives the car a class',
    });
    expect(
      screen.queryByRole('button', {
        name: 'Class for cars no rule gives a class',
      })
    ).not.toBeInTheDocument();

    fireEvent.change(fallback, { target: { value: 'class' } });
    const classButton = screen.getByRole('button', {
      name: 'Class for cars no rule gives a class',
    });
    expect(
      fallback.compareDocumentPosition(classButton) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    fireEvent.click(classButton);
    fireEvent.click(screen.getByRole('button', { name: 'Am' }));

    await waitFor(() =>
      expect(lastSaved(bridge).leagues[0]).toMatchObject({
        fallback: 'class',
        fallbackClassId: 'am',
      })
    );
  });

  it('labels the league buttons New, Duplicate and Delete and duplicates the league', async () => {
    const bridge = createBridge({
      enabled: true,
      activeLeagueId: 'sunday',
      leagues: [
        league({
          classes: [{ id: 'pro', name: 'Pro', color: '#ff0000', speed: 1 }],
        }),
      ],
    });
    render(<LeagueSettings bridge={bridge} />);

    const duplicate = await screen.findByRole('button', {
      name: 'Duplicate league',
    });
    expect(duplicate).toHaveTextContent(/^Duplicate$/);
    expect(
      screen.getByRole('button', { name: 'New league' })
    ).toHaveTextContent(/^New$/);
    expect(
      screen.getByRole('button', { name: 'Delete league' })
    ).toHaveTextContent(/^Delete$/);

    fireEvent.click(duplicate);
    await waitFor(() => expect(lastSaved(bridge).leagues).toHaveLength(2));
    const [original, copy] = lastSaved(bridge).leagues;
    expect(copy.name).toBe('Sunday Cup - copy');
    expect(copy.classes).toEqual(original.classes);
    expect(lastSaved(bridge).activeLeagueId).toBe(copy.id);
    expect(screen.getByRole('textbox', { name: 'League name' })).toHaveValue(
      'Sunday Cup - copy'
    );
  });

  it('lists rules in a scrolling box with a count, a position box and inline condition adding', async () => {
    const rule = (id: string, value: string) => ({
      id,
      conditions: [{ type: 'driver' as const, value }],
    });
    const bridge = createBridge({
      enabled: true,
      activeLeagueId: 'sunday',
      leagues: [
        league({
          rules: [rule('a', 'Ann'), rule('b', 'Bob'), rule('c', 'Cid')],
        }),
      ],
    });
    render(<LeagueSettings bridge={bridge} />);

    expect(await screen.findByText('3 rules')).toBeInTheDocument();
    expect(screen.getByText('0 hidden car rules')).toBeInTheDocument();
    const list = screen.getAllByRole('list')[0];
    expect(list.parentElement).toHaveClass('overflow-auto');

    fireEvent.change(screen.getByRole('searchbox', { name: 'Find a rule' }), {
      target: { value: 'bob' },
    });
    expect(screen.getByText('1 of 3 rules')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('searchbox', { name: 'Find a rule' }), {
      target: { value: '' },
    });

    const position = screen.getByRole('spinbutton', {
      name: 'Position of rule 3',
    });
    fireEvent.change(position, { target: { value: '1' } });
    fireEvent.keyDown(position, { key: 'Enter' });
    await waitFor(() =>
      expect(lastSaved(bridge).leagues[0].rules.map((r) => r.id)).toEqual([
        'c',
        'a',
        'b',
      ])
    );

    const addCondition = screen.getAllByRole('button', {
      name: 'And another condition',
    });
    expect(addCondition).toHaveLength(3);
    fireEvent.click(addCondition[0]);
    await waitFor(() =>
      expect(lastSaved(bridge).leagues[0].rules[0].conditions).toHaveLength(2)
    );
    const [firstMatch, secondMatch] = screen.getAllByRole('combobox', {
      name: 'Match on',
    });
    const classButton = screen.getByRole('button', {
      name: 'Class for rule 1',
    });
    const firstCell = firstMatch.closest('li > div');
    const secondCell = secondMatch.closest('li > div');
    expect(firstCell).toHaveClass('col-start-2');
    expect(secondCell).toHaveClass('col-start-2');
    expect(secondCell).not.toBe(firstCell);
    expect(classButton.closest('li')).toBe(firstCell?.closest('li'));

    fireEvent.click(screen.getByRole('button', { name: 'Add rule' }));
    expect(await screen.findByText('4 rules')).toBeInTheDocument();
  });

  it('keeps a horizontal scroll bar above the rules when they are wider than the box', async () => {
    const sizes = {
      scrollWidth: 1000,
      clientWidth: 300,
      offsetWidth: 308,
    } as const;
    const restore = Object.entries(sizes).map(([key, value]) => {
      const original = Object.getOwnPropertyDescriptor(
        HTMLElement.prototype,
        key
      );
      Object.defineProperty(HTMLElement.prototype, key, {
        configurable: true,
        get: () => value,
      });
      return () =>
        original && Object.defineProperty(HTMLElement.prototype, key, original);
    });
    try {
      const bridge = createBridge({
        enabled: true,
        activeLeagueId: 'sunday',
        leagues: [
          league({
            rules: [{ id: 'r', conditions: [{ type: 'driver', value: '' }] }],
          }),
        ],
      });
      const { container } = render(<LeagueSettings bridge={bridge} />);
      await screen.findByText('1 rule');
      const bar = container.querySelector<HTMLElement>('[data-rule-scrollbar]');
      expect(bar).not.toBeNull();
      expect(bar?.style.width).toBe('308px');
      expect((bar?.firstElementChild as HTMLElement).style.width).toBe(
        '1008px'
      );
      const box = screen.getAllByRole('list')[0].parentElement as HTMLElement;
      if (!bar) return;
      bar.scrollLeft = 120;
      fireEvent.scroll(bar);
      expect(box.scrollLeft).toBe(120);
      box.scrollLeft = 40;
      fireEvent.scroll(box);
      expect(bar.scrollLeft).toBe(40);
    } finally {
      restore.forEach((undo) => undo());
    }
  });

  it('finds hidden car rules with their own search box', async () => {
    const bridge = createBridge({
      enabled: true,
      activeLeagueId: 'sunday',
      leagues: [
        league({
          ignoreRules: [
            { id: 'a', conditions: [{ type: 'driver', value: 'Safety Car' }] },
            { id: 'b', conditions: [{ type: 'driver', value: '#99' }] },
          ],
        }),
      ],
    });
    render(<LeagueSettings bridge={bridge} />);

    const search = await screen.findByRole('searchbox', {
      name: 'Find a hidden car rule',
    });
    expect(search.closest('label')).toHaveClass('w-1/2');
    expect(screen.getByText('2 hidden car rules')).toHaveClass('ml-auto');
    fireEvent.change(search, { target: { value: 'safety' } });
    expect(screen.getByText('1 of 2 hidden car rules')).toBeInTheDocument();
    expect(
      screen.getByRole('textbox', {
        name: 'iRacing ID, #car number or driver name',
      })
    ).toHaveValue('Safety Car');
    fireEvent.change(search, { target: { value: 'nobody' } });
    expect(
      screen.getByText('No hidden car rules match “nobody”.')
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', { name: 'Add hidden car rule' })
    );
    expect(search).toHaveValue('');
    await waitFor(() =>
      expect(lastSaved(bridge).leagues[0].ignoreRules).toHaveLength(3)
    );
  });

  it('warns that a risky pattern matches no car, as for an invalid one', async () => {
    const bridge = createBridge({
      enabled: true,
      activeLeagueId: 'sunday',
      leagues: [
        league({
          rules: [
            {
              id: 'r',
              conditions: [{ type: 'carName', pattern: '(a|aa)+$' }],
            },
          ],
        }),
      ],
    });
    render(<LeagueSettings bridge={bridge} />);

    const input = await screen.findByRole('textbox', {
      name: 'Car name regular expression',
    });
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription(/Too complex to run safely/);
    expect(input).toHaveAccessibleDescription(/this rule matches no car\./);

    fireEvent.change(input, { target: { value: 'porsche|ferrari' } });
    expect(input).toHaveAttribute('aria-invalid', 'false');
  });

  it('closes an open delete dialog when the profile changes', async () => {
    const bridge = createBridge({
      enabled: true,
      activeLeagueId: 'sunday',
      leagues: [league(), league({ id: 'monday', name: 'Monday Sprint' })],
      profileId: 'a',
    });
    render(<LeagueSettings bridge={bridge} />);
    fireEvent.click(
      await screen.findByRole('button', { name: 'Delete league' })
    );
    expect(
      screen.getByRole('dialog', { name: 'Delete league' })
    ).toBeInTheDocument();

    await act(async () => {
      useLeagueStore.getState().setSettings({
        enabled: true,
        activeLeagueId: 'monday',
        leagues: [league(), league({ id: 'monday', name: 'Monday Sprint' })],
        profileId: 'b',
      });
    });
    expect(
      screen.queryByRole('dialog', { name: 'Delete league' })
    ).not.toBeInTheDocument();
    expect(bridge.saveSettings).not.toHaveBeenCalled();
  });

  it('closes import and collect dialogs that no longer fit the profile or league', async () => {
    useSessionStore.setState({
      session: {
        DriverInfo: {
          Drivers: [{ CarIdx: 0, UserName: 'Ann Racer', CarIsPaceCar: 0 }],
        },
      } as unknown as Session,
    });
    const leagues = [league(), league({ id: 'monday', name: 'Monday Sprint' })];
    const bridge = createBridge({
      enabled: true,
      activeLeagueId: 'sunday',
      leagues,
      profileId: 'a',
    });
    const { container } = render(<LeagueSettings bridge={bridge} />);
    fireEvent.click(
      await screen.findByRole('button', { name: 'Collect drivers' })
    );
    expect(
      screen.getByRole('dialog', { name: 'Collect drivers' })
    ).toBeInTheDocument();
    await act(async () => {
      useLeagueStore.getState().setSettings({
        enabled: true,
        activeLeagueId: 'monday',
        leagues,
        profileId: 'a',
      });
    });
    expect(
      screen.queryByRole('dialog', { name: 'Collect drivers' })
    ).not.toBeInTheDocument();

    const json = container.querySelector<HTMLInputElement>(
      'input[accept^=".json"]'
    );
    if (!json) throw new Error('No league input');
    fireEvent.change(json, {
      target: {
        files: [
          new File(
            [JSON.stringify(league({ id: 'x', name: 'Sunday Cup' }))],
            's.json'
          ),
        ],
      },
    });
    expect(
      await screen.findByRole('dialog', { name: 'League already exists' })
    ).toBeInTheDocument();
    await act(async () => {
      useLeagueStore.getState().setSettings({
        enabled: true,
        activeLeagueId: 'monday',
        leagues,
        profileId: 'b',
      });
    });
    expect(
      screen.queryByRole('dialog', { name: 'League already exists' })
    ).not.toBeInTheDocument();
    expect(bridge.saveSettings).not.toHaveBeenCalled();
  });

  it('holds the duplicate-import prompt while another confirmation is open', async () => {
    const bridge = createBridge({
      enabled: true,
      activeLeagueId: 'sunday',
      leagues: [league()],
    });
    const { container } = render(<LeagueSettings bridge={bridge} />);
    fireEvent.click(
      await screen.findByRole('button', { name: 'Delete league' })
    );
    const json = container.querySelector<HTMLInputElement>(
      'input[accept^=".json"]'
    );
    if (!json) throw new Error('No league input');
    fireEvent.change(json, {
      target: {
        files: [
          new File(
            [JSON.stringify(league({ id: 'x', name: 'Sunday Cup' }))],
            's.json'
          ),
        ],
      },
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(
      screen.queryByRole('dialog', { name: 'League already exists' })
    ).not.toBeInTheDocument();

    const deleteDialog = screen.getByRole('dialog', { name: 'Delete league' });
    fireEvent.click(
      within(deleteDialog).getByRole('button', { name: 'Cancel' })
    );
    expect(
      await screen.findByRole('dialog', { name: 'League already exists' })
    ).toBeInTheDocument();
  });

  it('says when a failed save belonged to another profile', async () => {
    const bridge = createBridge({
      enabled: true,
      activeLeagueId: 'sunday',
      leagues: [league()],
      profileId: 'a',
    });
    let reject: (error: Error) => void = () => undefined;
    bridge.saveSettings.mockImplementationOnce(
      () =>
        new Promise((_, fail) => {
          reject = fail;
        })
    );
    render(<LeagueSettings bridge={bridge} />);
    const name = await screen.findByRole('textbox', { name: 'League name' });
    vi.useFakeTimers();
    fireEvent.change(name, { target: { value: 'Sunday Cup Pro' } });
    await act(async () => {
      useLeagueStore.getState().setSettings({
        enabled: false,
        activeLeagueId: 'sunday',
        leagues: [league()],
        profileId: 'b',
      });
    });
    vi.useRealTimers();
    await act(async () => {
      reject(new Error('disk full'));
    });
    expect(
      await screen.findByText(/made in another profile could not be saved/)
    ).toBeInTheDocument();
  });

  it('hands main each edit that is still waiting for its save', async () => {
    const bridge = {
      ...createBridge({
        enabled: true,
        activeLeagueId: 'sunday',
        leagues: [league()],
      }),
      holdDraft: vi.fn(),
    };
    render(<LeagueSettings bridge={bridge} />);
    const name = await screen.findByRole('textbox', { name: 'League name' });
    vi.useFakeTimers();
    fireEvent.change(name, { target: { value: 'Sunday Cup Pro' } });
    expect(bridge.saveSettings).not.toHaveBeenCalled();
    expect(bridge.holdDraft).toHaveBeenCalledOnce();
    expect(bridge.holdDraft.mock.calls[0][0].leagues[0].name).toBe(
      'Sunday Cup Pro'
    );
  });

  it('turns league mode off when the league in force is deleted', async () => {
    const bridge = createBridge({
      enabled: true,
      activeLeagueId: 'sunday',
      leagues: [league(), league({ id: 'monday', name: 'Monday Sprint' })],
    });
    render(<LeagueSettings bridge={bridge} />);

    fireEvent.click(
      await screen.findByRole('button', { name: 'Delete league' })
    );
    const dialog = screen.getByRole('dialog', { name: 'Delete league' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));

    await waitFor(() =>
      expect(lastSaved(bridge)).toMatchObject({
        enabled: false,
        activeLeagueId: 'monday',
      })
    );
    expect(lastSaved(bridge).leagues.map((entry) => entry.id)).toEqual([
      'monday',
    ]);
  });

  it('saves a pending edit to the profile it was made in when the profile changes', async () => {
    const bridge = createBridge({
      enabled: true,
      activeLeagueId: 'sunday',
      leagues: [league()],
      profileId: 'a',
    });
    render(<LeagueSettings bridge={bridge} />);
    const name = await screen.findByRole('textbox', { name: 'League name' });
    vi.useFakeTimers();

    fireEvent.change(name, { target: { value: 'Sunday Cup 2' } });
    expect(bridge.saveSettings).not.toHaveBeenCalled();
    await act(async () => {
      useLeagueStore.getState().setSettings({
        enabled: false,
        activeLeagueId: 'sunday',
        leagues: [league()],
        profileId: 'b',
      });
    });

    expect(bridge.saveSettings).toHaveBeenCalledOnce();
    expect(lastSaved(bridge)).toMatchObject({ enabled: true, profileId: 'a' });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });
    expect(bridge.saveSettings).toHaveBeenCalledOnce();
  });
});

describe('LeagueModeLink', () => {
  it('names the league in force and links to the league page', () => {
    useLeagueStore.setState({
      settings: {
        enabled: true,
        activeLeagueId: 'sunday',
        leagues: [league()],
      },
    });
    render(
      <MemoryRouter>
        <LeagueModeLink />
      </MemoryRouter>
    );

    const link = screen.getByRole('link', { name: /League mode: Sunday Cup/ });
    expect(link).toHaveAttribute('href', '/settings/league');
  });

  it('shows nothing while league mode is off', () => {
    useLeagueStore.setState({
      settings: {
        enabled: false,
        activeLeagueId: 'sunday',
        leagues: [league()],
      },
    });
    const { container } = render(
      <MemoryRouter>
        <LeagueModeLink />
      </MemoryRouter>
    );

    expect(container).toBeEmptyDOMElement();
  });
});
