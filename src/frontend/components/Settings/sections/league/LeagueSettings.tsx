import { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  CopyIcon,
  DownloadSimpleIcon,
  PlusIcon,
  TrashIcon,
  UploadSimpleIcon,
  UsersThreeIcon,
} from '@phosphor-icons/react';
import {
  normalizeLeague,
  type League,
  type LeagueBridge,
  type LeagueSettings as LeagueSettingsValue,
} from '@irdashies/types';
import {
  useLeagueSettings,
  useLeagueStore,
  useSessionDrivers,
  useSessionLeagueHiddenDrivers,
} from '@irdashies/context';
import logger from '@irdashies/utils/logger';
import { SettingsSection } from '../../components/SettingSection';
import { ToggleSwitch } from '../../components/ToggleSwitch';
import { SettingToggleRow } from '../../components/SettingToggleRow';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { LeagueNamePicker, leagueLabel } from './LeagueNamePicker';
import { LeagueRuleList } from './LeagueRuleList';
import { LeagueColorPicker } from './LeagueColorPicker';
import { LeagueClassSelect } from './LeagueClassSelect';
import {
  addDriverRules,
  applyLeagueCsv,
  collectSessionDrivers,
  createLeague,
  createLeagueClass,
  duplicateLeague,
  newLeagueId,
  parseLeagueCsv,
  type CollectedDrivers,
} from './leagueEdits';

const SAVE_DELAY_MS = 400;

const readFileText = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file);
  });

