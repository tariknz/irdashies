import { useMemo, useRef, useState } from 'react';
import type {
  RacePlanBridge,
  RacePlanFetchStatus,
  RacePlanListing,
  RacePlanState,
} from '@irdashies/types';
import { RACE_PLAN_REFRESH_MINUTES } from '@irdashies/types';
import { useRacePlanState } from '@irdashies/context';
import logger from '@irdashies/utils/logger';
import { SettingsSection } from '../components/SettingSection';
import { SettingSelectRow } from '../components/SettingSelectRow';
import { SettingNumberRow } from '../components/SettingNumberRow';
import { SettingActionButton } from '../components/SettingActionButton';
import { useDateLocale, useT, type Translate } from '@irdashies/i18n';

const STATUS_TEXT: Record<RacePlanFetchStatus, string> = {
  idle: 'racePlan.status.idle',
  ok: 'racePlan.status.ok',
  unauthorized: 'racePlan.status.unauthorized',
  'not-found': 'racePlan.status.not-found',
  network: 'racePlan.status.network',
  'invalid-response': 'racePlan.status.invalid-response',
};

const INPUT_CLASS =
  'rounded-md bg-slate-900 border border-slate-600 focus:border-accent-500 focus:outline-none text-white px-2 py-1';

const formatTime = (ms: number, locale: string | undefined) =>
  new Date(ms).toLocaleTimeString(locale, {
    hour: '2-digit',
    minute: '2-digit',
  });

