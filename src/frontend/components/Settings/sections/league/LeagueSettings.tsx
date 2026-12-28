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
import { useT, type Translate } from '@irdashies/i18n';

const SAVE_DELAY_MS = 400;

const readFileText = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file);
  });

const collectedMessage = (
  { names, alreadyListed: listed }: CollectedDrivers,
  t: Translate
) => {
  const count = names.length;
  if (count === 0)
    return listed
      ? t('league.collectDrivers.allListed', { listed })
      : t('league.collectDrivers.none');
  return listed
    ? t('league.collectDrivers.foundSomeListed', { count, listed })
    : t('league.collectDrivers.found', { count });
};

export const LeagueSettings = ({
  bridge = window.leagueBridge,
}: {
  bridge?: LeagueBridge;
}) => {
  const t = useT('settings');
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
    return <p className="p-4 text-slate-400">{t('league.desktopOnly')}</p>;
  }
  if (!settings) {
    return (
      <div className="p-4 text-slate-400">{t('common:action.loading')}</div>
    );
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
    setStatus(t('league.status.imported', { league: leagueLabel(loaded, t) }));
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
    setStatus(t('league.status.replaced', { league: leagueLabel(loaded, t) }));
  };

  const confirmNameConflict = (loaded: League, base: LeagueSettingsValue) => {
    const name = leagueLabel(loaded, t).toLowerCase();
    const existing = base.leagues.find(
      (entry) => leagueLabel(entry, t).toLowerCase() === name
    );
    if (existing) {
      setPendingImport({
        league: loaded,
        existingId: existing.id,
        profileId: base.profileId,
      });
      return true;
    }
    return false;
  };

  const importLeague = async (file: File) => {
    const profileId = settings.profileId;
    try {
      const parsed = normalizeLeague(JSON.parse(await readFileText(file)));
      if (!mounted.current) return;
      if (!parsed) {
        setStatus(t('league.status.notALeague'));
        return;
      }
      const base = latestSettings.current;
      if (!base || base.profileId !== profileId) {
        setStatus(t('league.status.profileChanged'));
        return;
      }
      if (confirmNameConflict(parsed, base)) return;
      loadAsNew(parsed, base);
    } catch {
      setStatus(t('league.status.notALeague'));
    }
  };

  const importCsv = async (file: File, leagueId?: string) => {
    const profileId = settings.profileId;
    let text: string;
    try {
      text = await readFileText(file);
    } catch (err) {
      logger.error('[League] Could not read the CSV file', err);
      if (mounted.current) setStatus(t('league.status.csvUnreadable'));
      return;
    }
    if (!mounted.current) return;
    const { rows, skipped } = parseLeagueCsv(text);
    if (rows.length === 0) {
      setStatus(t('league.status.csvNoDrivers'));
      return;
    }
    const base = latestSettings.current;
    const target =
      leagueId === undefined
        ? createLeague(
            file.name
              .replace(/\.(csv|txt)$/i, '')
              .trim()
              .slice(0, 80) || t('league.newLeague')
          )
        : base?.leagues.find((entry) => entry.id === leagueId);
    if (!base || !target || base.profileId !== profileId) {
      setStatus(t('league.status.csvLeagueChanged'));
      return;
    }
    const result = applyLeagueCsv(target, rows);
    if (leagueId === undefined) {
      if (confirmNameConflict(result.league, base)) return;
      addLeague(result.league, base);
    } else {
      update({
        ...base,
        leagues: base.leagues.map((entry) =>
          entry.id === leagueId ? result.league : entry
        ),
      });
    }
    const counts = {
      count: rows.length,
      added: result.rulesAdded,
      updated: result.rulesUpdated,
      classes: t('league.csvClassesCreated', { count: result.classesCreated }),
    };
    setStatus(
      skipped
        ? t('league.csvResultWithSkipped', { ...counts, skipped })
        : t('league.csvResult', counts)
    );
  };

  const exportLeague = async () => {
    if (!league) return;
    try {
      if (await bridge.exportLeague(league))
        setStatus(
          t('league.status.exported', { league: leagueLabel(league, t) })
        );
    } catch (err) {
      logger.error('[League] Export failed', err);
      setStatus(t('league.status.exportError'));
    }
  };

  const sessionDrivers = [...(drivers ?? []), ...(hiddenDrivers ?? [])];

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-start justify-between gap-4 border-b border-slate-700 px-1 pb-5 pt-1">
        <div className="min-w-0">
          <h2 className="mb-1 text-xl font-semibold tracking-tight text-white">
            {t('league.title')}
          </h2>
          <p className="text-slate-400">{t('league.description')}</p>
          <p className="mt-2 text-slate-400">{t('league.appliesTo')}</p>
        </div>
        <ToggleSwitch
          label={t('league.leagueMode.title')}
          ariaLabel={t('league.leagueMode.title')}
          enabled={settings.enabled}
          disabled={!league}
          disabledReason={t('league.leagueMode.disabledReason')}
          onToggle={(enabled) => update({ ...settings, enabled }, true)}
        />
      </div>

      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto pt-5 pr-1 pb-4 [scrollbar-gutter:stable]">
        {failedSave && (
          <p role="alert" className="px-1 text-sm text-amber-300">
            {failedSave.profileId === settings.profileId && draft
              ? t('league.saveError.thisProfile')
              : t('league.saveError.otherProfile')}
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
              <span>{t('league.league')}</span>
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
                aria-label={t('league.newLeague')}
                onClick={() => addLeague(createLeague('New league'))}
                className="settings-button-primary"
              >
                <PlusIcon size={14} aria-hidden="true" />
                {t('league.new')}
              </button>
              <button
                type="button"
                aria-label={t('league.duplicateLeague.ariaLabel')}
                disabled={!league}
                onClick={() => league && addLeague(duplicateLeague(league))}
                className="settings-button"
              >
                <CopyIcon size={14} aria-hidden="true" />
                {t('league.duplicate')}
              </button>
              <button
                type="button"
                onClick={() => importRef.current?.click()}
                title={t('league.loadFromFileTooltip')}
                className="settings-button"
              >
                <UploadSimpleIcon size={14} aria-hidden="true" />
                {t('league.loadFromFile')}
              </button>
              <input
                ref={importRef}
                type="file"
                aria-label={t('league.loadFromFileTooltip')}
                accept=".json,.csv,.txt,application/json,text/csv,text/plain"
                className="hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = '';
                  if (!file) return;
                  if (/\.(csv|txt)$/i.test(file.name)) void importCsv(file);
                  else void importLeague(file);
                }}
              />
              <button
                type="button"
                disabled={!league}
                onClick={() => void exportLeague()}
                className="settings-button"
              >
                <DownloadSimpleIcon size={14} aria-hidden="true" />
                {t('league.saveToFile')}
              </button>
              <button
                type="button"
                disabled={!league}
                aria-label={t('league.deleteLeague.ariaLabel')}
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
                {t('common:action.delete')}
              </button>
            </div>
          </div>
        </SettingsSection>

        {league && (
          <>
            <SettingsSection title={t('league.classes.title')}>
              <p className="text-sm text-slate-400">
                {t('league.classes.description')}
              </p>
              {league.classes.length === 0 ? (
                <p className="text-sm text-slate-400">
                  {t('league.noClassesYet')}
                </p>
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
                          label={t('league.colorOfClass.ariaLabel', {
                            number: index + 1,
                          })}
                          value={leagueClass.color}
                          onChange={(color) => setClass({ color })}
                        />
                        <input
                          aria-label={t('league.nameOfClass.ariaLabel', {
                            number: index + 1,
                          })}
                          placeholder={t('league.nameOfClass.placeholder')}
                          value={leagueClass.name}
                          onChange={(event) =>
                            setClass({ name: event.target.value })
                          }
                          className="settings-field min-w-0 flex-1 basis-48"
                        />
                        <label className="flex items-center gap-2 text-sm text-slate-300">
                          {t('league.speed')}
                          <input
                            type="number"
                            aria-label={t('league.speedOfClass.ariaLabel', {
                              number: index + 1,
                            })}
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
                          aria-label={t('league.deleteClassNumber.ariaLabel', {
                            number: index + 1,
                          })}
                          title={t('league.deleteClass')}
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
                {t('league.addClass')}
              </button>
            </SettingsSection>

            <SettingsSection title={t('league.classRules.title')}>
              <div className="flex flex-wrap items-center gap-3 text-sm text-slate-300">
                <span id={fallbackLabelId}>{t('league.fallback.title')}</span>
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
                  <option value="sim">{t('league.fallback.keepSim')}</option>
                  <option value="class">
                    {t('league.fallback.putInClass')}
                  </option>
                  <option value="ignore">{t('league.fallback.hide')}</option>
                </select>
                {league.fallback === 'class' && (
                  <LeagueClassSelect
                    label={t('league.fallback.classFor')}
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
                {t('league.classRules.order')}
              </p>
              <p className="text-sm text-slate-400">
                {t('league.classRules.teamName')}
              </p>
              <LeagueRuleList
                rules={league.rules}
                classes={league.classes}
                texts="classRules"
                query={ruleQuery}
                onQueryChange={setRuleQuery}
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
                  title={t('league.collectDrivers.tooltip')}
                  className="settings-button"
                >
                  <UsersThreeIcon size={14} aria-hidden="true" />
                  {t('league.collectDrivers.title')}
                </button>
                <button
                  type="button"
                  onClick={() => csvRef.current?.click()}
                  title={t('league.importCsv.tooltip')}
                  className="settings-button"
                >
                  <UploadSimpleIcon size={14} aria-hidden="true" />
                  {t('league.importCsv.label')}
                </button>
                <input
                  ref={csvRef}
                  type="file"
                  accept=".csv,.txt,text/csv,text/plain"
                  className="hidden"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = '';
                    if (file) void importCsv(file, league.id);
                  }}
                />
              </div>
            </SettingsSection>

            <SettingsSection title={t('league.hiddenCars.title')}>
              <p className="text-sm text-slate-400">
                {t('league.hiddenCars.description')}
              </p>
              <SettingToggleRow
                title={t('league.neverHideOwnCar.title')}
                description={t('league.neverHideOwnCar.description')}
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
                texts="hiddenCars"
                query={hiddenQuery}
                onQueryChange={setHiddenQuery}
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
        title={t('league.deleteLeague.ariaLabel')}
        message={
          league
            ? t('league.deleteLeague.message', {
                league: leagueLabel(league, t),
              })
            : t('league.deleteLeague.messageUnnamed')
        }
        confirmText={t('common:action.delete')}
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
        title={t('league.leagueAlreadyExists.title')}
        message={
          pendingImport
            ? t('league.leagueAlreadyExists.message', {
                league: leagueLabel(pendingImport.league, t),
              })
            : ''
        }
        confirmText={t('league.leagueAlreadyExists.confirm')}
        secondaryText={t('league.leagueAlreadyExists.secondary')}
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
        title={t('league.collectDrivers.title')}
        message={collected ? collectedMessage(collected.preview, t) : ''}
        confirmText={
          collected && collected.preview.names.length > 0
            ? t('league.collectDrivers.confirm', {
                drivers: collected.preview.names.length,
              })
            : t('common:action.ok')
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