export const LeagueSettings = ({
  bridge = window.leagueBridge,
}: {
  bridge?: LeagueBridge;
}) => {
  const stored = useLeagueSettings(bridge);
  const [draft, setDraft] = useState<LeagueSettingsValue | null>(null);
  const pending = useRef<LeagueSettingsValue | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const lastSave = useRef(0);
  const [status, setStatus] = useState('');
  const [failedSave, setFailedSave] = useState<{ profileId?: string } | null>(
    null
  );
  const mounted = useRef(true);
  const settings = draft ?? stored;
  const latestSettings = useRef(settings);
  latestSettings.current = settings;

  const flush = useCallback(() => {
    clearTimeout(timer.current);
    const next = pending.current;
    pending.current = null;
    if (!next || !bridge) return;
    const save = ++lastSave.current;
    bridge
      .saveSettings(next)
      .then((saved) => {
        // An older save answering while a newer one is out would show its
        // state, and the next edit would be built on it.
        if (pending.current || save !== lastSave.current) return;
        useLeagueStore.getState().setSettings(saved);
        setDraft(null);
        setFailedSave(null);
      })
      .catch((err) => {
        logger.error('[League] Failed to save settings', err);
        if (!pending.current && save === lastSave.current)
          setFailedSave({ profileId: next.profileId });
      });
  }, [bridge]);

  useEffect(() => flush, [flush]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const storedProfileId = stored?.profileId;
  useEffect(() => {
    if (!pending.current && !draft) return;
    if ((pending.current ?? draft)?.profileId === storedProfileId) return;
    flush();
    setDraft(null);
  }, [storedProfileId, draft, flush]);

  const update = useCallback(
    (next: LeagueSettingsValue, immediate = false) => {
      setDraft(next);
      pending.current = next;
      clearTimeout(timer.current);
      if (immediate) flush();
      else {
        bridge?.holdDraft?.(next);
        timer.current = setTimeout(flush, SAVE_DELAY_MS);
      }
    },
    [bridge, flush]
  );

  const [ruleQuery, setRuleQuery] = useState('');
  const [hiddenQuery, setHiddenQuery] = useState('');
  const fallbackLabelId = useId();
  const [confirmDelete, setConfirmDelete] = useState<{
    profileId?: string;
    leagueId: string;
  } | null>(null);
  const shownProfileId = settings?.profileId;
  const shownLeagueId = settings?.activeLeagueId;
  useEffect(() => {
    if (
      confirmDelete &&
      (confirmDelete.profileId !== shownProfileId ||
        confirmDelete.leagueId !== shownLeagueId)
    )
      setConfirmDelete(null);
  }, [confirmDelete, shownProfileId, shownLeagueId]);
  const [pendingImport, setPendingImport] = useState<{
    league: League;
    existingId: string;
    profileId?: string;
  } | null>(null);
  const [collected, setCollected] = useState<{
    preview: CollectedDrivers;
    profileId?: string;
    leagueId: string;
  } | null>(null);
  useEffect(() => {
    if (pendingImport && pendingImport.profileId !== shownProfileId)
      setPendingImport(null);
    if (
      collected &&
      (collected.profileId !== shownProfileId ||
        collected.leagueId !== shownLeagueId)
    )
      setCollected(null);
  }, [pendingImport, collected, shownProfileId, shownLeagueId]);
  const importRef = useRef<HTMLInputElement>(null);
  const csvRef = useRef<HTMLInputElement>(null);
  const drivers = useSessionDrivers();
  const hiddenDrivers = useSessionLeagueHiddenDrivers();

  if (!bridge) {
    return (
      <p className="p-4 text-slate-400">
        League settings are only available in the irDashies app.
      </p>
    );
  }
  if (!settings) {
    return <div className="p-4 text-slate-400">Loading...</div>;
  }

  const league = settings.leagues.find(
    (entry) => entry.id === settings.activeLeagueId
  );

  const updateLeague = (change: (current: League) => League) => {
    if (!league) return;
    update({
      ...settings,
      leagues: settings.leagues.map((entry) =>
        entry.id === league.id ? change(entry) : entry
      ),
    });
  };

  const addLeague = (next: League, base = settings) => {
    update(
      {
        ...base,
        activeLeagueId: next.id,
        leagues: [...base.leagues, next],
      },
      true
    );
  };

  const deleteLeague = (target: { profileId?: string; leagueId: string }) => {
    if (
      settings.profileId !== target.profileId ||
      settings.activeLeagueId !== target.leagueId
    )
      return;
    const leagues = settings.leagues.filter(
      (entry) => entry.id !== target.leagueId
    );
    update(
      {
        ...settings,
        enabled: false,
        activeLeagueId: leagues[0]?.id ?? null,
        leagues,
      },
      true
    );
  };

  const loadAsNew = (loaded: League, base = settings) => {
    addLeague({ ...loaded, id: newLeagueId() }, base);
    setStatus(`Imported ${leagueLabel(loaded)}.`);
  };

  const replaceLeague = (loaded: League, existingId: string) => {
    const base = latestSettings.current ?? settings;
    if (!base.leagues.some((entry) => entry.id === existingId)) {
      loadAsNew(loaded, base);
      return;
    }
    update(
      {
        ...base,
        activeLeagueId: existingId,
        leagues: base.leagues.map((entry) =>
          entry.id === existingId ? { ...loaded, id: existingId } : entry
        ),
      },
      true
    );
    setStatus(`Replaced ${leagueLabel(loaded)} with the saved file.`);
  };

  const importLeague = async (file: File) => {
    const profileId = settings.profileId;
    try {
      const parsed = normalizeLeague(JSON.parse(await readFileText(file)));
      if (!mounted.current) return;
      if (!parsed) {
        setStatus('That file is not an irDashies league.');
        return;
      }
      const base = latestSettings.current;
      if (!base || base.profileId !== profileId) {
        setStatus(
          'The profile changed while the file was read; load it again.'
        );
        return;
      }
      const name = leagueLabel(parsed).toLowerCase();
      const existing = base.leagues.find(
        (entry) => leagueLabel(entry).toLowerCase() === name
      );
      if (existing) {
        setPendingImport({
          league: parsed,
          existingId: existing.id,
          profileId: base.profileId,
        });
        return;
      }
      loadAsNew(parsed, base);
    } catch {
      setStatus('That file is not an irDashies league.');
    }
  };

  const importCsv = async (file: File) => {
    if (!league) return;
    const leagueId = league.id;
    const profileId = settings.profileId;
    let text: string;
    try {
      text = await readFileText(file);
    } catch (err) {
      logger.error('[League] Could not read the CSV file', err);
      if (mounted.current) setStatus('That CSV file could not be read.');
      return;
    }
    if (!mounted.current) return;
    const { rows, skipped } = parseLeagueCsv(text);
    if (rows.length === 0) {
      setStatus('No drivers found in that CSV file.');
      return;
    }
    const base = latestSettings.current;
    const target = base?.leagues.find((entry) => entry.id === leagueId);
    if (!base || !target || base.profileId !== profileId) {
      setStatus(
        'The league or profile changed while the CSV file was read; import it again.'
      );
      return;
    }
    const result = applyLeagueCsv(target, rows);
    update({
      ...base,
      leagues: base.leagues.map((entry) =>
        entry.id === leagueId ? result.league : entry
      ),
    });
    setStatus(
      `Imported ${rows.length} ${rows.length === 1 ? 'line' : 'lines'}: ` +
        `${result.rulesAdded} added, ${result.rulesUpdated} updated, ` +
        `${result.classesCreated} ${result.classesCreated === 1 ? 'class' : 'classes'} created` +
        (skipped ? `, ${skipped} skipped` : '') +
        '.'
    );
  };

  const exportLeague = async () => {
    if (!league) return;
    try {
      if (await bridge.exportLeague(league))
        setStatus(`Exported ${leagueLabel(league)}.`);
    } catch (err) {
      logger.error('[League] Export failed', err);
      setStatus('The league could not be exported.');
    }
  };

  const sessionDrivers = [...(drivers ?? []), ...(hiddenDrivers ?? [])];

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-start justify-between gap-4 border-b border-slate-700 px-1 pb-5 pt-1">
        <div className="min-w-0">
          <h2 className="mb-1 text-xl font-semibold tracking-tight text-white">
            League
          </h2>
          <p className="text-slate-400">
            Give cars league classes, colors and nicknames, or hide them. In
            league mode every overlay shows them this way. Leagues are shared by
            all profiles; each profile keeps its own league mode and league.
          </p>
          <p className="mt-2 text-slate-400">
            League mode applies to every session you join, whether league,
            hosted or official, and to practice, qualifying and race alike.
          </p>
        </div>
        <ToggleSwitch
          label="League mode"
          ariaLabel="League mode"
          enabled={settings.enabled}
          disabled={!league}
          disabledReason="Create or load a league first."
          onToggle={(enabled) => update({ ...settings, enabled }, true)}
        />
      </div>

      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto pt-5 pr-1 pb-4 [scrollbar-gutter:stable]">
        {failedSave && (
          <p role="alert" className="px-1 text-sm text-amber-300">
            {failedSave.profileId === settings.profileId && draft
              ? 'Your last change could not be saved. It is still shown here; change anything to try again.'
              : 'A league change made in another profile could not be saved; make it again in that profile.'}
          </p>
        )}
        {status && (
          <p role="status" className="px-1 text-sm text-slate-300">
            {status}
          </p>
        )}

        <SettingsSection variant="panel">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
            <div className="flex min-w-0 items-center gap-2 text-sm text-slate-300">
              <span>League</span>
              <LeagueNamePicker
                leagues={settings.leagues}
                activeLeagueId={settings.activeLeagueId}
                onSelect={(id) =>
                  update({ ...settings, activeLeagueId: id }, true)
                }
                onRename={(name) =>
                  updateLeague((current) => ({ ...current, name }))
                }
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                aria-label="New league"
                onClick={() => addLeague(createLeague('New league'))}
                className="settings-button-primary"
              >
                <PlusIcon size={14} aria-hidden="true" />
                New
              </button>
              <button
                type="button"
                aria-label="Duplicate league"
                disabled={!league}
                onClick={() => league && addLeague(duplicateLeague(league))}
                className="settings-button"
              >
                <CopyIcon size={14} aria-hidden="true" />
                Duplicate
              </button>
              <button
                type="button"
                onClick={() => importRef.current?.click()}
                className="settings-button"
              >
                <UploadSimpleIcon size={14} aria-hidden="true" />
                Load from file
              </button>
              <input
                ref={importRef}
                type="file"
                accept=".json,application/json"
                className="hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = '';
                  if (file) void importLeague(file);
                }}
              />
              <button
                type="button"
                disabled={!league}
                onClick={() => void exportLeague()}
                className="settings-button"
              >
                <DownloadSimpleIcon size={14} aria-hidden="true" />
                Save to file
              </button>
              <button
                type="button"
                disabled={!league}
                aria-label="Delete league"
                onClick={() =>
                  league &&
                  setConfirmDelete({
                    profileId: settings.profileId,
                    leagueId: league.id,
                  })
                }
                className="settings-button-danger"
              >
                <TrashIcon size={14} aria-hidden="true" />
                Delete
              </button>
            </div>
          </div>
        </SettingsSection>

        {league && (
          <>
            <SettingsSection title="Classes">
              <p className="text-sm text-slate-400">
                The class with the highest speed is listed first. iRacing class
                speeds run from about 15 to 220, so a league class with a speed
                above 220 always comes before the sim&apos;s classes. The first
                class starts at 300 and each new class is one below the class
                before it.
              </p>
              {league.classes.length === 0 ? (
                <p className="text-sm text-slate-400">No classes yet.</p>
              ) : (
                <ul className="divide-y divide-slate-700">
                  {league.classes.map((leagueClass, index) => {
                    const setClass = (patch: Partial<typeof leagueClass>) =>
                      updateLeague((current) => ({
                        ...current,
                        classes: current.classes.map((c) =>
                          c.id === leagueClass.id ? { ...c, ...patch } : c
                        ),
                      }));
                    return (
                      <li
                        key={leagueClass.id}
                        className="flex flex-wrap items-center gap-3 py-2"
                      >
                        <LeagueColorPicker
                          label={`Color of class ${index + 1}`}
                          value={leagueClass.color}
                          onChange={(color) => setClass({ color })}
                        />
                        <input
                          aria-label={`Name of class ${index + 1}`}
                          placeholder="Class name"
                          value={leagueClass.name}
                          onChange={(event) =>
                            setClass({ name: event.target.value })
                          }
                          className="settings-field min-w-0 flex-1 basis-48"
                        />
                        <label className="flex items-center gap-2 text-sm text-slate-300">
                          Speed
                          <input
                            type="number"
                            aria-label={`Speed of class ${index + 1}`}
                            value={leagueClass.speed}
                            onChange={(event) =>
                              setClass({
                                speed: Number(event.target.value) || 0,
                              })
                            }
                            className="settings-field w-24"
                          />
                        </label>
                        <button
                          type="button"
                          aria-label={`Delete class ${index + 1}`}
                          title="Delete class"
                          onClick={() =>
                            updateLeague((current) => ({
                              ...current,
                              classes: current.classes.filter(
                                (c) => c.id !== leagueClass.id
                              ),
                            }))
                          }
                          className="grid size-9 place-items-center rounded-md text-slate-400 hover:bg-slate-700/50 hover:text-red-300"
                        >
                          <TrashIcon size={16} aria-hidden="true" />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
              <button
                type="button"
                onClick={() =>
                  updateLeague((current) => ({
                    ...current,
                    classes: [
                      ...current.classes,
                      createLeagueClass(current.classes),
                    ],
                  }))
                }
                className="settings-button"
              >
                <PlusIcon size={14} aria-hidden="true" />
                Add class
              </button>
            </SettingsSection>

            <SettingsSection title="Class rules">
              <div className="flex flex-wrap items-center gap-3 text-sm text-slate-300">
                <span id={fallbackLabelId}>
                  If no rule gives the car a class
                </span>
                <select
                  aria-labelledby={fallbackLabelId}
                  value={league.fallback}
                  onChange={(event) => {
                    const value = event.target.value;
                    updateLeague((current) => ({
                      ...current,
                      fallback:
                        value === 'ignore' || value === 'class' ? value : 'sim',
                    }));
                  }}
                  className="settings-field min-w-0 flex-1 basis-60 sm:max-w-sm"
                >
                  <option value="sim">
                    Keep the Sim class and driver name
                  </option>
                  <option value="class">Put it in the class</option>
                  <option value="ignore">Hide the car from overlays</option>
                </select>
                {league.fallback === 'class' && (
                  <LeagueClassSelect
                    label="Class for cars no rule gives a class"
                    value={league.fallbackClassId}
                    classes={league.classes}
                    onChange={(fallbackClassId) =>
                      updateLeague((current) => {
                        const next = { ...current };
                        if (fallbackClassId)
                          next.fallbackClassId = fallbackClassId;
                        else delete next.fallbackClassId;
                        return next;
                      })
                    }
                  />
                )}
              </div>
              <p className="text-sm text-slate-400">
                Rules are checked from the top; the first one that matches a car
                applies. Match a driver by iRacing ID, by car number starting
                with #, or by iRacing name.
              </p>
              <p className="text-sm text-slate-400">
                A name also matches a team name: in a team race, a rule with the
                team&apos;s name follows the car whoever drives it.
              </p>
              <LeagueRuleList
                rules={league.rules}
                classes={league.classes}
                label="rule"
                query={ruleQuery}
                onQueryChange={setRuleQuery}
                searchPlaceholder="Find a rule by driver, value, nickname or class"
                addLabel="Add rule"
                onAdd={() => {
                  setRuleQuery('');
                  updateLeague((current) => ({
                    ...current,
                    rules: [
                      ...current.rules,
                      {
                        id: newLeagueId(),
                        conditions: [{ type: 'driver', value: '' }],
                      },
                    ],
                  }));
                }}
                onChange={(rules) =>
                  updateLeague((current) => ({ ...current, rules }))
                }
              />
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setCollected({
                      preview: collectSessionDrivers(sessionDrivers, league),
                      profileId: settings.profileId,
                      leagueId: league.id,
                    })
                  }
                  title="Adds every driver in the current session as a rule matched by their iRacing name, without a class. You confirm first; drivers already in the list are skipped."
                  className="settings-button"
                >
                  <UsersThreeIcon size={14} aria-hidden="true" />
                  Collect drivers
                </button>
                <button
                  type="button"
                  onClick={() => csvRef.current?.click()}
                  title="CSV lines: iRacing ID, #car number or driver name; class name; class color; class speed; nickname (optional)."
                  className="settings-button"
                >
                  <UploadSimpleIcon size={14} aria-hidden="true" />
                  Import CSV
                </button>
                <input
                  ref={csvRef}
                  type="file"
                  accept=".csv,.txt,text/csv,text/plain"
                  className="hidden"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = '';
                    if (file) void importCsv(file);
                  }}
                />
              </div>
            </SettingsSection>

            <SettingsSection title="Hidden cars">
              <p className="text-sm text-slate-400">
                Cars matching any of these rules never show in lists, for
                example a safety car. The radar and track maps still show them.
                A name also matches a team name.
              </p>
              <SettingToggleRow
                title="Never hide your own car"
                description="Even if a rule or the fallback would hide it."
                enabled={league.neverHideOwnCar !== false}
                onToggle={(enabled) =>
                  updateLeague((current) => {
                    const next = { ...current };
                    if (enabled) delete next.neverHideOwnCar;
                    else next.neverHideOwnCar = false;
                    return next;
                  })
                }
              />
              <LeagueRuleList
                rules={league.ignoreRules}
                label="hidden car rule"
                query={hiddenQuery}
                onQueryChange={setHiddenQuery}
                searchPlaceholder="Find a hidden car rule by driver or value"
                addLabel="Add hidden car rule"
                onAdd={() => {
                  setHiddenQuery('');
                  updateLeague((current) => ({
                    ...current,
                    ignoreRules: [
                      ...current.ignoreRules,
                      {
                        id: newLeagueId(),
                        conditions: [{ type: 'driver', value: '' }],
                      },
                    ],
                  }));
                }}
                onChange={(ignoreRules) =>
                  updateLeague((current) => ({ ...current, ignoreRules }))
                }
              />
            </SettingsSection>
          </>
        )}
      </div>

      <ConfirmDialog
        isOpen={confirmDelete !== null}
        title="Delete league"
        message={`Delete ${league ? leagueLabel(league) : 'this league'}? This cannot be undone.`}
        confirmText="Delete"
        onConfirm={() => {
          const target = confirmDelete;
          setConfirmDelete(null);
          if (target) deleteLeague(target);
        }}
        onCancel={() => setConfirmDelete(null)}
      />
      <ConfirmDialog
        isOpen={pendingImport !== null && !confirmDelete && !collected}
        variant="warning"
        title="League already exists"
        message={
          pendingImport
            ? `You already have a league named ${leagueLabel(pendingImport.league)}. Replace it with the saved file, or load the file as a new league?`
            : ''
        }
        confirmText="Replace"
        secondaryText="Load as new"
        onConfirm={() => {
          if (pendingImport?.profileId === settings.profileId && pendingImport)
            replaceLeague(pendingImport.league, pendingImport.existingId);
          setPendingImport(null);
        }}
        onSecondary={() => {
          if (pendingImport?.profileId === settings.profileId && pendingImport)
            loadAsNew(pendingImport.league);
          setPendingImport(null);
        }}
        onCancel={() => setPendingImport(null)}
      />
      <ConfirmDialog
        isOpen={collected !== null}
        variant="info"
        title="Collect drivers"
        message={
          collected === null
            ? ''
            : collected.preview.names.length === 0
              ? `No new drivers in the current session${collected.preview.alreadyListed ? `: all ${collected.preview.alreadyListed} are already in the list` : ''}.`
              : `${collected.preview.names.length} ${collected.preview.names.length === 1 ? 'driver' : 'drivers'} collected from the current session` +
                (collected.preview.alreadyListed
                  ? ` (${collected.preview.alreadyListed} already in the list)`
                  : '') +
                '. They are added by name, without a class.'
        }
        confirmText={
          collected && collected.preview.names.length > 0
            ? `Add ${collected.preview.names.length}`
            : 'OK'
        }
        onConfirm={() => {
          const target = collected;
          setCollected(null);
          if (
            !target ||
            target.preview.names.length === 0 ||
            target.profileId !== settings.profileId ||
            target.leagueId !== settings.activeLeagueId
          )
            return;
          updateLeague((current) =>
            addDriverRules(current, target.preview.names)
          );
        }}
        onCancel={() => setCollected(null)}
      />
    </div>
  );
};