const formatDate = (iso: string, locale: string | undefined) =>
  new Date(iso).toLocaleDateString(locale, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

const listingLabel = (
  listing: RacePlanListing,
  t: Translate,
  locale: string | undefined
) =>
  [
    listing.isTeam
      ? t('racePlan.planning.teamListing', { name: listing.name })
      : listing.name,
    listing.trackName,
    listing.car,
    listing.startAt ? formatDate(listing.startAt, locale) : null,
  ]
    .filter(Boolean)
    .join(' · ');

interface RacePlanSettingsProps {
  bridge?: RacePlanBridge;
}

export const RacePlanSettings = ({
  bridge = window.racePlanBridge,
}: RacePlanSettingsProps = {}) => {
  const t = useT('settings');
  const state = useRacePlanState(bridge);

  if (!bridge) {
    return (
      <div className="px-4 text-sm text-slate-400">
        {t('racePlan.desktopOnly')}
      </div>
    );
  }
  if (!state) {
    return (
      <div className="px-4 text-sm text-slate-400">
        {t('common:action.loading')}
      </div>
    );
  }
  return <RacePlanSettingsContent bridge={bridge} state={state} />;
};

const RacePlanSettingsContent = ({
  bridge,
  state,
}: {
  bridge: RacePlanBridge;
  state: RacePlanState;
}) => {
  const t = useT('settings');
  const locale = useDateLocale();
  const [apiKey, setApiKey] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [planningError, setPlanningError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [listings, setListings] = useState<RacePlanListing[] | null>(null);
  const [manualId, setManualId] = useState('');
  const listingsRequest = useRef(0);

  const invalidateListings = () => {
    listingsRequest.current += 1;
    setListings(null);
    setPlanningError(null);
  };

  /** `failure` is the translation key of the message to show. */
  const run = async (action: () => Promise<unknown>, failure: string) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      logger.error(`[RacePlan] ${failure}`, err);
      setError(t(failure));
    } finally {
      setBusy(false);
    }
  };

  const saveKey = () => {
    invalidateListings();
    return run(async () => {
      await bridge.setApiKey(apiKey);
      setApiKey('');
    }, 'racePlan.apiKey.saveError');
  };

  const clearKey = () => {
    invalidateListings();
    return run(() => bridge.clearApiKey(), 'racePlan.apiKey.clearError');
  };

  const loadListings = () => {
    const request = ++listingsRequest.current;
    setPlanningError(null);
    return run(async () => {
      const result = await bridge.listPlannings().catch((err: unknown) => {
        if (request !== listingsRequest.current) return null;
        throw err;
      });
      if (!result || request !== listingsRequest.current) return;
      if (result.status !== 'ok') {
        setListings(null);
        setPlanningError(t(STATUS_TEXT[result.status]));
        return;
      }
      setListings(result.plannings);
    }, 'racePlan.planning.loadError');
  };

  /** Resolves true once the planning has loaded and is in use. */
  const choosePlanning = async (planningId: number | null) => {
    setPlanningError(null);
    let chosen = false;
    await run(async () => {
      const result = await bridge.choosePlanning(planningId);
      if (result.status === 'superseded') return;
      if (result.status !== 'ok') {
        setPlanningError(
          t(`racePlan.chooseError.${result.status}`, { planningId })
        );
        return;
      }
      chosen = true;
    }, 'racePlan.planning.changeError');
    return chosen;
  };

  const applyManualId = async () => {
    const id = Number(manualId);
    if (!Number.isSafeInteger(id) || id <= 0) {
      setPlanningError(t('racePlan.planningId.invalid'));
      return;
    }
    // Keep the typed ID on failure so it can be corrected.
    if (await choosePlanning(id)) setManualId('');
  };

  const { planning, config } = state;
  const strategy = planning?.strategies.find((s) => s.id === state.strategyId);

  const planningOptions = useMemo(() => {
    // Endurance plans are team plans; most recent plannings are solo sprints.
    const options = [...(listings ?? [])]
      .sort((a, b) => Number(b.isTeam) - Number(a.isTeam))
      .map((listing) => ({
        label: listingLabel(listing, t, locale),
        value: String(listing.id),
      }));
    if (
      config.planningId !== null &&
      !options.some((o) => o.value === String(config.planningId))
    ) {
      options.unshift({
        label:
          planning?.sessionName ??
          t('racePlan.planning.numbered', { planningId: config.planningId }),
        value: String(config.planningId),
      });
    }
    return [{ label: t('racePlan.planning.none'), value: '' }, ...options];
  }, [listings, config.planningId, planning?.sessionName, t, locale]);

  const stintsPerDriver = useMemo(() => {
    if (!planning || !strategy) return [];
    const counts = new Map<number | null, number>();
    for (const stint of strategy.stints) {
      counts.set(stint.driverId, (counts.get(stint.driverId) ?? 0) + 1);
    }
    return [...counts.entries()].map(([driverId, count]) => ({
      key: driverId ?? 0,
      name:
        driverId === null
          ? t('racePlan.unassigned')
          : (planning.drivers.find((d) => d.iracingId === driverId)?.name ??
            t('racePlan.driver', { id: driverId })),
      count,
    }));
  }, [planning, strategy, t]);

  const statusLine =
    state.status !== 'ok' && planning && state.fetchedAt !== null
      ? t(`racePlan.savedPlan.${state.status}`, {
          time: formatTime(state.fetchedAt, locale),
        })
      : state.status === 'ok' && state.fetchedAt !== null
        ? t('racePlan.upToDate', {
            fetchedAt: formatTime(state.fetchedAt, locale),
          })
        : t(STATUS_TEXT[state.status]);

  return (
    <div className="flex flex-col h-full">
      <div className="flex-1 overflow-y-auto min-h-0 pb-4 space-y-6">
        <p className="text-sm text-slate-400 px-4">
          {t('racePlan.description')}
        </p>

        <SettingsSection title={t('racePlan.account.title')}>
          {!state.canStoreApiKey && (
            <p className="text-sm text-amber-400">
              {t('racePlan.account.cannotEncrypt')}
            </p>
          )}
          {state.hasApiKey ? (
            <SettingActionButton
              title={t('racePlan.apiKey.title')}
              description={t('racePlan.apiKey.description')}
              label={t('common:action.clear')}
              onClick={() => void clearKey()}
            />
          ) : (
            <div className="flex items-center justify-between gap-4">
              <div className="max-w-[60%]">
                <h4 className="text-md font-medium text-slate-300">
                  {t('racePlan.apiKey.title')}
                </h4>
                <p className="text-sm text-slate-500 mt-1">
                  {t('racePlan.apiKey.hint')}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="password"
                  aria-label={t('racePlan.apiKey.title')}
                  autoComplete="off"
                  className={`${INPUT_CLASS} w-56 font-mono`}
                  value={apiKey}
                  disabled={!state.canStoreApiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                />
                <button
                  type="button"
                  disabled={busy || !apiKey.trim() || !state.canStoreApiKey}
                  onClick={() => void saveKey()}
                  className="px-3 py-1 text-sm skew-ui settings-heading font-semibold border border-slate-600 hover:border-accent-500 text-slate-300 rounded-md transition-colors disabled:opacity-50"
                >
                  {t('common:action.save')}
                </button>
              </div>
            </div>
          )}
        </SettingsSection>

        <SettingsSection title={t('racePlan.planning.title')}>
          {!state.hasApiKey ? (
            <p className="text-sm text-slate-400">
              {t('racePlan.planning.needsApiKey')}
            </p>
          ) : (
            <>
              <SettingSelectRow
                title={t('racePlan.planning.title')}
                description={t('racePlan.planning.description')}
                value={
                  config.planningId === null ? '' : String(config.planningId)
                }
                options={planningOptions}
                onChange={(value) =>
                  void choosePlanning(value === '' ? null : Number(value))
                }
              />
              <SettingActionButton
                title={t('racePlan.findMyPlannings.title')}
                description={t('racePlan.findMyPlannings.description')}
                label={t('racePlan.findMyPlannings.action')}
                onClick={() => void loadListings()}
              />
              <div className="flex items-center justify-between gap-4">
                <div className="max-w-[60%]">
                  <h4 className="text-md font-medium text-slate-300">
                    {t('racePlan.planningId.title')}
                  </h4>
                  <p className="text-sm text-slate-500 mt-1">
                    {t('racePlan.planningId.description')}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    inputMode="numeric"
                    aria-label={t('racePlan.planningId.title')}
                    className={`${INPUT_CLASS} w-32 font-mono text-right`}
                    value={manualId}
                    onChange={(e) => setManualId(e.target.value.trim())}
                  />
                  <button
                    type="button"
                    disabled={busy || !manualId}
                    onClick={() => void applyManualId()}
                    className="px-3 py-1 text-sm skew-ui settings-heading font-semibold border border-slate-600 hover:border-accent-500 text-slate-300 rounded-md transition-colors disabled:opacity-50"
                  >
                    {busy
                      ? t('racePlan.checking')
                      : t('racePlan.planningId.use')}
                  </button>
                </div>
              </div>
              {planningError && (
                <p role="alert" className="text-sm text-red-400">
                  {planningError}
                </p>
              )}
            </>
          )}
          {planning && (
            <SettingSelectRow
              title={t('racePlan.strategy.title')}
              value={String(state.strategyId ?? '')}
              options={planning.strategies.map((s) => ({
                label: s.name,
                value: String(s.id),
              }))}
              onChange={(value) =>
                void run(
                  () => bridge.setConfig({ strategyId: Number(value) }),
                  'racePlan.strategy.changeError'
                )
              }
            />
          )}
        </SettingsSection>

        <SettingsSection title={t('racePlan.updates.title')}>
          <SettingNumberRow
            title={t('racePlan.refresh.title')}
            description={t('racePlan.refresh.description')}
            value={config.refreshMinutes}
            min={RACE_PLAN_REFRESH_MINUTES.min}
            max={RACE_PLAN_REFRESH_MINUTES.max}
            units={t('common:unit.minute')}
            onChange={(minutes) => {
              const refreshMinutes = Math.round(minutes);
              if (
                refreshMinutes < RACE_PLAN_REFRESH_MINUTES.min ||
                refreshMinutes > RACE_PLAN_REFRESH_MINUTES.max
              )
                return;
              void run(
                () => bridge.setConfig({ refreshMinutes }),
                'racePlan.refresh.changeError'
              );
            }}
          />
          <SettingActionButton
            title={t('racePlan.status.title')}
            description={statusLine}
            label={t('racePlan.refresh.now')}
            onClick={() =>
              void run(() => bridge.refreshNow(), 'racePlan.refresh.error')
            }
          />
          {error && <p className="text-sm text-red-400">{error}</p>}
        </SettingsSection>

        {planning && strategy && (
          <SettingsSection title={t('racePlan.summary.title')}>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
              <dt className="text-slate-500">{t('racePlan.summary.event')}</dt>
              <dd className="text-slate-300">{planning.sessionName}</dd>
              {planning.trackName && (
                <>
                  <dt className="text-slate-500">
                    {t('racePlan.summary.track')}
                  </dt>
                  <dd className="text-slate-300">{planning.trackName}</dd>
                </>
              )}
              {planning.car && (
                <>
                  <dt className="text-slate-500">
                    {t('racePlan.summary.car')}
                  </dt>
                  <dd className="text-slate-300">{planning.car}</dd>
                </>
              )}
              <dt className="text-slate-500">
                {t('racePlan.summary.raceStart')}
              </dt>
              <dd className="text-slate-300">
                {formatDate(
                  new Date(strategy.raceStartMs).toISOString(),
                  locale
                )}{' '}
                {formatTime(strategy.raceStartMs, locale)}
              </dd>
              <dt className="text-slate-500">{t('racePlan.summary.stints')}</dt>
              <dd className="text-slate-300">{strategy.stints.length}</dd>
            </dl>
            <ul className="text-sm space-y-1">
              {stintsPerDriver.map((driver) => (
                <li key={driver.key} className="flex justify-between">
                  <span className="text-slate-300">{driver.name}</span>
                  <span className="text-slate-500">
                    {t('racePlan.summary.stintCount', { count: driver.count })}
                  </span>
                </li>
              ))}
            </ul>
          </SettingsSection>
        )}
      </div>
    </div>
  );
};
